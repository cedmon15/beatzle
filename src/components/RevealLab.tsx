import { useCallback, useState } from "react";
import type { SoundId } from "../types";
import type { CellRef } from "../game/patternEdit";
import { useRevealLab } from "../hooks/useRevealLab";
import { RevealPreview } from "./RevealPreview";
import { useClearAnimation } from "../hooks/useClearAnimation";
import { useMobileLayout } from "../hooks/useMobileLayout";
import { usePhoneGridLayout } from "../hooks/usePhoneGridLayout";
import { barSlotsFor } from "../game/grid";
import { VERSUS_BPM_MAX, VERSUS_BPM_MIN } from "../game/versusTypes";
import type { RevealSlot, StingKind } from "../game/revealStore";
import { ClearBurst } from "./ClearBurst";
import { Grid } from "./Grid";
import { GridWrap } from "./GridWrap";
import { GridLayoutToggle } from "./GridLayoutToggle";
import { Palette } from "./Palette";
import { Header } from "./Header";
import { ClearIcon } from "./ClearIcon";
import { EqIcon } from "./EqIcon";
import { noteTransport } from "../game/firstVisit";

// Dev-only composer (mode === "revlab") for the result-reveal audio. Three tabs:
// the looping "bed" is a Sound-Lab-style 32-step grid (tap kit chips to add /
// remove rows); the "win" / "loss" stings are external sound-effect FILES (not
// the kit synths — see public/reveal/) chosen from a small library. What you set
// here is what the battle/party result plays on the crown.

interface RevealLabProps {
  onHome: () => void;
}

const SLOTS: { id: RevealSlot; label: string; hint: string }[] = [
  {
    id: "bed",
    label: "Reveal bed",
    hint: "Loops while the numbers churn and the grading bars fill.",
  },
  {
    id: "win",
    label: "Win sting",
    hint: "External sound — plays once on the crown when you win.",
  },
  {
    id: "loss",
    label: "Loss sting",
    hint: "External sound — plays once on the crown when you lose.",
  },
];

