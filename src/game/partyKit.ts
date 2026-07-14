import type { SoundId } from "../types.js";
import { ALL_SOUND_IDS } from "./soundIds.js";
import { SOUND_DENSITY, SOUND_ROLE } from "./generator.js";
import { mulberry32 } from "./rng.js";
import { pickDraftPool, pickVersusKit } from "./versusKit.js";
import { draftBoardSize, draftCopies, draftPickSeconds, snakeOrder } from "./partyTournament.js";
import type { PartyDraftState } from "./partyTypes.js";

// Pure kit/draft construction for Beat Party. Reuses the genre-free versus kit
// builder and draft-pool guarantees; adds N-player draft assembly (snake order,
// duplicate copies) and the deterministic timed-out auto-pick. Seeded off the
// room seed so the authoritative server and every client agree.

const PARTY_KIT_SALT = 0x9e3779b9;
const PARTY_DRAFT_POOL_SALT = 0x1b873593;
const PARTY_AUTOPICK_SALT = 0x9e3779b9;

function shuffle<T>(items: T[], rng: () => number): void {
  for (let i = items.length - 1; i > 0; i--) {
    const j = Math.floor(rng() * (i + 1));
    [items[i], items[j]] = [items[j], items[i]];
  }
}

const sig = (kit: SoundId[]): string => kit.join(",");
const perSeatSalt = (seat: number): number => Math.imul(PARTY_KIT_SALT, seat + 1) >>> 0;

/**
 * One distinct random kit per player, all the same `size`. Reseeds a colliding
 * kit off a bumped nonce so no two players get an identical kit (the catalog is
 * far larger than any kit, so a handful of tries always suffices).
 */
export function randomEachKits(n: number, size: number, seed: number): SoundId[][] {
  const kits: SoundId[][] = [];
  const seen = new Set<string>();
  for (let i = 0; i < n; i++) {
    let nonce = 0;
    let kit = pickVersusKit(size, (seed ^ perSeatSalt(i)) >>> 0);
    while (seen.has(sig(kit)) && nonce < 32) {
      nonce++;
      kit = pickVersusKit(size, (seed ^ perSeatSalt(i) ^ Math.imul(nonce, 0x85ebca6b)) >>> 0);
    }
    seen.add(sig(kit));
    kits.push(kit);
  }
  return kits;
}

/** Assemble the initial draft state for `n` players (deadline set by the caller). */
export function buildPartyDraftState(
  n: number,
  picksPerPlayer: number,
  seed: number
): PartyDraftState {
  const copies = draftCopies(n);
  const board = pickDraftPool(
    draftBoardSize(n, picksPerPlayer, ALL_SOUND_IDS.length),
    (seed ^ PARTY_DRAFT_POOL_SALT) >>> 0
  );
  const pool: SoundId[] = [];
  for (const id of board) {
    for (let c = 0; c < copies; c++) pool.push(id);
  }
  return {
    order: snakeOrder(n, picksPerPlayer),
    picks: Array.from({ length: n }, () => []),
    pool,
    pickIndex: 0,
    deadline: 0,
    copies,
    board,
  };
}

/** Seconds a party drafter gets per pick (scales down with lobby size). */
export function partyPickSeconds(n: number): number {
  return draftPickSeconds(n);
}

/**
 * The deterministic pick a timed-out drafter is given: the busiest available
 * sound in a role their kit is missing, excluding sounds already in their own
 * kit (kits must stay unique for the codec). Seeded off room seed + pick index
 * so any request that applies the timeout picks the same sound.
 */
export function partyAutoPickSound(draft: PartyDraftState, seed: number): SoundId {
  const seat = draft.order[draft.pickIndex];
  const mine = new Set(draft.picks[seat]);
  const myRoles = new Set(draft.picks[seat].map((id) => SOUND_ROLE[id]));
  const available = Array.from(new Set(draft.pool)).filter((id) => !mine.has(id));
  const missingRole = available.filter((id) => !myRoles.has(SOUND_ROLE[id]));
  const candidates = (missingRole.length > 0 ? missingRole : available).slice();
  const rng = mulberry32((seed ^ (PARTY_AUTOPICK_SALT + draft.pickIndex)) >>> 0);
  shuffle(candidates, rng);
  candidates.sort((a, b) => SOUND_DENSITY[b] - SOUND_DENSITY[a]);
  return candidates[0] ?? available[0] ?? draft.pool[0];
}
