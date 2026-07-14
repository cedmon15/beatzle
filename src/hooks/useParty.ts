import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { track } from "@vercel/analytics";
import type { Pattern, SoundId } from "../types";
import { audioEngine, AUDIO_WAKE_EVENT } from "../audio/AudioEngine";
import { Sequencer } from "../audio/Sequencer";
import { getDeviceToken, savePlayerName } from "../game/deviceToken";
import { makeMelody } from "../game/melody";
import { decodeVersusPattern, encodeVersusPattern } from "../game/versusCodec";
import {
  VERSUS_BPM_MAX,
  VERSUS_BPM_MIN,
  VERSUS_DEFAULT_BPM,
  VERSUS_MELODY_GENRE,
} from "../game/versusTypes";
import type { RedactedPartyRoom } from "../game/partyTypes";
import { ApiError, getClockOffset } from "../lib/versusApi";
import {
  createParty as apiCreateParty,
  getParty as apiGetParty,
  partyAction,
  type CreatePartyOpts,
  type PartyActionMsg,
} from "../lib/partyApi";
import { usePoll } from "./usePoll";
import type { PhoneGridLayout } from "./usePhoneGridLayout";
import { formatHash } from "./useRoute";

// State machine for a Beat Party match. Modeled on useVersus: server state
// arrives via polling (the backend applies expired draft/build/voting timers
// lazily on every poll), local state is the in-progress grid, playback, tempo,
// and countdown. Generalized from two seats to N (3–9) and with an in-game
// round-robin voting tournament instead of a public A/B ballot.

export type PartyScreen =
  | "home"
  | "connecting"
  | "lobby"
  | "draft"
  | "build"
  | "waiting"
  | "voting"
  | "result"
  | "abandoned"
  | "error";

/** Which loop is audible: my working grid, or a revealed beat by seat index. */
export type PartyPlaying = "mine" | number | null;

const gridKey = (roomId: string) => `groovle-party-grid-${roomId}`;
const bpmKey = (roomId: string) => `groovle-party-bpm-${roomId}`;

function clampBpm(v: number): number {
  return Math.min(VERSUS_BPM_MAX, Math.max(VERSUS_BPM_MIN, Math.round(v)));
}

function loadLocalBpm(roomId: string): number | null {
  try {
    const raw = localStorage.getItem(bpmKey(roomId));
    return raw ? clampBpm(Number(raw)) : null;
  } catch {
    return null;
  }
}
function saveLocalBpm(roomId: string, bpm: number): void {
  try {
    localStorage.setItem(bpmKey(roomId), String(bpm));
  } catch {
    /* private mode: rejoin loses the tempo */
  }
}

function emptyPattern(kit: SoundId[], steps: number): Pattern {
  const p: Pattern = {};
  for (const id of kit) p[id] = new Array(steps).fill(false);
  return p;
}
function loadLocalGrid(roomId: string, kit: SoundId[], steps: number): Pattern | null {
  try {
    const raw = localStorage.getItem(gridKey(roomId));
    return raw ? decodeVersusPattern(raw, kit, steps) : null;
  } catch {
    return null;
  }
}
function saveLocalGrid(roomId: string, pattern: Pattern, kit: SoundId[], steps: number): void {
  try {
    localStorage.setItem(gridKey(roomId), encodeVersusPattern(pattern, kit, steps));
  } catch {
    /* private mode: rejoin loses the grid */
  }
}
function clearLocalGrid(roomId: string): void {
  try {
    localStorage.removeItem(gridKey(roomId));
  } catch {
    /* ignore */
  }
}

function homeActionError(err: unknown): string {
  if (!(err instanceof ApiError)) return "Something went wrong. Try again.";
  if (err.status === 404) {
    return "Multiplayer API not found — use npm run dev:full (http://localhost:3000), not npm run dev.";
  }
  if (err.status === 503) {
    return "Multiplayer backend is not configured (missing Redis env vars).";
  }
  return err.message;
}

