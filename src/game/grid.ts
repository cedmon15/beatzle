// Display/timing alignment for the step grid. Every grid lays out on the same
// 16th-note bar: step counts that divide 16 evenly (4, 8, 16) spread their cells
// across these slots (with empty slots between), so a cell's position always maps
// to its moment in the bar. Other counts render at their own width.
//
// Shared by the Grid (layout) and the Sequencer (cosmetic playhead resolution) so
// the yellow playhead sweeps one slot at a time across the spread cells, even
// though audio only fires on the real steps.

export const SLOTS_PER_BAR = 16;

/** Number of display slots a `steps`-grid occupies on the 16th-note bar. */
export function barSlotsFor(steps: number): number {
  return steps > 0 && steps <= SLOTS_PER_BAR && SLOTS_PER_BAR % steps === 0
    ? SLOTS_PER_BAR
    : steps;
}
