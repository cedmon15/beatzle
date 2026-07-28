// Watches for the one misconception new players reliably arrive with: that the
// kit panel picks which shape you place. It doesn't — shape and colour belong to
// the grid *row* (Grid.renderCells), and the kit only auditions (and, on the
// challenge puzzles, isolates) a sound. Palette answers a player who acts on the
// wrong model by washing every lane in its own colour, plus a line of copy.
//
// Two tells, both handled here:
//   1. Dragging a chip onto the grid. Palette detects that itself (pointer travel
//      ending over the grid) and calls showKitHint directly.
//   2. Using the kit as a brush: pick a chip, place a note, switch to a different
//      chip, place another. That sequence only makes sense if you believe the
//      selected chip decides the shape. noteChipTap/noteGridPlacement below track
//      it and fire KIT_HINT_EVENT.
//
// There is deliberately no per-device budget and nothing persisted: a player still
// reaching for the kit as a brush has not learned the rule yet, so the correction
// answers every single time. What keeps it from nagging is that a player who has
// got the idea stops reaching for a chip before each note, and the watcher needs
// exactly that to fire.

import type { SoundId } from "../types";

/**
 * Fired when a player's moves say they think the kit picks the shape. Carries no
 * detail: the correction washes every lane in its own colour rather than singling
 * out the sound they had in hand.
 */
export const KIT_HINT_EVENT = "groovle:kit-hint";

/**
 * Progress through "pick a chip, stamp a note, pick a different chip, stamp
 * another". `armed` is the chip currently in hand; `heldWhilePlacing` is the
 * distinct chips that were in hand as a note went down. Two of those is the fire
 * condition.
 *
 * Deliberately NOT conditioned on where the note landed. An earlier version only
 * fired when a note went into some row other than the held chip's, on the theory
 * that "audition a sound, place it in its own row" is honest play. It isn't the
 * tell either way: reaching for a chip *before each note* is the tell, and a
 * player doing that who happens to click the matching row gets the result they
 * expected, which quietly confirms the wrong model instead of correcting it.
 */
interface BrushWatch {
  armed: SoundId | null;
  heldWhilePlacing: SoundId[];
}

let watch: BrushWatch = { armed: null, heldWhilePlacing: [] };

/** Drop any progress — called when a Palette mounts (screen change). */
export function resetKitHintWatch(): void {
  watch = { armed: null, heldWhilePlacing: [] };
}

/** A kit chip was tapped. */
export function noteChipTap(id: SoundId): void {
  // Re-tapping the same chip is the deselect half of a toggle (or a repeat
  // audition) — no new intent, so it neither advances nor resets.
  if (id !== watch.armed) watch.armed = id;
}

/** A note was placed on the grid. Only placements count; removals never call this. */
export function noteGridPlacement(): void {
  const held = watch.armed;
  if (!held) return; // no chip in hand: nothing to misread
  if (!watch.heldWhilePlacing.includes(held)) watch.heldWhilePlacing.push(held);
  if (watch.heldWhilePlacing.length >= 2) {
    resetKitHintWatch();
    dispatchKitHint();
  }
}

function dispatchKitHint(): void {
  try {
    window.dispatchEvent(new CustomEvent(KIT_HINT_EVENT));
  } catch {
    // No window (SSR / tests) — nothing to surface.
  }
}