export function useParty(roomId: string | undefined) {
  const token = useMemo(getDeviceToken, []);
  const seqRef = useRef<Sequencer>();
  if (!seqRef.current) seqRef.current = new Sequencer();

  const [room, setRoom] = useState<RedactedPartyRoom | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [roomFull, setRoomFull] = useState(false);
  const [busy, setBusy] = useState(false);
  const [homeError, setHomeError] = useState<string | null>(null);

  const [pattern, setPattern] = useState<Pattern>({});
  const patternRef = useRef(pattern);
  patternRef.current = pattern;
  const gridReadyRef = useRef(false);

  const [bpm, setBpmState] = useState<number>(VERSUS_DEFAULT_BPM);
  const bpmRef = useRef(bpm);
  bpmRef.current = bpm;
  const bpmReadyRef = useRef(false);

  const [selected, setSelected] = useState<SoundId>("bass");
  const [submittedPhoneLayout, setSubmittedPhoneLayout] = useState<
    PhoneGridLayout | undefined
  >(undefined);
  const buildPhoneLayoutRef = useRef<PhoneGridLayout | undefined>(undefined);
  const [playhead, setPlayhead] = useState(-1);

  useEffect(() => {
    setSubmittedPhoneLayout(undefined);
    buildPhoneLayoutRef.current = undefined;
    bpmReadyRef.current = false;
    gridReadyRef.current = false;
  }, [roomId]);

  const [playing, setPlaying] = useState<PartyPlaying>(null);
  const playingRef = useRef<PartyPlaying>(playing);
  playingRef.current = playing;

  const [now, setNow] = useState(() => Date.now());
  const autoSubmitRef = useRef(false);

  const you = room?.you ?? null;
  const me = you !== null ? room?.players[you] : undefined;

  const kit: SoundId[] = useMemo(() => {
    if (!room || you === null) return [];
    // Draft/random kits ride on the player record; shared mode uses room.kit.
    return me?.kit ?? room.kit ?? [];
  }, [room, you, me?.kit]);

  const melody = useMemo(
    () => (room ? makeMelody(VERSUS_MELODY_GENRE, room.steps, room.seed) : undefined),
    [room?.steps, room?.seed] // eslint-disable-line react-hooks/exhaustive-deps
  );

  // ---------- polling ----------

  const pollRoom = useCallback(async () => {
    if (!roomId) return;
    try {
      const res = await apiGetParty(roomId, token);
      setRoom(res.room);
      setError(null);
    } catch (err) {
      if (err instanceof ApiError && err.status === 404) {
        setError("This party has expired or never existed.");
        return;
      }
      throw err;
    }
  }, [roomId, token]);

  const pollMs = !roomId
    ? 0
    : !room
      ? 1_500
      : room.phase === "done" || room.phase === "abandoned"
        ? 0
        : room.phase === "voting"
          ? 2_000
          : 1_500;
  const { unreachable } = usePoll(roomId && !error ? pollRoom : null, pollMs);

  // ---------- local grid lifecycle ----------

  useEffect(() => {
    if (!room || !roomId || room.phase !== "build" || you === null) return;
    if (gridReadyRef.current || kit.length === 0) return;
    gridReadyRef.current = true;
    const fromServer = room.myPattern
      ? decodeVersusPattern(room.myPattern, kit, room.steps)
      : null;
    const fromLocal = loadLocalGrid(roomId, kit, room.steps);
    setPattern(fromServer ?? fromLocal ?? emptyPattern(kit, room.steps));
  }, [room, roomId, you, kit]);

  useEffect(() => {
    if (kit.length > 0 && !kit.includes(selected)) setSelected(kit[0]);
  }, [kit, selected]);

  useEffect(() => {
    if (!room || !roomId || bpmReadyRef.current) return;
    bpmReadyRef.current = true;
    setBpmState(clampBpm(loadLocalBpm(roomId) ?? room.bpm ?? VERSUS_DEFAULT_BPM));
  }, [room, roomId]);

  // ---------- countdowns + auto-submit ----------

  const deadline =
    room?.phase === "build"
      ? room.buildDeadline
      : room?.phase === "draft"
        ? room.draft?.deadline
        : room?.phase === "voting"
          ? room.tournament?.deadline
          : undefined;

  useEffect(() => {
    if (deadline === undefined) return;
    const id = window.setInterval(() => setNow(Date.now()), 250);
    return () => window.clearInterval(id);
  }, [deadline]);

  const msLeft = deadline !== undefined ? deadline - (now + getClockOffset()) : null;
  const countdown = msLeft !== null ? Math.max(0, Math.ceil(msLeft / 1000)) : null;

  const submit = useCallback(
    async (layout?: PhoneGridLayout) => {
      if (!roomId || !room || you === null) return;
      const submitLayout = layout ?? buildPhoneLayoutRef.current;
      setSubmittedPhoneLayout(submitLayout);
      const code = encodeVersusPattern(patternRef.current, kit, room.steps);
      setBusy(true);
      try {
        const res = await partyAction(roomId, token, {
          action: "submit",
          pattern: code,
          bpm: bpmRef.current,
        });
        track("party_submit", { kitMode: room.kitMode });
        setRoom(res.room);
        clearLocalGrid(roomId);
        seqRef.current?.stop();
        setPlaying(null);
        setPlayhead(-1);
      } catch (err) {
        if (err instanceof ApiError && err.status === 409) return;
        throw err;
      } finally {
        setBusy(false);
      }
    },
    [roomId, room, you, kit, token]
  );

  useEffect(() => {
    if (!room || room.phase !== "build" || you === null) return;
    if (me?.submitted || autoSubmitRef.current) return;
    if (msLeft !== null && msLeft <= 0) {
      autoSubmitRef.current = true;
      void submit().catch(() => {
        /* server grace / forfeit resolves it */
      });
    }
  }, [msLeft, room, you, me?.submitted, submit]);

  // ---------- playback ----------

  const stopPlayback = useCallback(() => {
    seqRef.current?.stop();
    setPlaying(null);
    setPlayhead(-1);
  }, []);

  const playMine = useCallback(async () => {
    if (!room) return;
    await audioEngine.resume();
    seqRef.current?.stop();
    setPlaying("mine");
    seqRef.current?.start(patternRef.current, room.steps, bpmRef.current, {
      loop: true,
      onStep: setPlayhead,
      melody,
    });
  }, [room, melody]);

  /** Decode any seat's revealed beat (post-build) with that seat's kit. */
  const revealedBeat = useCallback(
    (seat: number): { pattern: Pattern; kit: SoundId[] } | null => {
      if (!room?.patterns) return null;
      const code = room.patterns[seat];
      if (!code) return null;
      const beatKit =
        room.kitMode === "shared"
          ? (room.kit ?? [])
          : (room.players[seat]?.kit ?? []);
      const decoded = decodeVersusPattern(code, beatKit, room.steps);
      return decoded ? { pattern: decoded, kit: beatKit } : null;
    },
    [room]
  );

  const playBeat = useCallback(
    async (seat: number) => {
      if (!room) return;
      const beat = revealedBeat(seat);
      if (!beat) return;
      await audioEngine.resume();
      seqRef.current?.stop();
      setPlaying(seat);
      const beatBpm = room.players[seat]?.bpm ?? room.bpm;
      seqRef.current?.start(beat.pattern, room.steps, beatBpm, {
        loop: true,
        onStep: setPlayhead,
        melody,
      });
    },
    [room, revealedBeat, melody]
  );

  // ---------- grid editing ----------

  const toggleCell = useCallback(
    (sound: SoundId, step: number) => {
      if (!room || !roomId || room.phase !== "build" || me?.submitted) return;
      const steps = room.steps;
      const row = (patternRef.current[sound] ?? new Array(steps).fill(false)).slice();
      const turningOn = !row[step];
      row[step] = turningOn;
      patternRef.current = { ...patternRef.current, [sound]: row };
      if (seqRef.current?.isPlaying && playingRef.current === "mine") {
        seqRef.current.updatePattern(patternRef.current);
      }
      setPattern((prev) => {
        const r = (prev[sound] ?? new Array(steps).fill(false)).slice();
        r[step] = turningOn;
        return { ...prev, [sound]: r };
      });
      saveLocalGrid(roomId, patternRef.current, kit, steps);
      if (turningOn && !seqRef.current?.isPlaying) void audioEngine.preview(sound);
    },
    [room, roomId, me?.submitted, kit]
  );

  const clearGrid = useCallback(() => {
    if (!room || !roomId) return;
    const empty = emptyPattern(kit, room.steps);
    patternRef.current = empty;
    setPattern(empty);
    saveLocalGrid(roomId, empty, kit, room.steps);
    if (seqRef.current?.isPlaying && playingRef.current === "mine") {
      seqRef.current.updatePattern(empty);
    }
  }, [room, roomId, kit]);

  const selectSound = useCallback((id: SoundId) => setSelected(id), []);
  const setBpm = useCallback(
    (v: number) => {
      const clamped = clampBpm(v);
      bpmRef.current = clamped;
      setBpmState(clamped);
      seqRef.current?.setBpm(clamped);
      if (roomId) saveLocalBpm(roomId, clamped);
    },
    [roomId]
  );
  const setBuildPhoneLayout = useCallback((layout?: PhoneGridLayout) => {
    buildPhoneLayoutRef.current = layout;
  }, []);
  const auditionSound = useCallback((id: SoundId) => {
    void audioEngine.preview(id);
  }, []);

  // ---------- lobby / room actions ----------

  const doAction = useCallback(
    async (action: PartyActionMsg, onError?: (err: ApiError) => boolean) => {
      if (!roomId) return;
      setBusy(true);
      try {
        const res = await partyAction(roomId, token, action);
        setRoom(res.room);
      } catch (err) {
        if (err instanceof ApiError && onError?.(err)) return;
        if (err instanceof ApiError && err.status !== 0) return;
        throw err;
      } finally {
        setBusy(false);
      }
    },
    [roomId, token]
  );

  const create = useCallback(
    async (opts: Omit<CreatePartyOpts, "token">) => {
      savePlayerName(opts.name);
      setHomeError(null);
      setBusy(true);
      try {
        const res = await apiCreateParty({ ...opts, token });
        track("party_create", { kitMode: opts.kitMode });
        window.location.hash = formatHash({ mode: "party", room: res.roomId });
      } catch (err) {
        setHomeError(homeActionError(err));
      } finally {
        setBusy(false);
      }
    },
    [token]
  );

  const join = useCallback(
    async (name: string) => {
      savePlayerName(name);
      track("party_join");
      await doAction({ action: "join", name }, (err) => {
        if (err.extra.full === true) {
          setRoomFull(true);
          return true;
        }
        return false;
      });
    },
    [doAction]
  );

  const start = useCallback(() => void doAction({ action: "start" }), [doAction]);
  const forceVote = useCallback(() => void doAction({ action: "forceVote" }), [doAction]);
  const pick = useCallback(
    (sound: SoundId) => void doAction({ action: "pick", sound }),
    [doAction]
  );
  const vote = useCallback(
    (duel: number, choice: "a" | "b") => void doAction({ action: "vote", duel, choice }),
    [doAction]
  );
  const leave = useCallback(async () => {
    stopPlayback();
    await doAction({ action: "leave" });
  }, [doAction, stopPlayback]);

  // ---------- links ----------

  const joinLink = roomId
    ? `${window.location.origin}${window.location.pathname}${formatHash({ mode: "party", room: roomId })}`
    : "";

  // ---------- audio lifecycle ----------

  useEffect(() => () => seqRef.current?.stop(), []);
  useEffect(() => {
    const onWake = () => seqRef.current?.resyncClock();
    window.addEventListener(AUDIO_WAKE_EVENT, onWake);
    return () => window.removeEventListener(AUDIO_WAKE_EVENT, onWake);
  }, []);

  // ---------- screen ----------

  const screen: PartyScreen = !roomId
    ? "home"
    : error
      ? "error"
      : !room
        ? "connecting"
        : room.phase === "lobby"
          ? "lobby"
          : room.phase === "draft"
            ? "draft"
            : room.phase === "build"
              ? you !== null && !me?.submitted
                ? "build"
                : "waiting"
              : room.phase === "voting"
                ? "voting"
                : room.phase === "abandoned"
                  ? "abandoned"
                  : "result";

  return {
    screen,
    room,
    error,
    homeError,
    unreachable,
    roomFull,
    busy,
    you,
    me,
    kit,
    pattern,
    selected,
    bpm,
    playhead,
    playing,
    submittedPhoneLayout,
    countdown,
    joinLink,
    revealedBeat,
    actions: {
      create,
      join,
      start,
      forceVote,
      pick,
      vote,
      toggleCell,
      clearGrid,
      selectSound,
      setBpm,
      setBuildPhoneLayout,
      auditionSound,
      playMine,
      playBeat,
      stopPlayback,
      submit,
      leave,
    },
  };
}
