// Small presentational helpers shared across the Beat Party screens.

/** m:ss for a whole-second countdown. */
export function formatCountdown(seconds: number): string {
  const m = Math.floor(seconds / 60);
  const s = seconds % 60;
  return `${m}:${String(s).padStart(2, "0")}`;
}

/** A distinct hue per seat so a player's chips, dots, and standings row all match. */
export function seatColorFor(seat: number, n: number): string {
  return `hsl(${Math.round((seat * 360) / Math.max(1, n))} 70% 55%)`;
}
