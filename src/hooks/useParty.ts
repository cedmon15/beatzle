import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { track } from "@vercel/analytics";
import type { Pattern, SoundId } from "../types";
import { audioEngine, AUDIO_WAKE_EVENT } from "../audio/AudioEngine";
import { Sequencer } from "../audio/Sequencer";
import { getDeviceToken, savePlayerName } from "../game/deviceToken";
import { makeMelody } from "../game/melody";
import {
  clearCells as clearPatternCells,
  moveCells as movePatternCells,
  stampCells as stampPatternCells,
  type CellRef,
} from "../game/patternEdit";
import type { StampMode } from "./useGridSelection";
import { decodeVersusPattern, encodeVersusPattern } from "../game/versusCodec";
import {
  VERSUS_BPM_MAX,
  VERSUS_BPM_MIN,
  VERSUS_DEFAULT_BPM,
  VERSUS_MELODY_GENRE,
} from "../game/versusTypes";
import {
  PARTY_MIN_PLAYERS,
  TELEPHONE_MAX_LISTENS,
  TELEPHONE_REVEAL_ORIGIN,
  type RedactedPartyRoom,
  type TelephoneBeat,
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
  isLocalPartyRoomId,
  makeLocalPartyRoom,
} from "../lib/partyLocalMock";
import {
  createParty as apiCreateParty,
  getParty as apiGetParty,
  partyAction,
  type CreatePartyOpts,
  type PartyActionMsg,
} from "../lib/partyApi";
import { usePatternHistory } from "./usePatternHistory";
import { usePoll } from "./usePoll";
import type { PhoneGridLayout } from "./usePhoneGridLayout";
import { formatHash } from "./useRoute";

// State machine for a Beat Party match. Modeled on useVersus: server state
// arrives via polling (the backend applies expired draft/build/voting timers
// lazily on every poll), local state is the in-progress grid, playback, tempo,
// and countdown. Generalized from two seats to N (3–9) and with an in-game
// voting tournament of sequential heats instead of a public A/B ballot.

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
  | "error"
  // Telephone
  | "telephoneTurn"
  | "telephoneWait"
  | "telephoneReveal";

/**
 * Which loop is audible: my working grid, a revealed beat by seat index, or —
 * in telephone — the beat I'm copying / the chain's original.
 */
export type PartyPlaying = "mine" | "heard" | "origin" | number | null;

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

/**
 * versusCodec is strict — it wants every kit lane at the exact step length. A
 * telephone grid only holds the rows the player chose to add, so pad the rest
 * with silence before encoding.
 */
function padToKit(pattern: Pattern, kit: SoundId[], steps: number): Pattern {
  const p: Pattern = {};
  for (const id of kit) {
    p[id] = pattern[id]?.slice() ?? new Array(steps).fill(false);
  }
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
  heatIndex: number,
  forSeat: number
): RedactedPartyRoom | null {
  const t = room.tournament;
  if (!t?.heats || room.phase !== "voting") return null;
  if (heatIndex !== t.heatIndex) return null;
  const heat = t.heats[heatIndex];
  if (!heat || heat.winner !== undefined) return null;
  if (!heat.seats.includes(forSeat) || forSeat === you) return null;
  if (heat.myVote !== undefined) return null;

  const slot = heat.seats.indexOf(forSeat);
  const heats = t.heats.map((h, i) => {
    if (i !== heatIndex) return h;
    const tallies = h.tallies.map((v, s) => (s === slot ? v + 1 : v));
    return { ...h, myVote: forSeat, tallies };
  });
  return { ...room, tournament: { ...t, heats } };
}

/** Drop a cast while the heat is still open (mirror of server `unvote`). */
function applyOptimisticUnvote(
  room: RedactedPartyRoom,
  _you: number,
  heatIndex: number
): RedactedPartyRoom | null {
  const t = room.tournament;
  if (!t?.heats || room.phase !== "voting") return null;
  if (heatIndex !== t.heatIndex) return null;
  const heat = t.heats[heatIndex];
  if (!heat || heat.winner !== undefined) return null;
  if (heat.myVote === undefined) return null;

  const slot = heat.seats.indexOf(heat.myVote);
  const heats = t.heats.map((h, i) => {
    if (i !== heatIndex) return h;
    const tallies =
      slot < 0
        ? h.tallies
        : h.tallies.map((v, s) => (s === slot ? Math.max(0, v - 1) : v));
    // Omit myVote entirely — `{ myVote: undefined }` still serializes oddly in
    // some paths and `in` checks treat the key as present.
    const { myVote: _cleared, ...rest } = h;
    return { ...rest, tallies };
  });
  return { ...room, tournament: { ...t, heats } };
}

