// Deterministic seedable RNG. Used so a given level (and the daily puzzle) always
// generates the exact same target beat for every player, enabling fair sharing.

/** mulberry32: tiny, fast, good-enough PRNG returning floats in [0, 1). */
export function mulberry32(seed: number): () => number {
  let a = seed >>> 0;
  return function () {
    a |= 0;
    a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

/** Hash an arbitrary string into a 32-bit seed (cyrb53-lite / FNV-ish). */
export function hashString(str: string): number {
  let h = 1779033703 ^ str.length;
  for (let i = 0; i < str.length; i++) {
    h = Math.imul(h ^ str.charCodeAt(i), 3432918353);
    h = (h << 13) | (h >>> 19);
  }
  return h >>> 0;
}

/** Seed derived from today's date so everyone gets the same daily puzzle. */
export function dailySeed(date = new Date()): number {
  const key = `${date.getFullYear()}-${date.getMonth() + 1}-${date.getDate()}`;
  // Seed namespace intentionally keeps the original "groovle" product name: it is baked
  // into every generated beat, so changing it would shift the daily puzzle and break
  // parity with already-shared links. Do not rename despite the Beatzle rebrand.
  return hashString(`groovle-${key}`);
}

/**
 * Personal Challenge seed: the player's anonymous device token folded in with the
 * date, so the bonus puzzle unlocked by finishing the daily is theirs alone and
 * still rotates every day. The token arrives as an argument rather than being read
 * here — game/rng.ts is reachable from api/ and must stay DOM-free, while the token
 * lives in localStorage (see game/deviceToken.ts).
 */
export function personalSeed(token: string, date = new Date()): number {
  const key = `${date.getFullYear()}-${date.getMonth() + 1}-${date.getDate()}`;
  return hashString(`groovle-personal-${token}-${key}`);
}
