import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { track } from "@vercel/analytics";
import type { Pattern, SoundId } from "../types";
import { audioEngine, AUDIO_WAKE_EVENT } from "../audio/AudioEngine";
import { Sequencer } from "../audio/Sequencer";
import { getDeviceToken, loadPlayerName, savePlayerName } from "../game/deviceToken";
import { makeMelody } from "../game/melody";
import {
  clearCells as clearPatternCells,
  moveCells as movePatternCells,
  stampCells as stampPatternCells,
  type CellRef,
} from "../game/patternEdit";
import type { StampMode } from "./useGridSelection";
import { decodeVersusPattern, encodeVersusPattern } from "../game/versusCodec";
import { DRAFT_POOL_SIZE, pickDraftPool } from "../game/versusKit";
import {
  DRAFT_ORDER,
  PICK_SECONDS,
  VERSUS_BPM_MAX,
  VERSUS_BPM_MIN,
  VERSUS_DEFAULT_BPM,
  VERSUS_MELODY_GENRE,
  type MatchMode,
  type RedactedRoom,
} from "../game/versusTypes";
import {
  ApiError,
  createRoom as apiCreateRoom,
  getClockOffset,
  getRoom as apiGetRoom,
  queueAction,
  roomAction,
  type CreateRoomOpts,
} from "../lib/versusApi";
import {
  isBackendMissing,
  closeLocalVoting,
  isLocalRoomId,
  makeLocalRoom,
  newLocalRoom,
  resolveLocalMatch,
} from "../lib/versusLocalMock";
import { usePatternHistory } from "./usePatternHistory";
import { usePoll } from "./usePoll";
import type { PhoneGridLayout } from "./usePhoneGridLayout";
import { formatHash } from "./useRoute";

// State machine for a versus match. Server state arrives via polling (the
// backend applies expired timers lazily on every poll); local state is the
// in-progress grid, playback, and countdown rendering. Modeled on useSandbox:
// one shared Sequencer, ref-guarded toggleCell, AUDIO_WAKE_EVENT resync.

export type VersusScreen =
  | "home"
  | "queue"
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
export type VersusPlaying = "mine" | 0 | 1 | null;

const gridKey = (roomId: string) => `groovle-versus-grid-${roomId}`;
const bpmKey = (roomId: string) => `groovle-versus-bpm-${roomId}`;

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
    /* private mode: rejoin just loses the tempo */
  }
}

function emptyPattern(kit: SoundId[], steps: number): Pattern {
  const p: Pattern = {};
  for (const id of kit) p[id] = new Array(steps).fill(false);
  return p;
}

function loadLocalGrid(
  roomId: string,
  kit: SoundId[],
  steps: number
): Pattern | null {
  try {
    const raw = localStorage.getItem(gridKey(roomId));
    return raw ? decodeVersusPattern(raw, kit, steps) : null;
  } catch {
    return null;
  }
}

function saveLocalGrid(
  roomId: string,
  pattern: Pattern,
  kit: SoundId[],
  steps: number
): void {
  try {
    localStorage.setItem(gridKey(roomId), encodeVersusPattern(pattern, kit, steps));
  } catch {
    /* private mode: rejoin just loses the grid */
  }
}

function clearLocalGrid(roomId: string): void {
  try {
    localStorage.removeItem(gridKey(roomId));
  } catch {
    /* ignore */
  }
}

/** Turn a failed create/queue call into copy for the home screen. */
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

// Optimistic lobby/draft mutations: mirror api/room-action + roomStore so the
// UI advances immediately; polls and the action response reconcile afterward.
function applyOptimisticReady(room: RedactedRoom, you: 0 | 1): RedactedRoom {
  const players = room.players.map((p, i) =>
    i === you ? { ...p, ready: true } : p
  );
  const bothReady =
    players.length === 2 && players.every((p) => p.ready);
  if (!bothReady || room.phase !== "lobby") {
    return { ...room, players };
  }
  const now = serverNow();
  if (room.matchMode === "draft") {
    return {
      ...room,
      players,
      phase: "draft",
      draft: {
        picks: [[], []],
        pool: pickDraftPool(DRAFT_POOL_SIZE, (room.seed ^ 0x1b873593) >>> 0),
        pickIndex: 0,
        deadline: now + PICK_SECONDS * 1000,
      },
    };
  }
  return {
    ...room,
    players,
    phase: "build",
    buildDeadline: now + room.buildSeconds * 1000,
  };
}