type PendingMutation = { kind: "start" } | { kind: "pick"; sound: SoundId };

/** heatIndex → seat backed, or `null` while an unvote POST is in flight. */
type InFlightVote = number | null;

/** True when the redacted heat already reflects the in-flight vote/unvote intent. */
function serverMatchesVoteIntent(
  server: RedactedPartyRoom,
  heatIndex: number,
  intent: InFlightVote
): boolean {
  const t = server.tournament;
  if (!t?.heats || server.phase !== "voting") return false;
  if (heatIndex !== t.heatIndex) return true; // heat moved on — drop the intent
  const heat = t.heats[heatIndex];
  if (!heat) return true;
  if (heat.winner !== undefined) return true; // settled — Cancel no longer applies
  if (intent === null) return heat.myVote === undefined;
  return heat.myVote === intent;
}

/** Re-apply every in-flight heat vote/unvote onto a fresh server snapshot. */
function mergeWithInFlightVotes(
  server: RedactedPartyRoom,
  inFlight: Map<number, InFlightVote>
): RedactedPartyRoom {
  let merged = server;
  const you = merged.you;
  if (you === null) return merged;
  for (const [heat, forSeat] of inFlight) {
    if (forSeat === null) {
      merged = applyOptimisticUnvote(merged, you, heat) ?? merged;
    } else {
      merged = applyOptimisticVote(merged, you, heat, forSeat) ?? merged;
    }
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
  /** heatIndex → seat backed (or null = unvote) while that POST is in flight. */
  const votesInFlightRef = useRef<Map<number, InFlightVote>>(new Map());
  // Feature: party vote-cancel — serialize vote/unvote POSTs so a Cancel that
  // fires while Vote is still in flight can't land first (server no-op) and
  // then get overwritten when the Vote response arrives.
  const voteGateRef = useRef(Promise.resolve());
  /** Highest CAS `v` applied — drop late polls that still carry a cancelled ballot. */
  const lastAppliedVRef = useRef(0);

  const applyServerRoom = useCallback((serverRoom: RedactedPartyRoom) => {
    const incomingV = serverRoom.v;
    // Feature: party vote-cancel — drop late polls older than a Cancel we already
    // applied. Missing `v` (old fixtures) always applies.
    if (
      typeof incomingV === "number" &&
      incomingV > 0 &&
      incomingV < lastAppliedVRef.current
    ) {
      return;
    }
    if (typeof incomingV === "number" && incomingV > lastAppliedVRef.current) {
      lastAppliedVRef.current = incomingV;
    }

    const inFlight = votesInFlightRef.current;
    if (inFlight.size > 0) {
      // Drop intents the server has already caught up with (or heat settled).
      for (const [heat, intent] of [...inFlight]) {
        if (serverMatchesVoteIntent(serverRoom, heat, intent)) {
          inFlight.delete(heat);
        }
      }
      if (inFlight.size > 0) {
        const merged = mergeWithInFlightVotes(serverRoom, inFlight);
        optimisticRoomRef.current = merged;
        setRoom(merged);
        return;
      }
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
    // Drop any queued vote/unvote from a previous room join.
    voteGateRef.current = Promise.resolve();
    lastAppliedVRef.current = 0;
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

  // ---------- telephone ----------

  const isTelephone = room?.gameMode === "telephone";
  const tele = room?.telephone;
  /** The seat whose turn is live (telephone build phase only). */
  const activeSeat =
    isTelephone && room?.phase === "build"
      ? (tele?.order[tele.turnIndex] ?? null)
      : null;
  const myTurn = activeSeat !== null && activeSeat === you;
  const myLink = myTurn ? tele?.links[tele.turnIndex] : undefined;
  const listensLeft = myLink
    ? Math.max(0, TELEPHONE_MAX_LISTENS - myLink.listens)
    : 0;

  const kit: SoundId[] = useMemo(() => {
    if (!room || you === null) return [];
    // Telephone hands out a per-turn kit (real lanes + decoys) on the link, not
    // on the player record — and only while it's actually your turn.
    if (room.gameMode === "telephone") return myLink?.kit ?? [];
    // Draft/random kits ride on the player record; shared mode uses room.kit.
    return me?.kit ?? room.kit ?? [];
  }, [room, you, me?.kit, myLink?.kit]);

  /**
   * Telephone grids start empty and grow a lane at a time as the player taps
   * kit chips — the Reveal Lab interaction, so a kit full of decoys doesn't
   * land as a wall of rows to rule out. Tournament grids always show every lane.
   */
  const [telephoneRows, setTelephoneRows] = useState<SoundId[]>([]);
  const telephoneRowsRef = useRef(telephoneRows);
  telephoneRowsRef.current = telephoneRows;
  const gridRows = isTelephone ? telephoneRows : kit;

  const melody = useMemo(
    () => (room ? makeMelody(VERSUS_MELODY_GENRE, room.steps, room.seed) : undefined),
    [room?.steps, room?.seed] // eslint-disable-line react-hooks/exhaustive-deps
  );

  // One write path for every grid edit — see useVersus.applyPattern. Declared up
  // here so the grid-init effect below can reset the undo stack alongside it.
  const applyPattern = useCallback(
    (next: Pattern) => {
      patternRef.current = next;
      if (seqRef.current?.isPlaying && playingRef.current === "mine") {
        seqRef.current.updatePattern(next);
      }
      setPattern(next);
      // Telephone: undo can resurrect a lane a chip-remove dropped — put the
      // row back on the grid so the restored hits are visible and editable.
      if (isTelephone && kit.length > 0) {
        const rows = telephoneRowsRef.current;
        if (kit.some((id) => next[id] != null && !rows.includes(id))) {
          const nextRows = kit.filter(
            (id) => rows.includes(id) || next[id] != null
          );
          telephoneRowsRef.current = nextRows;
          setTelephoneRows(nextRows);
        }
      }
      if (roomId && room) {
        saveLocalGrid(roomId, padToKit(next, kit, room.steps), kit, room.steps);
      }
    },
    [isTelephone, kit, room, roomId]
  );

  const history = usePatternHistory({
    read: () => patternRef.current,
    apply: applyPattern,
    sounds: gridRows,
    steps: room?.steps ?? 0,
  });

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

  // Dev preview: `#/party?room=local-result` fabricates a finished tournament so
  // the champion climax can be eyeballed without running a lobby.
  const local = isLocalPartyRoomId(roomId);
  useEffect(() => {
    if (!isLocalPartyRoomId(roomId) || roomRef.current) return;
    setRoom(makeLocalPartyRoom(roomId));
  }, [roomId]);

  // Phase-adaptive cadence (see useVersus): the lobby is a waiting room, so it
  // polls slower to cut idle Redis load; draft/build stay snappy. Party voting
  // stays at 2s because a heat settles the instant the last vote lands and
  // everyone wants to see that resolve promptly.
  const pollMs = !roomId
    ? 0
    : !room
      ? 1_500
      : room.phase === "done" || room.phase === "abandoned"
        ? 0
        : room.phase === "lobby"
          ? 3_000
          : room.phase === "voting"
            ? 2_000
            : 1_500;
  const { unreachable } = usePoll(
    roomId && !error && !local ? pollRoom : null,
    pollMs,
  );

  // ---------- local grid lifecycle ----------

  useEffect(() => {
    if (!room || !roomId || room.phase !== "build" || you === null) return;
    if (gridReadyRef.current || kit.length === 0) return;
    gridReadyRef.current = true;
    const fromServer = room.myPattern
      ? decodeVersusPattern(room.myPattern, kit, room.steps)
      : null;
    const fromLocal = loadLocalGrid(roomId, kit, room.steps);
    // Telephone opens on a blank grid — the player adds lanes as they decide
    // what they heard — so there is no all-lanes fallback here.
    const blank = isTelephone ? {} : emptyPattern(kit, room.steps);
    const initial = fromServer ?? fromLocal ?? blank;
    patternRef.current = initial;
    setPattern(initial);
    if (isTelephone) {
      // Restore only lanes that actually fire. A saved grid is padded to the
      // whole kit for the codec, so "lane is present" would put every decoy row
      // back on a rejoin — handing the player the answer they were narrowing to.
      const rows = kit.filter((id) => initial[id]?.some(Boolean));
      telephoneRowsRef.current = rows;
      setTelephoneRows(rows);
    }
    // Opening the grid (or rejoining onto one) isn't an edit.
    history.reset();
  }, [room, roomId, you, kit, history, isTelephone]);

  // Each telephone turn is a fresh grid — reset the ready latch when the turn
  // (or the phase) moves on, or the next player would inherit the last one.
  const turnCursor = isTelephone
    ? `${room?.phase}-${tele?.turnIndex ?? -1}`
    : null;
  const turnCursorRef = useRef<string | null>(null);
  useEffect(() => {
    const prev = turnCursorRef.current;
    if (prev === turnCursor) return;
    turnCursorRef.current = turnCursor;
    // Adopt the first cursor silently. This effect is declared after the
    // grid-init effect above, so resetting on the null → first-turn transition
    // would clear the latch that init had just set — and the next render would
    // re-init from the padded localStorage save, resurrecting every decoy row.
    if (prev === null || turnCursor === null) return;
    gridReadyRef.current = false;
    telephoneRowsRef.current = [];
    setTelephoneRows([]);
    patternRef.current = {};
    setPattern({});
  }, [turnCursor]);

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
          : room?.phase === "reveal"
            ? room.telephone?.revealDeadline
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
      const code = encodeVersusPattern(
        padToKit(patternRef.current, kit, room.steps),
        kit,
        room.steps
      );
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

  // One shot per build — but telephone runs a build per turn, so the latch has
  // to clear when the turn does or only the first player would ever auto-submit.
  useEffect(() => {
    autoSubmitRef.current = false;
  }, [turnCursor]);

  useEffect(() => {
    if (!room || room.phase !== "build" || you === null) return;
    // Telephone: only the player on the clock has anything to submit.
    if (isTelephone && !myTurn) return;
    const alreadyIn = isTelephone ? myLink?.submitted : me?.submitted;
    if (alreadyIn || autoSubmitRef.current) return;
    if (msLeft !== null && msLeft <= 0) {
      autoSubmitRef.current = true;
      void submit().catch(() => {
        /* server grace / forfeit resolves it */
      });
    }
  }, [
    msLeft,
    room,
    you,
    me?.submitted,
    submit,
    isTelephone,
    myTurn,
    myLink?.submitted,
  ]);

  // ---------- playback ----------

  const stopPlayback = useCallback(() => {
    seqRef.current?.stop();
    setPlaying(null);
    setPlayhead(-1);
  }, []);

  // The tournament moves on by itself (a heat settles the moment the last vote
  // lands, or the timer expires), so an audition left running would keep looping
  // the previous heat's beat over the new one. Silence playback whenever the
  // heat we're looking at changes, and on the way out of voting.
  // The same hazard applies to the telephone reveal, which advances on the
  // host's Next (or its backstop timer) while a beat may be auditioning.
  const heatCursor =
    room?.phase === "voting"
      ? `heat-${room.tournament?.heatIndex ?? 0}`
      : room?.phase === "reveal"
        ? `reveal-${room.telephone?.revealIndex ?? TELEPHONE_REVEAL_ORIGIN}`
        : room?.phase;
  const heatCursorRef = useRef(heatCursor);
  useEffect(() => {
    if (heatCursorRef.current === heatCursor) return;
    const prev = String(heatCursorRef.current ?? "");
    const wasStepped = prev.startsWith("heat-") || prev.startsWith("reveal-");
    heatCursorRef.current = heatCursor;
    if (wasStepped) stopPlayback();
  }, [heatCursor, stopPlayback]);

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

  /** Decode a telephone beat payload (the heard beat, or the chain's original). */
  const decodeTelephoneBeat = useCallback(
    (beat: TelephoneBeat | undefined): Pattern | null => {
      if (!room || !beat) return null;
      return decodeVersusPattern(beat.pattern, beat.kit, room.steps);
    },
    [room]
  );

  /** The beat this player is copying — server sends it only on your own turn. */
  const heardBeat = useMemo(
    () => decodeTelephoneBeat(tele?.hearing),
    [decodeTelephoneBeat, tele?.hearing]
  );
  /** The generated beat that started the chain; withheld until the reveal. */
  const originBeat = useMemo(
    () => decodeTelephoneBeat(tele?.origin),
    [decodeTelephoneBeat, tele?.origin]
  );

  /** One seat's telephone recreation, decoded with the kit they were shown. */
  const linkBeat = useCallback(
    (index: number): { pattern: Pattern; kit: SoundId[] } | null => {
      const link = tele?.links[index];
      if (!room || !link?.pattern || !link.kit) return null;
      const decoded = decodeVersusPattern(link.pattern, link.kit, room.steps);
      return decoded ? { pattern: decoded, kit: link.kit } : null;
    },
    [room, tele?.links]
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

  /** Play a telephone beat. Tempo is the room's — it's part of what you copy. */
  const playTelephone = useCallback(
    async (which: PartyPlaying, pattern: Pattern, loop = true) => {
      if (!room) return;
      await audioEngine.resume();
      seqRef.current?.stop();
      setPlaying(which);
      seqRef.current?.start(pattern, room.steps, room.bpm, {
        loop,
        onStep: setPlayhead,
        // One-shot listens must flip the transport back to idle when the bar
        // ends — otherwise Stop sticks until the player hits it by hand.
        onDone: loop
          ? undefined
          : () => {
              setPlayhead(-1);
              setPlaying(null);
            },
        melody,
      });
    },
    [room, melody]
  );

  /**
   * Spend one of your three plays. Each play is a single pass (not a loop) —
   * three listens means three full hearings, not three infinite audition starts.
   * Playback starts immediately and the POST rides along: the server owns the
   * count (so a refresh can't buy a fourth) but waiting on a round-trip before
   * hearing would be worse than the rare rejected listen.
   */
  const playHeard = useCallback(async () => {
    if (!roomId || !heardBeat || listensLeft <= 0) return;
    void partyAction(roomId, token, { action: "listen" })
      .then((res) => applyServerRoom(res.room))
      .catch(() => {
        /* poll loop reconciles the count */
      });
    await playTelephone("heard", heardBeat, false);
  }, [roomId, token, heardBeat, listensLeft, playTelephone, applyServerRoom]);

  const playOrigin = useCallback(async () => {
    if (!originBeat) return;
    await playTelephone("origin", originBeat);
  }, [originBeat, playTelephone]);

  const playLink = useCallback(
    async (index: number) => {
      const beat = linkBeat(index);
      if (!beat) return;
      await playTelephone(tele?.links[index]?.seat ?? index, beat.pattern);
    },
    [linkBeat, playTelephone, tele?.links]
  );

  // ---------- grid editing ----------

  /** A submitted beat is frozen, and only the build phase is editable at all. */
  const canEditGrid =
    !!room &&
    !!roomId &&
    room.phase === "build" &&
    (isTelephone ? myTurn && !myLink?.submitted : !me?.submitted);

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
      if (turningOn && !seqRef.current?.isPlaying) void audioEngine.preview(sound);
    },
    [applyPattern, canEditGrid, history, room]
  );

  // Desktop marquee tool — see useVersus.stampCells; the written cells go back
  // to the overlay so the block keeps the selection.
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

  /**
   * Telephone kit chip: add that lane to the grid, or drop it and its hits.
   * Rows stay in kit order so the grid never reshuffles as you narrow down.
   */
  const toggleKitSound = useCallback(
    (id: SoundId) => {
      if (!canEditGrid || !room) return;
      const rows = telephoneRowsRef.current;
      if (rows.includes(id)) {
        if (patternRef.current[id]?.some(Boolean)) {
          history.record(patternRef.current);
        }
        const nextRows = rows.filter((s) => s !== id);
        telephoneRowsRef.current = nextRows;
        setTelephoneRows(nextRows);
        const rest = { ...patternRef.current };
        delete rest[id];
        applyPattern(rest);
        setSelected(nextRows[0] ?? id);
        return;
      }
      const nextRows = kit.filter((s) => s === id || rows.includes(s));
      telephoneRowsRef.current = nextRows;
      setTelephoneRows(nextRows);
      applyPattern({
        ...patternRef.current,
        [id]: new Array(room.steps).fill(false),
      });
      setSelected(id);
      void audioEngine.preview(id);
    },
    [applyPattern, canEditGrid, history, kit, room]
  );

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

  /** Telephone: host walks the group on to the next beat in the chain. */
  const revealNext = useCallback(
    () => void doAction({ action: "revealNext" }),
    [doAction]
  );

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

  const runVoteMutation = useCallback(
    (
      heat: number,
      expected: InFlightVote,
      body: Extract<PartyActionMsg, { action: "vote" | "unvote" }>
    ) => {
      if (!roomId) return;
      const run = async () => {
        try {
          const res = await partyAction(roomId, token, body);
          // Keep the intent until the server snapshot matches — clearing on the
          // HTTP 200 alone lets a late poll (older `v`) resurrect the ballot.
          if (
            votesInFlightRef.current.get(heat) === expected &&
            serverMatchesVoteIntent(res.room, heat, expected)
          ) {
            votesInFlightRef.current.delete(heat);
          }
          applyServerRoom(res.room);
        } catch (err) {
          if (votesInFlightRef.current.get(heat) === expected) {
            votesInFlightRef.current.delete(heat);
          }
          if (err instanceof ApiError && err.status !== 0) {
            // Don't setError — that swaps the whole party to the error screen.
            // A rejected Cancel just reconciles from the server (ballot stays).
            console.warn(`[party] ${body.action} failed:`, err.message);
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
      };
      // `.then(run, run)` keeps the gate alive if a prior POST rejected.
      voteGateRef.current = voteGateRef.current.then(run, run);
    },
    [roomId, token, applyServerRoom]
  );

  const vote = useCallback(
    (heat: number, seat: number) => {
      if (!roomId) return;
      // Same as runOptimisticAction: don't put in-flight bookkeeping inside a
      // setState updater (React may defer it past the POST / next poll).
      const prev = roomRef.current;
      if (!prev || prev.you === null) return;
      const next = applyOptimisticVote(prev, prev.you, heat, seat);
      if (!next) return;
      optimisticRoomRef.current = next;
      votesInFlightRef.current.set(heat, seat);
      setRoom(next);
      runVoteMutation(heat, seat, { action: "vote", heat, seat });
    },
    [roomId, runVoteMutation]
  );

  const unvote = useCallback(
    (heat: number) => {
      if (!roomId) return;
      const prev = roomRef.current;
      if (!prev || prev.you === null) return;
      const next = applyOptimisticUnvote(prev, prev.you, heat);
      if (!next) return;
      optimisticRoomRef.current = next;
      votesInFlightRef.current.set(heat, null);
      setRoom(next);
      runVoteMutation(heat, null, { action: "unvote", heat });
    },
    [roomId, runVoteMutation]
  );
  const leave = useCallback(async () => {
    stopPlayback();
    // Local preview has no server seat to vacate — just stop audio; callers
    // navigate home/new-party via hash.
    if (isLocalPartyRoomId(roomId)) return;
    await doAction({ action: "leave" });
  }, [doAction, stopPlayback, roomId]);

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

  // Telephone branches off before the tournament ladder so the tested
  // tournament path is untouched.
  const telephoneScreen: PartyScreen | null = !isTelephone
    ? null
    : room?.phase === "build"
      ? myTurn && !myLink?.submitted
        ? "telephoneTurn"
        : "telephoneWait"
      : room?.phase === "reveal"
        ? "telephoneReveal"
        : null;

  const screen: PartyScreen = !roomId
    ? "home"
    : error
      ? "error"
      : !room
        ? "connecting"
        : room.phase === "lobby"
          ? "lobby"
          : (telephoneScreen ??
            (room.phase === "draft"
              ? "draft"
              : room.phase === "build"
                ? you !== null && !me?.submitted
                  ? "build"
                  : "waiting"
                : room.phase === "voting"
                  ? "voting"
                  : room.phase === "abandoned"
                    ? "abandoned"
                    : "result"));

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
    /** Lanes actually on the grid — the whole kit, except in telephone. */
    gridRows,
    pattern,
    selected,
    bpm,
    playhead,
    playing,
    submittedPhoneLayout,
    countdown,
    joinLink,
    revealedBeat,
    // ---- telephone ----
    isTelephone,
    telephone: tele,
    /** True while this player is the one on the clock. */
    myTurn,
    myLink,
    listensLeft,
    /** The beat to copy (own turn only) and the chain's original (reveal only). */
    heardBeat,
    originBeat,
    linkBeat,
    actions: {
      create,
      join,
      start,
      forceVote,
      pick,
      vote,
      unvote,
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
      leave,
      // ---- telephone ----
      toggleKitSound,
      playHeard,
      playOrigin,
      playLink,
      revealNext,
    },
  };
}
