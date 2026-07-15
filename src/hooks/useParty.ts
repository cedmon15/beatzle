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
import {
  PARTY_MIN_PLAYERS,
  type DuelChoice,
  type RedactedPartyRoom,
} from "../game/partyTypes";
import { ALL_SOUND_IDS } from "../game/soundIds";
import {
  buildPartyDraftState,
  partyPickSeconds,
  randomEachKits,
} from "../game/partyKit";
import { pickVersusKit } from "../game/versusKit";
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

/** Server clock estimate — optimistic draft/build deadlines must match countdown math. */
function serverNow(): number {
  return Date.now() + getClockOffset();
}

/** Canonical kit order after the draft ends (mirrors partyStore.canonicalKit). */
function canonicalKit(picks: SoundId[]): SoundId[] {
  const wanted = new Set(picks);
  return ALL_SOUND_IDS.filter((id) => wanted.has(id));
}

// Optimistic party mutations: mirror api/party-action + partyStore so start,
// draft picks, and votes feel instant; polls and the action response reconcile.
function applyOptimisticStart(room: RedactedPartyRoom): RedactedPartyRoom | null {
  if (room.phase !== "lobby" || room.you !== 0) return null;
  if (room.players.length < PARTY_MIN_PLAYERS) return null;

  const now = serverNow();
  const n = room.players.length;

  if (room.kitMode === "draft") {
    const draft = buildPartyDraftState(n, room.picksPerPlayer, room.seed);
    draft.deadline = now + partyPickSeconds(n) * 1000;
    return { ...room, phase: "draft", draft };
  }
  if (room.kitMode === "randomEach") {
    const kits = randomEachKits(n, room.kitSize, room.seed);
    const players = room.players.map((p, i) => ({ ...p, kit: kits[i] }));
    return {
      ...room,
      phase: "build",
      players,
      buildDeadline: now + room.buildSeconds * 1000,
    };
  }
  const kit = room.kit ?? pickVersusKit(room.kitSize, room.seed);
  return {
    ...room,
    phase: "build",
    kit,
    players: room.players.map((p) => ({ ...p, kit })),
    buildDeadline: now + room.buildSeconds * 1000,
  };
}

function applyOptimisticPick(
  room: RedactedPartyRoom,
  you: number,
  sound: SoundId
): RedactedPartyRoom | null {
  const draft = room.draft;
  if (!draft || room.phase !== "draft") return null;
  if (draft.order[draft.pickIndex] !== you) return null;
  if (!draft.pool.includes(sound)) return null;
  if (draft.picks[you].includes(sound)) return null;

  const pool = [...draft.pool];
  const slot = pool.indexOf(sound);
  if (slot >= 0) pool.splice(slot, 1);

  const picker = draft.order[draft.pickIndex];
  const picks = draft.picks.map((row, s) =>
    s === picker ? [...row, sound] : [...row]
  );
  const pickIndex = draft.pickIndex + 1;
  const now = serverNow();
  const n = room.players.length;

  if (pickIndex >= draft.order.length) {
    const players = room.players.map((p, s) => ({
      ...p,
      kit: canonicalKit(picks[s]),
    }));
    return {
      ...room,
      phase: "build",
      buildDeadline: now + room.buildSeconds * 1000,
      draft: undefined,
      players,
    };
  }
  return {
    ...room,
    draft: {
      ...draft,
      picks,
      pool,
      pickIndex,
      deadline: now + partyPickSeconds(n) * 1000,
    },
  };
}

function applyOptimisticVote(
  room: RedactedPartyRoom,
  you: number,
  duelIndex: number,
  choice: DuelChoice
): RedactedPartyRoom | null {
  const t = room.tournament;
  if (!t || room.phase !== "voting") return null;
  const duel = t.duels[duelIndex];
  if (!duel) return null;
  if (you === duel.a || you === duel.b) return null;
  if (duel.myVote !== undefined) return null;
  if (!t.rounds[t.roundIndex]?.includes(duelIndex)) return null;

  const duels = t.duels.map((d, i) => {
    if (i !== duelIndex) return d;
    const tallies = { ...d.tallies, [choice]: d.tallies[choice] + 1 };
    return { ...d, myVote: choice, tallies };
  });
  return { ...room, tournament: { ...t, duels } };
}