function applyOptimisticPick(
  room: RedactedRoom,
  you: 0 | 1,
  sound: SoundId
): RedactedRoom | null {
  const draft = room.draft;
  if (!draft || room.phase !== "draft") return null;
  if (DRAFT_ORDER[draft.pickIndex] !== you) return null;
  if (!draft.pool.includes(sound)) return null;

  const pool = draft.pool.filter((id) => id !== sound);
  const picks: [SoundId[], SoundId[]] = [
    you === 0 ? [...draft.picks[0], sound] : [...draft.picks[0]],
    you === 1 ? [...draft.picks[1], sound] : [...draft.picks[1]],
  ];
  const pickIndex = draft.pickIndex + 1;
  const now = serverNow();
  if (pickIndex >= DRAFT_ORDER.length) {
    return {
      ...room,
      phase: "build",
      buildDeadline: now + room.buildSeconds * 1000,
      draft: { ...draft, picks, pool, pickIndex },
    };
  }
  return {
    ...room,
    draft: {
      ...draft,
      picks,
      pool,
      pickIndex,
      deadline: now + PICK_SECONDS * 1000,
    },
  };
}

type PendingMutation =
  | { kind: "ready" }
  | { kind: "pick"; sound: SoundId }
  | { kind: "closeVoting" };

function applyOptimisticCloseVoting(
  room: RedactedRoom,
  you: 0 | 1
): RedactedRoom | null {
  if (room.phase !== "voting") return null;
  if (room.players[you]?.closedVoting) return null;
  const players = room.players.map((p, i) =>
    i === you ? { ...p, closedVoting: true } : p
  ) as RedactedRoom["players"];
  return { ...room, players };
}

function shouldKeepOptimistic(
  server: RedactedRoom,
  opt: RedactedRoom,
  pending: PendingMutation
): boolean {
  if (pending.kind === "ready") {
    const idx = server.you;
    if (idx === null) return false;
    if (!server.players[idx]?.ready && opt.players[idx]?.ready) return true;
  }
  if (pending.kind === "pick") {
    const serverPi = server.draft?.pickIndex ?? 0;
    const optPi = opt.draft?.pickIndex ?? 0;
    if (optPi > serverPi) return true;
  }
  if (pending.kind === "closeVoting") {
    const idx = server.you;
    if (idx === null) return false;
    if (!server.players[idx]?.closedVoting && opt.players[idx]?.closedVoting) {
      return true;
    }
  }
  // Poll can land before the POST returns while we're already in draft/build.
  return server.phase === "lobby" && opt.phase !== "lobby";
}

