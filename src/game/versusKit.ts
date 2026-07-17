import type { Role, SoundId } from "../types.js";
import { ALL_SOUND_IDS } from "./soundIds.js";
import { SOUND_ROLE } from "./generator.js";
import { mulberry32 } from "./rng.js";

// Kit builder for standard versus matches. Versus is genre-free, so the kit is
// drawn from the whole catalog rather than a genre profile — but it keeps the
// same "tools to succeed" guarantee: every kit ships with a kick, a backbeat,
// and a timekeeper, so no shared kit can be musically unviable. Extras favour
// unused roles so the kit stays varied.

export const VERSUS_KIT_MIN = 4;
export const VERSUS_KIT_MAX = 8;

/** How many sounds the draft board offers each match (a seeded slice of the full
 * catalog). Sized ~2× the 12 picks so late-round choices stay real — 15 left the
 * board nearly empty by pick 8 once the versus-expansion voices landed. */
export const DRAFT_POOL_SIZE = 24;

/** Roles that can hold the pulse — a kit needs at least one. */
const TIMEKEEPER_ROLES: readonly Role[] = ["keepTime", "ride", "accent"];

type Rng = () => number;

function shuffle<T>(items: T[], rng: Rng): void {
  for (let i = items.length - 1; i > 0; i--) {
    const j = Math.floor(rng() * (i + 1));
    [items[i], items[j]] = [items[j], items[i]];
  }
}

/** First sound (in seeded order) whose role satisfies `match`, or undefined. */
function pickRole(
  pool: SoundId[],
  match: (role: Role) => boolean,
  rng: Rng
): SoundId | undefined {
  const candidates = pool.filter((id) => match(SOUND_ROLE[id]));
  shuffle(candidates, rng);
  return candidates[0];
}

/**
 * Deterministically pick a genre-free versus kit of `size` sounds (clamped to
 * 4–8): guarantee a kick, a backbeat, and a timekeeper, then fill with seeded
 * extras from the full catalog, preferring roles the kit doesn't have yet. All
 * randomness flows through mulberry32(seed); the caller stores both the seed and
 * the resulting kit, so clients never need to recompute this.
 */
export function pickVersusKit(size: number, seed: number): SoundId[] {
  const target = Math.min(
    VERSUS_KIT_MAX,
    Math.max(VERSUS_KIT_MIN, Math.floor(size))
  );
  const rng = mulberry32(seed);
  const chosen = new Set<SoundId>();

  const guarantee = (match: (role: Role) => boolean) => {
    const remaining = ALL_SOUND_IDS.filter((id) => !chosen.has(id));
    const id = pickRole(remaining, match, rng);
    if (id) chosen.add(id);
  };
  guarantee((r) => r === "kick");
  guarantee((r) => r === "backbeat");
  guarantee((r) => TIMEKEEPER_ROLES.includes(r));

  if (chosen.size < target) {
    const rolesInKit = new Set([...chosen].map((id) => SOUND_ROLE[id]));
    const missing = ALL_SOUND_IDS.filter((id) => !chosen.has(id));
    const newRole = missing.filter((id) => !rolesInKit.has(SOUND_ROLE[id]));
    const sameRole = missing.filter((id) => rolesInKit.has(SOUND_ROLE[id]));
    shuffle(newRole, rng);
    shuffle(sameRole, rng);
    for (const id of [...newRole, ...sameRole]) {
      if (chosen.size >= target) break;
      chosen.add(id);
    }
  }

  return ALL_SOUND_IDS.filter((id) => chosen.has(id));
}

/**
 * Deterministically pick the draft board's `size` sounds (a seeded slice of the
 * full catalog). Like a kit, the pool guarantees a kick, a backbeat, and a
 * timekeeper are on offer so neither drafter can end up unable to build a viable
 * beat; the rest is a seeded random fill from the whole catalog. Seeded off the
 * room seed, so both clients render the same board and the server (which is
 * authoritative) reproduces it exactly. Returned in canonical ALL_SOUND_IDS
 * order for a stable board layout.
 */
export function pickDraftPool(size: number, seed: number): SoundId[] {
  const target = Math.min(
    ALL_SOUND_IDS.length,
    Math.max(3, Math.floor(size))
  );
  const rng = mulberry32(seed);
  const chosen = new Set<SoundId>();

  const guarantee = (match: (role: Role) => boolean) => {
    const remaining = ALL_SOUND_IDS.filter((id) => !chosen.has(id));
    const id = pickRole(remaining, match, rng);
    if (id) chosen.add(id);
  };
  guarantee((r) => r === "kick");
  guarantee((r) => r === "backbeat");
  guarantee((r) => TIMEKEEPER_ROLES.includes(r));

  const rest = ALL_SOUND_IDS.filter((id) => !chosen.has(id));
  shuffle(rest, rng);
  for (const id of rest) {
    if (chosen.size >= target) break;
    chosen.add(id);
  }

  return ALL_SOUND_IDS.filter((id) => chosen.has(id));
}