type PendingMutation = { kind: "start" } | { kind: "pick"; sound: SoundId };

/** Re-apply every in-flight duel vote onto a fresh server snapshot. */
function mergeWithInFlightVotes(
  server: RedactedPartyRoom,
  inFlight: Map<number, DuelChoice>
): RedactedPartyRoom {
  let merged = server;
  const you = merged.you;
  if (you === null) return merged;
  for (const [duel, choice] of inFlight) {
    merged = applyOptimisticVote(merged, you, duel, choice) ?? merged;
  }
  return merged;
}

function shouldKeepOptimistic(
  server: RedactedPartyRoom,
  opt: RedactedPartyRoom,
  pending: PendingMutation
): boolean {
  if (pending.kind === "start") {
    return server.phase === "lobby" && opt.phase !== "lobby";
  }
  if (pending.kind === "pick") {
    const serverPi = server.draft?.pickIndex ?? draftOrderDone(server);
    const optPi = opt.draft?.pickIndex ?? draftOrderDone(opt);
    if (optPi > serverPi) return true;
    return server.phase === "draft" && opt.phase === "build";
  }
  return false;
}

/** Draft finished: pickIndex is gone but phase may still be draft on a stale poll. */
function draftOrderDone(room: RedactedPartyRoom): number {
  if (room.phase === "build" || room.phase === "voting" || room.phase === "done") {
    return Number.MAX_SAFE_INTEGER;
  }
  return 0;
}