export function useVersus(roomId: string | undefined) {
  const token = useMemo(getDeviceToken, []);
  const seqRef = useRef<Sequencer>();
  if (!seqRef.current) seqRef.current = new Sequencer();

  const [room, setRoom] = useState<RedactedRoom | null>(null);
  // Mirror for optimistic actions — React may defer setState updaters, so we
  // must not gate the ready/pick POST on a side effect inside setRoom.
  const roomRef = useRef<RedactedRoom | null>(null);
  roomRef.current = room;
  const [error, setError] = useState<string | null>(null);
  /** Join was refused because both seats are taken (spectator fallback). */
  const [roomFull, setRoomFull] = useState(false);
  const [queueing, setQueueing] = useState(false);
  /** Which mode we're queued for, so cancel targets the right queue list. */
  const queueModeRef = useRef<MatchMode>("standard");
  const [busy, setBusy] = useState(false);
  /** Shown on the home/queue screens when create or matchmaking fails. */
  const [homeError, setHomeError] = useState<string | null>(null);

  // In-flight optimistic ready/pick — polls must not rewind the UI to stale state.
  const pendingMutationRef = useRef<PendingMutation | null>(null);
  const optimisticRoomRef = useRef<RedactedRoom | null>(null);

  const applyServerRoom = useCallback((serverRoom: RedactedRoom) => {
    const pending = pendingMutationRef.current;
    const opt = optimisticRoomRef.current;
    // Feature: optimistic UI — re-apply the in-flight mutation onto the latest
    // poll so we don't freeze a pre-POST snapshot (e.g. opponent still "not ready").
    if (pending && opt && serverRoom.you !== null) {
      let merged: RedactedRoom | null = null;
      if (
        pending.kind === "ready" &&
        !serverRoom.players[serverRoom.you]?.ready &&
        opt.players[serverRoom.you]?.ready
      ) {
        merged = applyOptimisticReady(serverRoom, serverRoom.you);
      } else if (pending.kind === "pick" && shouldKeepOptimistic(serverRoom, opt, pending)) {
        merged = applyOptimisticPick(serverRoom, serverRoom.you, pending.sound);
      } else if (
        pending.kind === "closeVoting" &&
        !serverRoom.players[serverRoom.you]?.closedVoting &&
        opt.players[serverRoom.you]?.closedVoting
      ) {
        merged = applyOptimisticCloseVoting(serverRoom, serverRoom.you);
      }
      if (merged) {
        optimisticRoomRef.current = merged;
        setRoom(merged);
        return;
      }
    }
    if (pending && opt && shouldKeepOptimistic(serverRoom, opt, pending)) {
      setRoom(opt);
    } else {
      setRoom(serverRoom);
    }
  }, []);

  const clearOptimistic = useCallback(() => {
    pendingMutationRef.current = null;
    optimisticRoomRef.current = null;
  }, []);

  const [pattern, setPattern] = useState<Pattern>({});
  const patternRef = useRef(pattern);
  patternRef.current = pattern;
  const gridReadyRef = useRef(false);
  // Per-player tempo: each player sets their own beat's BPM on the build grid.
  const [bpm, setBpmState] = useState<number>(VERSUS_DEFAULT_BPM);
  const bpmRef = useRef(bpm);
  bpmRef.current = bpm;
  const bpmReadyRef = useRef(false);
  const [selected, setSelected] = useState<SoundId>("bass");
  // Feature: phone result grid should match the build layout used at submit time.
  const [submittedPhoneLayout, setSubmittedPhoneLayout] = useState<
    PhoneGridLayout | undefined
  >(undefined);
  const buildPhoneLayoutRef = useRef<PhoneGridLayout | undefined>(undefined);
  const [playhead, setPlayhead] = useState(-1);
  useEffect(() => {
    // Clear stale layout snapshots when switching rooms/remounting flows.
    setSubmittedPhoneLayout(undefined);
    buildPhoneLayoutRef.current = undefined;
    bpmReadyRef.current = false;
    clearOptimistic();
  }, [roomId, clearOptimistic]);

  // Seed my tempo once the room is known: a refresh-mirror wins, else the room
  // default. Later polls must not clobber a tempo I'm actively dragging.
  useEffect(() => {
    if (!room || !roomId || bpmReadyRef.current) return;
    bpmReadyRef.current = true;
    const initial = loadLocalBpm(roomId) ?? room.bpm ?? VERSUS_DEFAULT_BPM;
    setBpmState(clampBpm(initial));
  }, [room, roomId]);

  const [playing, setPlaying] = useState<VersusPlaying>(null);
  const playingRef = useRef<VersusPlaying>(playing);
  playingRef.current = playing;

  // 250ms tick drives countdowns and the deadline auto-submit.
  const [now, setNow] = useState(() => Date.now());
  const autoSubmitRef = useRef(false);

  const you = room?.you ?? null;
  const me = you !== null ? room?.players[you] : undefined;
  const opponent =
    room && you !== null ? room.players[(1 - you) as 0 | 1] : undefined;

  const kit: SoundId[] = useMemo(() => {
    if (!room) return [];
    if (room.matchMode === "standard") return room.kit ?? [];
    if (you === null) return [];
    return room.draft?.picks[you] ?? [];
  }, [room, you]);

  // Versus is genre-free; the melodic voices use one fixed consonant key so
  // every client and every voter hears the same notes.
  const melody = useMemo(
    () => (room ? makeMelody(VERSUS_MELODY_GENRE, room.steps, room.seed) : undefined),
    [room?.steps, room?.seed] // eslint-disable-line react-hooks/exhaustive-deps
  );

  // One write path for every grid edit: ref first (Strict Mode), then the live
  // loop, then state, then the refresh-rejoin mirror. Declared up here so the
  // grid-init effect below can reset the undo stack alongside it.
  const applyPattern = useCallback(
    (next: Pattern) => {
      patternRef.current = next;
      if (seqRef.current?.isPlaying && playingRef.current === "mine") {
        seqRef.current.updatePattern(next);
      }
      setPattern(next);
      if (roomId && room) saveLocalGrid(roomId, next, kit, room.steps);
    },
    [kit, room, roomId]
  );

  const history = usePatternHistory({
    read: () => patternRef.current,
    apply: applyPattern,
    sounds: kit,
    steps: room?.steps ?? 0,
  });

  // ---------- local-dev mock (no backend) ----------

  // Plain `npm run dev` has no api/ functions, so real matches are unreachable.
  // A create/quick-match in DEV falls back to a "local-" room id; here we
  // fabricate that room entirely on the client and skip all polling.
  const local = isLocalRoomId(roomId);
  useEffect(() => {
    if (!isLocalRoomId(roomId) || roomRef.current) return;
    setRoom(makeLocalRoom(roomId));
  }, [roomId]);

  // ---------- polling ----------

  const pollRoom = useCallback(async () => {
    if (!roomId) return;
    try {
      const res = await apiGetRoom(roomId, token);
      applyServerRoom(res.room);
      setError(null);
    } catch (err) {
      if (err instanceof ApiError && err.status === 404) {
        setError("This room has expired or never existed.");
        return; // don't keep hammering a dead room
      }
      throw err; // network-ish: let usePoll back off + flag unreachable
    }
  }, [roomId, token, applyServerRoom]);

  // Phase-adaptive cadence: only the live phases (draft/build — where a stale
  // view or an inaccurate countdown is actually felt) need the snappy 1.5s. The
  // lobby is a pure waiting room and voting resolves over seconds, so both poll
  // slower — roughly halving the per-player Redis command rate in the phases a
  // match spends most of its idle time in. Hidden tabs slow further in usePoll;
  // done/abandoned stop entirely. (build uses an absolute buildDeadline, so a
  // player who notices the lobby→build flip a cycle late still sees the correct
  // remaining time — they just start a beat later.)
  const pollMs = !roomId
    ? 0
    : !room
      ? 1_500
      : room.phase === "done" || room.phase === "abandoned"
        ? 0
        : room.phase === "lobby" || room.phase === "voting"
          ? 3_000
          : 1_500;
  const { unreachable } = usePoll(
    roomId && !error && !local ? pollRoom : null,
    pollMs
  );

  // Random-queue poll: watch for a match, then jump into the room.
  const pollQueue = useCallback(async () => {
    const res = await queueAction("poll", token, loadPlayerName() || "Challenger");
    if (res.matched && res.roomId) {
      setQueueing(false);
      window.location.hash = formatHash({ mode: "versus", room: res.roomId });
    }
  }, [token]);
  usePoll(queueing ? pollQueue : null, 2_000);

  // ---------- local grid lifecycle ----------

  // When the build phase opens (kit known), initialize the working grid from
  // the server copy (already submitted), the localStorage mirror (refresh
  // mid-build), or empty.
  useEffect(() => {
    if (!room || !roomId || room.phase !== "build" || you === null) return;
    if (gridReadyRef.current) return;
    if (kit.length === 0) return;
    gridReadyRef.current = true;
    const fromServer = room.myPattern
      ? decodeVersusPattern(room.myPattern, kit, room.steps)
      : null;
    const fromLocal = loadLocalGrid(roomId, kit, room.steps);
    const initial = fromServer ?? fromLocal ?? emptyPattern(kit, room.steps);
    patternRef.current = initial;
    setPattern(initial);
    // Opening the grid (or rejoining onto one) isn't an edit — nothing behind
    // it to walk back to, and the old kit's lanes wouldn't render here anyway.
    history.reset();
  }, [room, roomId, you, kit, history]);

  // Keep the brush on a sound that exists in this kit.
  useEffect(() => {
    if (kit.length > 0 && !kit.includes(selected)) setSelected(kit[0]);
  }, [kit, selected]);

  // ---------- countdowns + auto-submit ----------

  const deadline =
    room?.phase === "build"
      ? room.buildDeadline
      : room?.phase === "draft"
        ? room.draft?.deadline
        : room?.phase === "voting"
          ? room.votingDeadline
          : undefined;

  useEffect(() => {
    if (deadline === undefined) return;
    const id = window.setInterval(() => setNow(Date.now()), 250);
    return () => window.clearInterval(id);
  }, [deadline]);

  const msLeft =
    deadline !== undefined ? deadline - (now + getClockOffset()) : null;
  const countdown =
    msLeft !== null ? Math.max(0, Math.ceil(msLeft / 1000)) : null;

  const submit = useCallback(async (layout?: PhoneGridLayout) => {
    if (!roomId || !room || you === null) return;
    const submitLayout = layout ?? buildPhoneLayoutRef.current;
    setSubmittedPhoneLayout(submitLayout);
    const code = encodeVersusPattern(patternRef.current, kit, room.steps);

    // Local-dev mock: grade against a bot on-device and jump straight to result.
    if (isLocalRoomId(roomId)) {
      setRoom(resolveLocalMatch(room, code, bpmRef.current, patternRef.current));
      clearLocalGrid(roomId);
      seqRef.current?.stop();
      setPlaying(null);
      setPlayhead(-1);
      return;
    }

    setBusy(true);
    try {
      const res = await roomAction(roomId, token, {
        action: "submit",
        pattern: code,
        bpm: bpmRef.current,
      });
      track("versus_submit", { matchMode: room.matchMode, judge: room.judge });
      setRoom(res.room);
      clearLocalGrid(roomId);
      seqRef.current?.stop();
      setPlaying(null);
      setPlayhead(-1);
    } catch (err) {
      if (err instanceof ApiError && err.status === 409) {
        // Race with the deadline/opponent: the next poll shows the truth.
        return;
      }
      throw err;
    } finally {
      setBusy(false);
    }
  }, [roomId, room, you, kit, token]);

  // Deadline hit with no submit: send whatever is on the grid, exactly once.
  useEffect(() => {
    if (!room || room.phase !== "build" || you === null) return;
    if (me?.submitted || autoSubmitRef.current) return;
    if (msLeft !== null && msLeft <= 0) {
      autoSubmitRef.current = true;
      void submit().catch(() => {
        /* server grace window / forfeit will resolve it */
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

  /** Decode a revealed beat (post-match) by seat index. */
  const revealedBeat = useCallback(
    (idx: 0 | 1): { pattern: Pattern; kit: SoundId[] } | null => {
      if (!room?.patterns) return null;
      const code = room.patterns[idx];
      if (!code) return null;
      const beatKit =
        room.matchMode === "standard"
          ? (room.kit ?? [])
          : (room.draft?.picks[idx] ?? []);
      const decoded = decodeVersusPattern(code, beatKit, room.steps);
      return decoded ? { pattern: decoded, kit: beatKit } : null;
    },
    [room]
  );

  const playBeat = useCallback(
    async (idx: 0 | 1) => {
      if (!room) return;
      const beat = revealedBeat(idx);
      if (!beat) return;
      await audioEngine.resume();
      seqRef.current?.stop();
      setPlaying(idx);
      // Each revealed beat plays at the tempo its creator chose.
      const beatBpm = room.players[idx]?.bpm ?? room.bpm;
      seqRef.current?.start(beat.pattern, room.steps, beatBpm, {
        loop: true,
        onStep: setPlayhead,
        melody,
      });
    },
    [room, revealedBeat, melody]
  );

  // ---------- grid editing ----------

  /** A submitted beat is frozen, and only the build phase is editable at all. */
  const canEditGrid = !!room && !!roomId && room.phase === "build" && !me?.submitted;

  const toggleCell = useCallback(
    (sound: SoundId, step: number) => {
      if (!canEditGrid || !room) return;
      history.record(patternRef.current);
      const row = (
        patternRef.current[sound] ?? new Array(room.steps).fill(false)
      ).slice();
      const turningOn = !row[step];
      row[step] = turningOn;
      applyPattern({ ...patternRef.current, [sound]: row });
      if (turningOn && !seqRef.current?.isPlaying) {
        void audioEngine.preview(sound);
      }
    },
    [applyPattern, canEditGrid, history, room]
  );

  // Desktop marquee tool: move a selected block (a drag) or repeat it (Ctrl+V).
  // The written cells go back to the overlay so the block keeps the selection.
  // No preview: a block of voices firing at once is noise.
  const stampCells = useCallback(
    (cells: CellRef[], dRow: number, dStep: number, mode: StampMode) => {
      if (!canEditGrid || !room) return [];
      const write = mode === "move" ? movePatternCells : stampPatternCells;
      const { pattern: next, stamped } = write(
        patternRef.current,
        kit,
        room.steps,
        cells,
        dRow,
        dStep
      );
      if (next === patternRef.current) return [];
      history.record(patternRef.current, cells);
      applyPattern(next);
      return stamped;
    },
    [applyPattern, canEditGrid, history, kit, room]
  );

  const clearCells = useCallback(
    (cells: CellRef[]) => {
      if (!canEditGrid) return;
      const next = clearPatternCells(patternRef.current, cells);
      if (next === patternRef.current) return;
      history.record(patternRef.current, cells);
      applyPattern(next);
    },
    [applyPattern, canEditGrid, history]
  );

  /** Ctrl+Z — frozen once the beat is in, like every other edit. */
  const undo = useCallback(
    (onRemoved?: (cells: CellRef[]) => void) =>
      canEditGrid ? history.undo(onRemoved) : null,
    [canEditGrid, history]
  );

  const clearGrid = useCallback(() => {
    if (!room || !roomId) return;
    history.record(patternRef.current);
    applyPattern(emptyPattern(kit, room.steps));
  }, [applyPattern, history, kit, room, roomId]);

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
    // Auto-submit uses this latest build value when no explicit click payload exists.
    buildPhoneLayoutRef.current = layout;
  }, []);
  const auditionSound = useCallback((id: SoundId) => {
    void audioEngine.preview(id);
  }, []);

  // ---------- lobby / room actions ----------

  const runOptimisticAction = useCallback(
    async (
      pending: PendingMutation,
      action: Parameters<typeof roomAction>[2],
      compute: (room: RedactedRoom) => RedactedRoom | null
    ) => {
      if (!roomId) return;
      // Compute from roomRef synchronously — a setState updater may not run
      // before the next line (React 18), which previously skipped the POST while
      // still painting optimistic ready (match stuck on "opponent not ready").
      const prev = roomRef.current;
      if (!prev) return;
      const next = compute(prev);
      if (!next) return;
      pendingMutationRef.current = pending;
      optimisticRoomRef.current = next;
      setRoom(next);
      try {
        const res = await roomAction(roomId, token, action);
        clearOptimistic();
        applyServerRoom(res.room);
      } catch (err) {
        clearOptimistic();
        if (err instanceof ApiError && err.status !== 0) {
          // Conflict or phase moved on — one fresh read beats a blind revert.
          try {
            const res = await apiGetRoom(roomId, token);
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
    async (
      action: Parameters<typeof roomAction>[2],
      onError?: (err: ApiError) => boolean
    ) => {
      if (!roomId) return;
      setBusy(true);
      try {
        const res = await roomAction(roomId, token, action);
        applyServerRoom(res.room);
      } catch (err) {
        if (err instanceof ApiError && onError?.(err)) return;
        if (err instanceof ApiError && err.status !== 0) {
          // Room state moved on under us; the next poll reconciles.
          return;
        }
        throw err;
      } finally {
        setBusy(false);
      }
    },
    [roomId, token, applyServerRoom]
  );

  const create = useCallback(
    async (opts: Omit<CreateRoomOpts, "token">) => {
      savePlayerName(opts.name);
      setHomeError(null);
      setBusy(true);
      try {
        const res = await apiCreateRoom({ ...opts, token });
        track("versus_create", { matchMode: opts.matchMode, judge: opts.judge });
        window.location.hash = formatHash({ mode: "versus", room: res.roomId });
      } catch (err) {
        if (
          import.meta.env.DEV &&
          err instanceof ApiError &&
          isBackendMissing(err.status)
        ) {
          // No backend under `npm run dev` — drop into an on-device mock match.
          window.location.hash = formatHash({
            mode: "versus",
            room: newLocalRoom(opts),
          });
          return;
        }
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
      track("versus_join");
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

  const ready = useCallback(() => {
    void runOptimisticAction(
      { kind: "ready" },
      { action: "ready" },
      (r) =>
        r.you !== null && !r.players[r.you]?.ready
          ? applyOptimisticReady(r, r.you)
          : null
    );
  }, [runOptimisticAction]);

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
  // Feature: 3-minute crowd-vote cap — local mock has no poll repair path, so
  // finalize when the countdown hits 0 the same way the API does on GET.
  useEffect(() => {
    if (!local || !room || room.phase !== "voting") return;
    const dl = room.votingDeadline;
    if (dl === undefined || Date.now() <= dl) return;
    setRoom(closeLocalVoting(room));
  }, [local, room, countdown]);

  const closeVoting = useCallback(() => {
    // Local-dev vote mock: bot closes with you so a solo tester can finish.
    if (isLocalRoomId(roomId) && roomRef.current) {
      setRoom(closeLocalVoting(roomRef.current));
      return;
    }
    void runOptimisticAction(
      { kind: "closeVoting" },
      { action: "closeVoting" },
      (r) =>
        r.you !== null && !r.players[r.you]?.closedVoting
          ? applyOptimisticCloseVoting(r, r.you)
          : null
    );
  }, [roomId, runOptimisticAction]);
  const leave = useCallback(async () => {
    stopPlayback();
    await doAction({ action: "leave" });
  }, [doAction, stopPlayback]);

  // ---------- random queue ----------

  const joinQueue = useCallback(
    async (name: string, mode: MatchMode = "standard") => {
      savePlayerName(name);
      queueModeRef.current = mode;
      setHomeError(null);
      track("versus_queue", { matchMode: mode });
      setBusy(true);
      try {
        const res = await queueAction("join", token, name, mode);
        if (res.matched && res.roomId) {
          window.location.hash = formatHash({ mode: "versus", room: res.roomId });
        } else {
          setQueueing(true);
        }
      } catch (err) {
        if (
          import.meta.env.DEV &&
          err instanceof ApiError &&
          isBackendMissing(err.status)
        ) {
          // No backend under `npm run dev` — skip the queue and mock a match.
          // Feature: local queue mock — mark isQueueMatch so draft/standard
          // queue paths settle on the same VersusResult climax as friend rooms.
          window.location.hash = formatHash({
            mode: "versus",
            room: newLocalRoom({
              name,
              matchMode: mode,
              isQueueMatch: true,
            }),
          });
          return;
        }
        setHomeError(homeActionError(err));
      } finally {
        setBusy(false);
      }
    },
    [token]
  );

  const cancelQueue = useCallback(async () => {
    setQueueing(false);
    try {
      await queueAction(
        "cancel",
        token,
        loadPlayerName() || "Challenger",
        queueModeRef.current
      );
    } catch {
      /* heartbeat expiry cleans up regardless */
    }
  }, [token]);

  // ---------- links ----------

  const joinLink = roomId
    ? `${window.location.origin}${window.location.pathname}${formatHash({ mode: "versus", room: roomId })}`
    : "";
  const voteLink = roomId
    ? `${window.location.origin}${window.location.pathname}${formatHash({ mode: "vote", room: roomId })}`
    : "";

  // ---------- audio lifecycle (same as useSandbox) ----------

  useEffect(() => () => seqRef.current?.stop(), []);
  useEffect(() => {
    const onWake = () => seqRef.current?.resyncClock();
    window.addEventListener(AUDIO_WAKE_EVENT, onWake);
    return () => window.removeEventListener(AUDIO_WAKE_EVENT, onWake);
  }, []);

  // ---------- screen ----------

  const screen: VersusScreen = !roomId
    ? queueing
      ? "queue"
      : "home"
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
    opponent,
    kit,
    pattern,
    selected,
    bpm,
    playhead,
    playing,
    submittedPhoneLayout,
    countdown,
    joinLink,
    voteLink,
    revealedBeat,
    actions: {
      create,
      join,
      ready,
      pick,
      toggleCell,
      stampCells,
      clearCells,
      undo,
      clearGrid,
      selectSound,
      setBpm,
      setBuildPhoneLayout,
      auditionSound,
      playMine,
      playBeat,
      stopPlayback,
      submit,
      closeVoting,
      leave,
      joinQueue,
      cancelQueue,
    },
  };
}
