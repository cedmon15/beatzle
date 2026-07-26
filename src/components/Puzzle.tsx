import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import type { CellResult, SoundId } from "../types";
import type { Puzzle as PuzzleDescriptor } from "../hooks/useGame";
import type { CellRef } from "../game/patternEdit";
import { useGame, DAILY_MAX_TRIES } from "../hooks/useGame";
import { useClearAnimation } from "../hooks/useClearAnimation";
import { useMobileLayout } from "../hooks/useMobileLayout";
import { usePhoneGridLayout, type PhoneGridLayout } from "../hooks/usePhoneGridLayout";
import { encodeRemix } from "../game/share";
import { challengeStarted } from "../game/dailyProgress";
import { barSlotsFor } from "../game/grid";
import { SOUNDS } from "../game/sounds";
import { ClearBurst } from "./ClearBurst";
import { Header } from "./Header";
import { LevelIntro } from "./LevelIntro";
import { Grid, gridResolutionLabel } from "./Grid";
import { GridWrap } from "./GridWrap";
import { GridLayoutToggle } from "./GridLayoutToggle";
import { Palette } from "./Palette";
import { TransportControls } from "./TransportControls";
import { LoopIcon } from "./LoopIcon";
import { ClearIcon } from "./ClearIcon";
import { HowToPlayTour } from "./HowToPlayTour";
import { ResultModal } from "./ResultModal";

// One puzzle screen for both the Daily and Practice modes. Owns game state via
// useGame (the descriptor decides which) and renders intro/building/result. App
// mounts this when routing to "daily" or "practice"; onHome returns to the menu.

interface PuzzleProps {
  puzzle: PuzzleDescriptor;
  onHome: () => void;
  /** Daily post-exhaustion: navigate to sandbox with an encoded remix payload. */
  onRemix?: (code: string) => void;
  /** Daily/personal: move between the two challenge puzzles (header switch + CTA). */
  onSwitchChallenge?: (to: "daily" | "personal") => void;
  /** Personal only: the result screen hands off to Beat Battle. */
  onGoVersus?: () => void;
  /** Launch the guided "How to play" tutorial (navigates to practice). */
  onStartTutorial?: (level?: number) => void;
  /** Bumps each time the tutorial is requested — practice mount starts the guided tour. */
  tutorialNonce?: number;
  /** Practice level to arm when tutorialNonce bumps (Home/Daily default to 1). */
  tutorialLevel?: number;
  /** Practice: after the last level, the result screen offers this jump to Daily. */
  onGoDaily?: () => void;
}

/** Transport stop label when one or more layers are isolated during target playback. */
function formatIsolatedLabel(sounds: ReadonlySet<SoundId>): string | undefined {
  if (sounds.size === 0) return undefined;
  const labels = [...sounds].map((id) => SOUNDS[id].label);
  if (labels.length === 1) return labels[0];
  if (labels.length === 2) return `${labels[0]} + ${labels[1]}`;
  return labels.join(", ");
}