export function useParty(roomId: string | undefined) {
  const token = useMemo(getDeviceToken, []);
  const seqRef = useRef<Sequencer>();
  if (!seqRef.current) seqRef.current = new Sequencer();

  const [room, setRoom] = useState<RedactedPartyRoom | null>(null);
  // Mirror for optimistic actions — React may defer setState updaters, so we
  // must not gate the action POST on a side effect inside setRoom.
  const roomRef = useRef<RedactedPartyRoom | null>(null);
  roomRef.current = room;
  const [error, setError] = useState<string | null>(null);
  const [roomFull, setRoomFull] = useState(false);
  const [busy, setBusy] = useState(false);
  const [homeError, setHomeError] = useState<string | null>(null);

  // In-flight optimistic start/pick/vote — polls must not rewind the UI.
  const pendingMutationRef = useRef<PendingMutation | null>(null);
  const optimisticRoomRef = useRef<RedactedPartyRoom | null>(null);
  /** Party voting: several duels can be voted on before earlier POSTs return. */
  const votesInFlightRef = useRef<Map<number, DuelChoice>>(new Map());

  const applyServerRoom = useCallback((serverRoom: RedactedPartyRoom) => {
    const inFlight = votesInFlightRef.current;
    if (inFlight.size > 0) {
      const merged = mergeWithInFlightVotes(serverRoom, inFlight);
      optimisticRoomRef.current = merged;
      setRoom(merged);
      return;
    }
    const pending = pendingMutationRef.current;
    const opt = optimisticRoomRef.current;
    // Feature: optimistic UI — re-apply start/pick onto the latest poll instead
    // of freezing the pre-POST room snapshot.
    if (pending && opt && shouldKeepOptimistic(serverRoom, opt, pending)) {
      let merged: RedactedPartyRoom | null = null;
      if (pending.kind === "start") {
        merged = applyOptimisticStart(serverRoom);
      } else if (pending.kind === "pick" && serverRoom.you !== null) {
        merged = applyOptimisticPick(serverRoom, serverRoom.you, pending.sound);
      }
      if (merged) {
        optimisticRoomRef.current = merged;
        setRoom(merged);
        return;
      }
      setRoom(opt);
      return;
    }
    optimisticRoomRef.current = null;
    setRoom(serverRoom);
  }, []);

  const clearOptimistic = useCallback(() => {
    pendingMutationRef.current = null;
    optimisticRoomRef.current = null;
    votesInFlightRef.current.clear();
  }, []);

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
    clearOptimistic();
  }, [roomId, clearOptimistic]);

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
      applyServerRoom(res.room);
      setError(null);
    } catch (err) {
      if (err instanceof ApiError && err.status === 404) {
        setError("This party has expired or never existed.");
        return;
      }
      throw err;
    }
  }, [roomId, token, applyServerRoom]);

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

  const runOptimisticAction = useCallback(
    async (
      pending: PendingMutation,
      action: PartyActionMsg,
      compute: (room: RedactedPartyRoom) => RedactedPartyRoom | null
    ) => {
      if (!roomId) return;
      // Same contract as useVersus: compute + POST synchronously from roomRef.
      const prev = roomRef.current;
      if (!prev) return;
      const next = compute(prev);
      if (!next) return;
      pendingMutationRef.current = pending;
      optimisticRoomRef.current = next;
      setRoom(next);
      try {
        const res = await partyAction(roomId, token, action);
        clearOptimistic();
        applyServerRoom(res.room);
      } catch (err) {
        clearOptimistic();
        if (err instanceof ApiError && err.status !== 0) {
          try {
            const res = await apiGetParty(roomId, token);
            applyServerRoom(res.room);
          } catch {
            /* poll loop will reconcile */
          }
          return;
        }
        throw err;
      }
    },
    [roomId, token, applyServerRoom, clearOptimistic]
  );

  const doAction = useCallback(
    async (action: PartyActionMsg, onError?: (err: ApiError) => boolean) => {
      if (!roomId) return;
      setBusy(true);
      try {
        const res = await partyAction(roomId, token, action);
        applyServerRoom(res.room);
      } catch (err) {
        if (err instanceof ApiError && onError?.(err)) return;
        if (err instanceof ApiError && err.status !== 0) return;
        throw err;
      } finally {
        setBusy(false);
      }
    },
    [roomId, token, applyServerRoom]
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

  const start = useCallback(() => {
    void runOptimisticAction({ kind: "start" }, { action: "start" }, applyOptimisticStart);
  }, [runOptimisticAction]);

  const forceVote = useCallback(() => void doAction({ action: "forceVote" }), [doAction]);

  const pick = useCallback(
    (sound: SoundId) => {
      void runOptimisticAction(
        { kind: "pick", sound },
        { action: "pick", sound },
        (r) => (r.you !== null ? applyOptimisticPick(r, r.you, sound) : null)
      );
    },
    [runOptimisticAction]
  );

  const vote = useCallback(
    (duel: number, choice: "a" | "b") => {
      if (!roomId) return;
      // Same as runOptimisticAction: don't put in-flight bookkeeping inside a
      // setState updater (React may defer it past the POST / next poll).
      const prev = roomRef.current;
      if (!prev || prev.you === null) return;
      const next = applyOptimisticVote(prev, prev.you, duel, choice);
      if (!next) return;
      optimisticRoomRef.current = next;
      votesInFlightRef.current.set(duel, choice);
      setRoom(next);
      void (async () => {
        try {
          const res = await partyAction(roomId, token, {
            action: "vote",
            duel,
            choice,
          });
          votesInFlightRef.current.delete(duel);
          applyServerRoom(res.room);
        } catch (err) {
          votesInFlightRef.current.delete(duel);
          if (err instanceof ApiError && err.status !== 0) {
            try {
              const res = await apiGetParty(roomId, token);
              applyServerRoom(res.room);
            } catch {
              /* poll loop will reconcile */
            }
            return;
          }
          throw err;
        }
      })();
    },
    [roomId, token, applyServerRoom]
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