export function RevealLab({ onHome }: RevealLabProps) {
  const {
    slot,
    bpm,
    steps,
    pattern,
    selected,
    playhead,
    playing,
    sounds,
    catalog,
    hasHits,
    justSaved,
    stingId,
    stingLibrary,
    actions,
  } = useRevealLab();
  const [preview, setPreview] = useState<null | "win" | "loss">(null);
  const { gridRef, handleClear, spawnCellFall, spawnCellsFall, bursts, dismissBurst } =
    useClearAnimation(actions.clear);
  const handleUndo = useCallback(
    () => actions.undo(spawnCellsFall),
    [actions.undo, spawnCellsFall]
  );
  const handleToggle = useCallback(
    (sound: SoundId, step: number) => {
      if (pattern[sound]?.[step]) spawnCellFall(sound, step);
      actions.toggleCell(sound, step);
    },
    [pattern, spawnCellFall, actions.toggleCell]
  );
  // Delete on a marquee block: the selection tumbles off as one staggered burst
  // rather than blinking out — same move as toggling each of its cells off.
  const handleClearCells = useCallback(
    (cells: CellRef[]) => {
      spawnCellsFall(cells);
      actions.clearCells(cells);
    },
    [actions.clearCells, spawnCellsFall]
  );
  const isMobile = useMobileLayout();
  const { mode: phoneGridLayout, toggle: togglePhoneGridLayout } =
    usePhoneGridLayout();
  const wideGrid = barSlotsFor(steps) > 16;
  const showGridToggle = wideGrid || (isMobile && barSlotsFor(steps) >= 16);
  const buildLayout = showGridToggle ? phoneGridLayout : undefined;

  const active = SLOTS.find((s) => s.id === slot)!;
  const isBed = slot === "bed";

  const tapTransport = (action: () => void) => () => {
    noteTransport();
    action();
  };

  if (preview) {
    return <RevealPreview outcome={preview} onExit={() => setPreview(null)} />;
  }

  return (
    <>
      <Header mode="revlab" onHome={onHome} />
      <main className="stage">
        <div className="build-prompt">
          <b>Reveal lab.</b>
          <span>
            Dev only —{" "}
            {isBed
              ? "tap kit sounds to add/remove grid rows. "
              : ""}
            {active.hint}
          </span>
          {isBed && showGridToggle && (
            <GridLayoutToggle
              mode={phoneGridLayout}
              onToggle={togglePhoneGridLayout}
              className="build-prompt__layout-toggle"
            />
          )}
        </div>

        <div className="panel">
          <div className="panel__head">
            <span className="label">Slot</span>
          </div>
          <div className="revlab-tabs">
            {SLOTS.map((s) => (
              <button
                key={s.id}
                type="button"
                className={`btn btn--sm ${
                  slot === s.id ? "btn--primary" : "btn--ghost"
                }`}
                onClick={() => actions.selectSlot(s.id)}
              >
                {s.label}
              </button>
            ))}
          </div>
        </div>

        <div className="panel">
          <div className="panel__head">
            <span className="label">Preview reveal</span>
            <span className="label">The real result screen — bed + sting</span>
          </div>
          <div className="transport">
            <button
              type="button"
              className="btn btn--sm btn--ghost"
              onClick={() => setPreview("win")}
            >
              ▶ Preview win screen
            </button>
            <button
              type="button"
              className="btn btn--sm btn--ghost"
              onClick={() => setPreview("loss")}
            >
              ▶ Preview loss screen
            </button>
          </div>
        </div>

        {isBed ? (
          <>
            <div className="panel">
              <div className="transport">
                <button
                  type="button"
                  className="btn btn--ghost"
                  onClick={tapTransport(playing ? actions.stop : actions.play)}
                >
                  {playing ? (
                    <>
                      <EqIcon bpm={bpm} /> Stop
                    </>
                  ) : (
                    "▶ Play loop"
                  )}
                </button>
                <button
                  type="button"
                  className="btn btn--primary"
                  onClick={actions.save}
                  disabled={!hasHits}
                >
                  {justSaved ? "Saved ✓" : "Save"}
                </button>
                <button
                  type="button"
                  className="btn btn--ghost"
                  onClick={actions.resetToDefault}
                >
                  Reset to default
                </button>
              </div>
              <div className="remix-tempo">
                <label className="sandbox-bpm">
                  <span className="label">Tempo</span>
                  <input
                    type="range"
                    min={VERSUS_BPM_MIN}
                    max={VERSUS_BPM_MAX}
                    value={bpm}
                    onChange={(e) => actions.setBpm(Number(e.target.value))}
                    aria-label="Tempo in BPM"
                  />
                  <b>{bpm}</b>
                </label>
              </div>
            </div>

            <div className="panel">
              <div className="panel__head">
                <span className="panel__head-grid-left">
                  <span className="label">
                    {active.label} grid
                    {sounds.length > 0 ? ` (${sounds.length})` : ""}
                  </span>
                </span>
                <button
                  type="button"
                  className="btn btn--sm btn--clear"
                  onClick={handleClear}
                  disabled={!hasHits}
                  aria-label="Clear grid"
                >
                  <ClearIcon className="clear-btn__icon" />
                  Clear
                </button>
              </div>
              {sounds.length === 0 ? (
                <p className="revlab-empty">
                  Empty grid — tap a sound in the kit below to add a row.
                </p>
              ) : (
                <GridWrap ref={gridRef}>
                  <Grid
                    sounds={sounds}
                    pattern={pattern}
                    steps={steps}
                    playhead={playing ? playhead : -1}
                    phoneLayout={buildLayout}
                    selectable
                    onStampCells={actions.stampCells}
                    onClearCells={handleClearCells}
                    onUndo={handleUndo}
                    onToggle={handleToggle}
                    onSoundPreview={actions.auditionSound}
                  />
                </GridWrap>
              )}
            </div>

            <div className="panel">
              <div className="panel__head">
                <span className="label">Kit ({catalog.length})</span>
                <span className="label">Tap to add / remove from grid</span>
              </div>
              <Palette
                sounds={catalog}
                selected={selected}
                onSelect={actions.toggleKitSound}
                onGridSounds={new Set(sounds)}
              />
            </div>
          </>
        ) : (
          <StingPanel
            kind={slot as StingKind}
            selectedId={stingId[slot as StingKind]}
            options={stingLibrary[slot as StingKind]}
            onPreview={actions.previewSting}
            onSelect={(id) => actions.selectSting(slot as StingKind, id)}
            onReset={() => actions.resetSting(slot as StingKind)}
          />
        )}
      </main>
      {bursts.map((b) => (
        <ClearBurst
          key={b.id}
          particles={b.particles}
          onDone={() => dismissBurst(b.id)}
        />
      ))}
    </>
  );
}

interface StingOption {
  id: string;
  label: string;
  src: string;
  credit: string;
}

function StingPanel({
  kind,
  selectedId,
  options,
  onPreview,
  onSelect,
  onReset,
}: {
  kind: StingKind;
  selectedId: string;
  options: StingOption[];
  onPreview: (src: string) => void;
  onSelect: (id: string) => void;
  onReset: () => void;
}) {
  return (
    <div className="panel">
      <div className="panel__head">
        <span className="label">
          {kind === "win" ? "Win" : "Loss"} sting — external sound file
        </span>
        <button type="button" className="btn btn--sm btn--ghost" onClick={onReset}>
          Reset to default
        </button>
      </div>
      <ul className="revlab-stings">
        {options.map((o) => {
          const isActive = o.id === selectedId;
          return (
            <li
              key={o.id}
              className={`revlab-sting${isActive ? " revlab-sting--active" : ""}`}
            >
              <button
                type="button"
                className="btn btn--sm btn--ghost"
                onClick={() => onPreview(o.src)}
                aria-label={`Preview ${o.label}`}
              >
                ▶ Preview
              </button>
              <span className="revlab-sting__meta">
                <b>{o.label}</b>
                <span className="label">{o.credit}</span>
              </span>
              <button
                type="button"
                className={`btn btn--sm ${isActive ? "btn--primary" : "btn--ghost"}`}
                onClick={() => onSelect(o.id)}
                disabled={isActive}
              >
                {isActive ? "In use ✓" : "Use this"}
              </button>
            </li>
          );
        })}
      </ul>
    </div>
  );
}