export function Puzzle({
  puzzle,
  onHome,
  onRemix,
  onSwitchChallenge,
  onGoVersus,
  onStartTutorial,
  tutorialNonce,
  tutorialLevel = 1,
  onGoDaily,
}: PuzzleProps) {
  const [showHowToPlay, setShowHowToPlay] = useState(false);
  const [tourStartAtFocus, setTourStartAtFocus] = useState(false);
  const [tourBlocksGridPlacement, setTourBlocksGridPlacement] = useState(false);
  const [tourDimGridCells, setTourDimGridCells] = useState(false);
  const [tourGhostGridCells, setTourGhostGridCells] = useState(false);
  const [soundPreviewNonce, setSoundPreviewNonce] = useState(0);
  const [layoutToggleNonce, setLayoutToggleNonce] = useState(0);
  const [gridScrollHintNonce, setGridScrollHintNonce] = useState(0);
  // Stable ref — HowToPlayTour schedules the tap-to-place bounce once per step;
  // an inline handler re-runs that effect every playhead tick and loops the hint.
  const requestGridScrollHint = useCallback(
    () => setGridScrollHintNonce((n) => n + 1),
    []
  );
  const [tourPhoneLayoutOverride, setTourPhoneLayoutOverride] =
    useState<PhoneGridLayout | null>(null);
  // Feature: mobile results should reflect the exact layout used when submitted.
  const [submittedPhoneLayout, setSubmittedPhoneLayout] =
    useState<PhoneGridLayout | undefined>(undefined);
  // Guided practice tutorial (How to play): the level whose scripted overlay is
  // armed. Advances 1 → 2 → 3 → 4 → null so each level's tour shows exactly once —
  // a Retry back into the same level must NOT replay the walkthrough.
  const [guidedLevel, setGuidedLevel] = useState<number | null>(null);
  const lastNonceRef = useRef<number>();
  const {
    config,
    seed,
    phase,
    isDaily,
    isPersonal,
    isChallenge,
    finalResultShown,
    completedLevels,
    player,
    target,
    melody,
    selected,
    playhead,
    source,
    loopPlayback,
    loopEnabled,
    score,
    resultPlayer,
    triesRemaining,
    attemptFeedback,
    peekedSounds,
    maxPeeks,
    peeksRemaining,
    isolatedSounds,
    canPeek,
    canArmMore,
    actions,
  } = useGame(puzzle);
  const isMobile = useMobileLayout();
  const { mode: phoneGridLayout, setMode: setPhoneGridLayout } = usePhoneGridLayout();
  // Layout toggle is taught on L4: hidden on L1–L3 (those levels always use the
  // scrollable one-row bar on phone), shown from L4 and on the challenge puzzles.
  const showPhoneGridToggle =
    isMobile &&
    barSlotsFor(config.steps) >= 16 &&
    (isChallenge || config.level >= 4);
  // How-to L1–L2: no Your kit panel — placement is per grid row; isolation (and the
  // palette that teaches it) arrives on L3 with canPeek.
  const showKitPalette = isChallenge || config.level >= 3;
  // Phone: How to play lives in the build row (above transport), same as Daily.
  const helpInBuildRow = isChallenge || isMobile;
  // The Personal Challenge unlocks the moment the daily's final result fires, so
  // finalResultShown is a live signal here — no storage polling needed. On the
  // personal screen it's unlocked by definition (App gates the route).
  const personalUnlocked = isPersonal || finalResultShown;
  // Pulse the switch until they've opened the Personal Challenge once today.
  // Switching remounts this screen, so a mount-time read is always current.
  const [personalVisited] = useState(() => challengeStarted("personal"));

  // Loop anchor: orange column on step 0 only while hearing the reference beat.
  const gridPlayhead =
    source === "player"
      ? playhead
      : source === "target" && playhead === 0
        ? 0
        : -1;
  // ...and because that anchor blinks 0 → -1 → 0 rather than sweeping, the phone
  // scroll-follow driver must stay out of it: it re-anchors scrollLeft whenever it
  // (re-)engages, so every loop repeat yanked a player who had panned to steps
  // 9–16 back to the start of the bar. Only follow the player's own playback.
  const followPlayhead = source === "player";
  const paletteHint = (() => {
    if (!canPeek) return "Tap a shape to hear it";
    if (canArmMore) {
      return `Tap a shape to focus that layer · ${peeksRemaining} peek${
        peeksRemaining === 1 ? "" : "s"
      } left`;
    }
    return "Tap an unlocked shape to focus it";
  })();

  const hasHits = config.sounds.some((id) => player[id]?.some(Boolean));
  // Total shapes placed — the tour gates "Play yours" until a few are down.
  const placedCount = config.sounds.reduce(
    (n, id) => n + (player[id]?.filter(Boolean).length ?? 0),
    0
  );
  const {
    gridRef,
    handleClear,
    spawnCellFall,
    spawnCellsFall,
    collectLaunch,
    spawnLaunch,
    bursts,
    dismissBurst,
  } = useClearAnimation(actions.clear);

  // Toggling an occupied cell off makes its shape detach, fall, and bounce —
  // the rect is snapshotted before toggleCell's state update removes it.
  const handleToggle = useCallback(
    (sound: SoundId, step: number) => {
      if (player[sound]?.[step]) spawnCellFall(sound, step);
      actions.toggleCell(sound, step);
    },
    [player, spawnCellFall, actions.toggleCell]
  );
  // Ctrl+Z: shapes the undo takes away tumble off the grid, shapes it brings
  // back stamp in on their own — the same two moves as clicking a cell.
  const handleUndo = useCallback(
    () => actions.undo(spawnCellsFall),
    [actions.undo, spawnCellsFall]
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

  // Launch the guided tutorial when How to play is pressed (App bumps the nonce).
  useEffect(() => {
    if (tutorialNonce === undefined || tutorialNonce === lastNonceRef.current) return;
    lastNonceRef.current = tutorialNonce;
    if (tutorialNonce === 0) return; // initial render, nothing requested yet
    actions.startTutorial(tutorialLevel);
    // Home/Daily "How to play" arms L1–L4 guided scripts; L5+ falls through to the
    // generic overlay via launchHowToPlay, so the nonce path stays L1–L4 only.
    setGuidedLevel(tutorialLevel);
  }, [tutorialNonce, tutorialLevel, actions]);

  // Guided chain 1→2→3→4→null: arm the next level while the result modal is up so
  // the tour opens when the player taps "Next ▸". A Retry keeps config.level !==
  // guidedLevel, so it won't replay. No guidedTourDone flag — submit flips phase
  // to result, which closes guidedTourOpen on its own.
  useEffect(() => {
    if (phase === "result" && guidedLevel !== null && config.level === guidedLevel) {
      setGuidedLevel(guidedLevel < 4 ? guidedLevel + 1 : null);
    }
  }, [phase, guidedLevel, config.level]);

  // Step where two target sounds stack — spotlit on the level-3 isolation lesson.
  const overlapStep = useMemo(() => {
    for (let s = 0; s < config.steps; s++) {
      let n = 0;
      for (const id of config.sounds) if (target[id]?.[s]) n++;
      if (n >= 2) return s;
    }
    return -1;
  }, [target, config.sounds, config.steps]);

  // Live diff vs the target — drives the level-1 "Match it" submit gate so the
  // tour can coach the player to a perfect grid before letting them submit.
  const { missingCount, extraCount } = useMemo(() => {
    let missing = 0;
    let extra = 0;
    for (const id of config.sounds) {
      const t = target[id] ?? [];
      const p = player[id] ?? [];
      for (let s = 0; s < config.steps; s++) {
        if (t[s] && !p[s]) missing++;
        else if (!t[s] && p[s]) extra++;
      }
    }
    return { missingCount: missing, extraCount: extra };
  }, [target, player, config.sounds, config.steps]);

  // Guided overlay: open only while building the armed guided level (L1–L4).
  const guidedTourOpen =
    guidedLevel !== null &&
    phase === "building" &&
    config.level === guidedLevel;
  const tourOpen = showHowToPlay || guidedTourOpen;
  // Practice L1–L3: always the horizontal scroll bar (never auto-wrap 8+8). Phone
  // always; how-to also forces it on wider viewports so landscape/tablet match.
  // Feature: early how-to teaches one timeline before L4 introduces the layout
  // toggle. Daily/personal use `level: 0` as a sentinel — require >= 1 so that
  // sentinel doesn't pin their toggle to scroll (challenge puzzles show it).
  const forceEarlyScroll =
    config.level >= 1 &&
    config.level <= 3 &&
    barSlotsFor(config.steps) >= 16 &&
    (isMobile || guidedTourOpen || tourOpen);
  const effectivePhoneLayout =
    tourPhoneLayoutOverride ??
    (forceEarlyScroll
      ? "scroll"
      : showPhoneGridToggle
        ? phoneGridLayout
        : undefined);
  // Single submit path during guided levels: the tour's Match-it Next calls handleCheck.
  const blockCheck = showHowToPlay || guidedTourOpen;

  const launchHowToPlay = useCallback(() => {
    if (isChallenge) {
      onStartTutorial?.();
      return;
    }
    // Practice L1–L4: arm the guided script for this level. L5+ uses the generic overlay.
    if (config.level >= 1 && config.level <= 4) {
      actions.startTutorial(config.level);
      setGuidedLevel(config.level);
    } else {
      setTourStartAtFocus(false);
      setShowHowToPlay(true);
    }
  }, [isChallenge, onStartTutorial, config.level, actions]);

  // From the daily feedback tooltip: jump straight to the "Focus a layer" step.
  const openHowToPlayAtFocus = useCallback(() => {
    actions.dismissAttemptFeedback();
    setTourStartAtFocus(true);
    setShowHowToPlay(true);
  }, [actions]);

  const handleSoundPreview = useCallback(
    (sound: SoundId) => {
      actions.auditionSound(sound);
      if (tourOpen) setSoundPreviewNonce((n) => n + 1);
    },
    [actions.auditionSound, tourOpen]
  );

  const handlePhoneGridLayoutToggle = useCallback(() => {
    const current = tourPhoneLayoutOverride ?? phoneGridLayout;
    const next = current === "scroll" ? "stacked" : "scroll";
    setPhoneGridLayout(next);
    if (tourOpen) {
      // Tour override wins over localStorage — sync it so the toggle actually switches modes.
      setTourPhoneLayoutOverride(next);
      setLayoutToggleNonce((n) => n + 1);
    }
  }, [tourPhoneLayoutOverride, phoneGridLayout, setPhoneGridLayout, tourOpen]);

  const handleTourClose = useCallback(() => {
    setShowHowToPlay(false);
    setTourStartAtFocus(false);
    setTourPhoneLayoutOverride(null);
    setGuidedLevel(null);
  }, []);

  // Non-submit guided endings (Got it) — L4 ends on the intro / wrap lesson;
  // L1–L3 still end on Match-it submit.
  const handleGuidedComplete = useCallback(() => {
    setGuidedLevel(null);
    setTourPhoneLayoutOverride(null);
  }, []);

  const handleCheck = useCallback(() => {
    setShowHowToPlay(false);
    // Submit celebration: snapshot the placed shapes BEFORE check() flips the
    // phase, then launch them skyward over the result reveal — scaled back for
    // middling scores, skipped entirely for a rough one (or a non-final daily
    // attempt, where the grid stays up for further editing).
    const submitPhoneLayout = effectivePhoneLayout;
    const particles = collectLaunch();
    const outcome = actions.check();
    // Persist submit-time layout only when this check actually opens results.
    setSubmittedPhoneLayout(outcome.opensResult ? submitPhoneLayout : undefined);
    if (outcome.opensResult && particles.length > 0) {
      const scaled =
        outcome.accuracy >= 75
          ? particles
          : outcome.accuracy >= 50
            ? particles.filter((_, i) => i % 2 === 0)
            : [];
      spawnLaunch(scaled);
    }
  }, [actions, collectLaunch, spawnLaunch, effectivePhoneLayout]);

  // Daily post-exhaustion Remix: encode the grid shown as "Your beat" into sandbox.
  const handleRemix = useCallback(() => {
    if (!onRemix || !resultPlayer) return;
    const code = encodeRemix({
      genre: config.genre,
      steps: config.steps,
      bpm: config.bpm,
      pattern: resultPlayer,
    });
    onRemix(code);
  }, [onRemix, resultPlayer, config.genre, config.steps, config.bpm]);

  // Where the result card points next: the daily hands off to the Personal
  // Challenge it just unlocked, the personal hands off to multiplayer. The daily
  // needs no unlock check — its result modal only ever opens once the puzzle is
  // finished, which is the unlock itself.
  const nextStep = useMemo(() => {
    if (isPersonal) {
      return onGoVersus
        ? { label: "Beat Battle ▸", onGo: onGoVersus }
        : undefined;
    }
    if (isDaily && onSwitchChallenge) {
      return {
        label: "Personal Challenge",
        onGo: () => onSwitchChallenge("personal"),
      };
    }
    return undefined;
  }, [isPersonal, isDaily, onGoVersus, onSwitchChallenge]);

  // Tour must not overlap the result screen (e.g. if Check was clicked mid-tour).
  useEffect(() => {
    if (phase === "result") setShowHowToPlay(false);
  }, [phase]);

  // Keep the feedback pill mounted through its pop-out animation: mirror the live
  // feedback into local state, then delay unmount when it clears.
  const [shownFeedback, setShownFeedback] = useState(attemptFeedback);
  const [tipState, setTipState] = useState<"in" | "out">("out");
  useEffect(() => {
    if (attemptFeedback) {
      setShownFeedback(attemptFeedback);
      setTipState("in");
      return;
    }
    setTipState("out");
    const t = window.setTimeout(() => setShownFeedback(null), 180);
    return () => window.clearTimeout(t);
  }, [attemptFeedback]);
  const [dailyRowResults, setDailyRowResults] = useState<CellResult[]>();
  useEffect(() => {
    if (!isChallenge) return;
    if (attemptFeedback) {
      setDailyRowResults(attemptFeedback.perCell);
    } else if (phase === "result" && score) {
      // Row colors describe the last submitted grid and intentionally survive
      // edits, Clear, and tip dismissal until Check supplies a replacement score.
      setDailyRowResults(score.perCell);
    }
  }, [isChallenge, attemptFeedback, phase, score]);

  return (
    <>
      <Header
        mode={isPersonal ? "personal" : isDaily ? "daily" : "practice"}
        onHome={onHome}
        onHowToPlay={
          isChallenge || helpInBuildRow ? undefined : launchHowToPlay
        }
        levelSelect={
          !isChallenge && phase !== "result"
            ? {
                currentLevel: config.level,
                completedLevels,
                onSelect: actions.selectLevel,
              }
            : null
        }
        challengeSwitch={
          isChallenge && personalUnlocked && onSwitchChallenge
            ? {
                current: isPersonal ? "personal" : "daily",
                onSwitch: () =>
                  onSwitchChallenge(isPersonal ? "daily" : "personal"),
                pulse: !isPersonal && !personalVisited,
              }
            : null
        }
      />

      {phase === "intro" ? (
        <main className="stage">
          <LevelIntro config={config} onStart={actions.begin} />
        </main>
      ) : (
        <main className="stage" data-tour="stage">
          <div className="build-prompt">
            {helpInBuildRow ? (
              <div className="build-prompt__actions">
                <button
                  type="button"
                  className="btn btn--primary build-prompt__help"
                  onClick={launchHowToPlay}
                  aria-label="How to play"
                >
                  How to play
                </button>
                {/* Personal Challenge feature: unique daily beat + no streak
                    credit, sharing the How to play row. */}
                {isPersonal && (
                  <p className="personal-challenge-note">
                    A new beat every day, unique to you. It doesn&apos;t count
                    toward your streak.
                  </p>
                )}
              </div>
            ) : (
              <>
                <b>{config.steps}-step grid.</b>
                <span>{config.hint}</span>
              </>
            )}
          </div>

          <div className="panel">
            <TransportControls
              source={source}
              bpm={config.bpm}
              canCheck={hasHits && !blockCheck}
              isolatedLabel={formatIsolatedLabel(isolatedSounds)}
              onPlayTarget={actions.playTarget}
              onPlayPlayer={actions.playPlayer}
              onStop={actions.stop}
              onCheck={handleCheck}
              dailyTries={
                isChallenge
                  ? { remaining: triesRemaining, max: DAILY_MAX_TRIES }
                  : undefined
              }
            />
          </div>

          {isChallenge && shownFeedback && (
            <div className={`attempt-tip attempt-tip--${tipState}`} role="status">
              <span className="attempt-tip__text">
                {shownFeedback.accuracy}% match
              </span>
              <span className="attempt-tip__tries">
                {triesRemaining} of {DAILY_MAX_TRIES} tries left
              </span>
              {/* Daily row-hint legend explains the label colors without exposing cells. */}
              <span className="attempt-tip__legend">
                <span className="attempt-tip__key attempt-tip__key--correct">
                  Green = row correct
                </span>
                <span className="attempt-tip__key attempt-tip__key--incorrect">
                  Red = row needs changes
                </span>
              </span>
              {canPeek && (
                <span className="attempt-tip__help">
                  Having Trouble?{" "}
                  <button
                    type="button"
                    className="attempt-tip__link"
                    onClick={openHowToPlayAtFocus}
                  >
                    Try isolating a layer →
                  </button>
                </span>
              )}
              <button
                type="button"
                className="attempt-tip__close"
                onClick={actions.dismissAttemptFeedback}
                aria-label="Dismiss"
              >
                ×
              </button>
            </div>
          )}

          <div className="panel" data-tour="grid">
            {/* Grid header: loop + note caption + clear; mobile stacks note under loop. */}
            <div className="panel__head panel__head--grid">
              <div className="panel__head-grid-left">
                <button
                  type="button"
                  className={`loop-btn${loopPlayback && loopEnabled ? " loop-btn--on" : ""}`}
                  data-tour="loop"
                  aria-pressed={loopEnabled && loopPlayback}
                  disabled={!loopEnabled}
                  aria-label={
                    !loopEnabled
                      ? "Loop unlocks on level 2"
                      : loopPlayback
                        ? "Loop on. Tap to play once."
                        : "Loop off. Tap to loop playback."
                  }
                  onClick={actions.toggleLoop}
                >
                  <LoopIcon className="loop-btn__icon" />
                  Loop
                </button>
                <span className="grid-note">{gridResolutionLabel(config.steps)}</span>
              </div>
              <div className="panel__head-right">
                {isChallenge && (
                  <span className="build-prompt__tries">
                    {triesRemaining} of {DAILY_MAX_TRIES} tries left
                  </span>
                )}
                {showPhoneGridToggle && (
                  <GridLayoutToggle
                    mode={effectivePhoneLayout ?? phoneGridLayout}
                    onToggle={handlePhoneGridLayoutToggle}
                  />
                )}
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
            </div>
            <GridWrap
              ref={gridRef}
              data-tour="grid-body"
              data-phone-layout={effectivePhoneLayout ?? "auto"}
              className={
                [
                  tourDimGridCells && "grid-wrap--placement-blocked",
                  tourGhostGridCells && "grid-wrap--ghost-cells",
                ]
                  .filter(Boolean)
                  .join(" ") || undefined
              }
            >
              <Grid
                sounds={config.sounds}
                pattern={player}
                steps={config.steps}
                playhead={gridPlayhead}
                followPlayhead={followPlayhead}
                phoneLayout={effectivePhoneLayout}
                scrollHintNonce={gridScrollHintNonce}
                placementBlocked={tourDimGridCells}
                // Let the load-time bounce run so L1–L3 scroll mode is obvious;
                // place-step showScrollHint still re-triggers via scrollHintNonce.
                deferAutoSwipeHint={false}
                onToggle={
                  phase === "result" || tourBlocksGridPlacement
                    ? undefined
                    : handleToggle
                }
                // Desktop marquee: select a block, drag it to move it, Ctrl+V to repeat it.
                // The how-to tour owns the grid while it runs, so it wins here.
                selectable={phase !== "result" && !tourBlocksGridPlacement}
                onStampCells={actions.stampCells}
                onClearCells={handleClearCells}
                onUndo={handleUndo}
                onSoundPreview={phase === "result" ? undefined : handleSoundPreview}
                readOnly={phase === "result" || tourBlocksGridPlacement}
                cellResults={phase === "result" && score ? score.perCell : undefined}
                rowResults={isChallenge ? dailyRowResults : undefined}
              />
            </GridWrap>
          </div>

          {showKitPalette && (
            <div className="panel" data-tour="palette">
              <div className="panel__head">
                <span className="label">Your kit</span>
                <span className="label palette-hint">
                  {paletteHint}
                  {canPeek && (
                    <span className="peek-pips" aria-hidden="true">
                      {Array.from({ length: maxPeeks }, (_, i) => (
                        <span
                          key={i}
                          className={
                            i < peeksRemaining
                              ? "peek-pip peek-pip--full"
                              : "peek-pip peek-pip--spent"
                          }
                        />
                      ))}
                    </span>
                  )}
                </span>
              </div>
              <Palette
                sounds={config.sounds}
                selected={selected}
                onSelect={actions.selectSound}
                peekedSounds={peekedSounds}
                isolatedSounds={isolatedSounds}
                canArmMore={canArmMore}
                onIsolate={canPeek ? actions.isolateLayer : undefined}
              />
            </div>
          )}
          {/* Tour scrim + callout must live inside main so spotlight z-index (11)
              stacks above the scrim (10) within the same context — .app > main
              z-index 1 would trap targets below a sibling scrim (beat-dot stacking). */}
          <HowToPlayTour
            open={tourOpen}
            onClose={handleTourClose}
            source={source}
            isolatedSounds={isolatedSounds}
            placedCount={placedCount}
            missingCount={missingCount}
            extraCount={extraCount}
            canPeek={canPeek}
            guided={guidedTourOpen}
            level={config.level}
            overlapStep={overlapStep}
            startAtFocusStep={tourStartAtFocus}
            onSubmitCheck={handleCheck}
            onGuidedComplete={handleGuidedComplete}
            onStopPlayback={actions.stop}
            playhead={playhead}
            loopPlayback={loopPlayback}
            soundPreviewNonce={soundPreviewNonce}
            layoutToggleNonce={layoutToggleNonce}
            onTourPhoneLayout={setTourPhoneLayoutOverride}
            onRequestScrollHint={requestGridScrollHint}
            onGridPlacementBlocked={setTourBlocksGridPlacement}
            onGridDimCells={setTourDimGridCells}
            onGridGhostCells={setTourGhostGridCells}
            gridPlacementBlocked={tourBlocksGridPlacement}
          />
        </main>
      )}

      {phase === "result" && score && (
        <ResultModal
          level={config.level}
          score={score}
          config={config}
          seed={seed}
          target={target}
          player={resultPlayer}
          melody={melody}
          challenge={isPersonal ? "personal" : isDaily ? "daily" : undefined}
          nextStep={nextStep}
          onRetry={isChallenge ? actions.continueChallenge : actions.retry}
          onNext={actions.nextLevel}
          onHome={onHome}
          onGoDaily={!isChallenge ? onGoDaily : undefined}
          onRemix={isChallenge && onRemix ? handleRemix : undefined}
          submittedPhoneLayout={submittedPhoneLayout}
        />
      )}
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
