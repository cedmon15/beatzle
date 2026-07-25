import { useEffect } from "react";
import { useVersus } from "../hooks/useVersus";
import { formatHash } from "../hooks/useRoute";
import { useMobileLayout } from "../hooks/useMobileLayout";
import { usePhoneGridLayout } from "../hooks/usePhoneGridLayout";
import { barSlotsFor } from "../game/grid";
import { Header } from "./Header";
import { GridLayoutToggle } from "./GridLayoutToggle";
import { DraftScreen } from "./DraftScreen";
import { VersusBuild } from "./VersusBuild";
import { VersusHome } from "./VersusHome";
import { VersusLobby } from "./VersusLobby";
import { VersusResult } from "./VersusResult";
import { VersusVoting } from "./VersusVoting";

// Top-level versus screen (mode === "versus"): one hook drives the whole
// match; this component just switches on the current screen. App keys this
// component by room id, so entering/leaving a room remounts with clean state.

interface VersusProps {
  roomId?: string;
  onHome: () => void;
}

/** Simple centered status card used by the transitional/terminal states. */
function StatusCard({
  title,
  blurb,
  children,
}: {
  title: string;
  blurb: string;
  children?: React.ReactNode;
}) {
  return (
    <div className="panel versus-status-card">
      <div className="versus-status-card__title">{title}</div>
      <p className="versus-form__hint">{blurb}</p>
      {children}
    </div>
  );
}

export function Versus({ roomId, onHome }: VersusProps) {
  const versus = useVersus(roomId);
  const { screen, room, error, homeError, unreachable, you, opponent, actions } =
    versus;
  const isMobile = useMobileLayout();
  // 1v1 keeps its own layout pref (default scroll) so a stacked phone choice
  // from daily/practice doesn't force the 32-step battle into 16+16 bars.
  const { mode: gridLayout, toggle: toggleGridLayout } = usePhoneGridLayout({
    storageKey: "groovle-versus-grid-layout",
    defaultMode: "scroll",
  });
  // A "wide" grid (the 32-step versus grid) overflows even on desktop, so the
  // scroll/stacked toggle is offered on every viewport; a plain 16-step grid
  // only needs it on phones.
  const wideGrid = room != null && barSlotsFor(room.steps) > 16;
  // Any grid that overflows its lane needs the scroll/stacked toggle: the 32-step
  // versus grid on every viewport, or a plain 16-step grid on phones.
  const gridNeedsToggle =
    room != null && (wideGrid || (isMobile && barSlotsFor(room.steps) >= 16));
  // Review/result has no toggle — it mirrors the layout frozen at submit.
  const showGridToggle = screen === "build" && gridNeedsToggle;
  // Always pass an explicit mode on build so Grid never falls through to its
  // auto-stack path (undefined phoneLayout ⇒ wrap on overflow).
  const buildLayout = showGridToggle ? gridLayout : undefined;

  useEffect(() => {
    actions.setBuildPhoneLayout(buildLayout);
  }, [actions, buildLayout]);

  const newMatch = () => {
    window.location.hash = formatHash({ mode: "versus" });
  };

  return (
    <>
      <Header mode="versus" onHome={onHome} />
      {/* The 32-step build grid wants width — let the stage breathe wider here so
          more of the 2-bar row is visible before you scroll (result screen has its
          own wide stage via :has(.versus-result)). */}
      <main className={`stage${screen === "build" ? " stage--versus-build" : ""}`}>
        {unreachable && (
          <div className="versus-offline" role="alert">
            Reconnecting to the battle server…
          </div>
        )}

        {homeError && (screen === "home" || screen === "queue") && (
          <div className="versus-offline" role="alert">
            {homeError}
          </div>
        )}

        {screen === "home" && (
          <VersusHome
            busy={versus.busy}
            onCreate={(opts) => void actions.create(opts)}
            onQuickMatch={(name, mode) => void actions.joinQueue(name, mode)}
          />
        )}

        {screen === "queue" && (
          <StatusCard
            title="Finding a rival…"
            blurb="You're in line. The match starts as soon as someone else queues up — keep this tab open."
          >
            <span className="versus-spinner" aria-hidden="true" />
            <button
              type="button"
              className="btn btn--ghost"
              onClick={() => void actions.cancelQueue()}
            >
              Cancel
            </button>
          </StatusCard>
        )}

        {screen === "connecting" && (
          <StatusCard title="Joining the room…" blurb="Fetching the match state.">
            <span className="versus-spinner" aria-hidden="true" />
          </StatusCard>
        )}

        {screen === "error" && (
          <StatusCard
            title="Room unavailable"
            blurb={error ?? "Something went wrong."}
          >
            <button type="button" className="btn btn--primary" onClick={newMatch}>
              Start a new battle
            </button>
          </StatusCard>
        )}

        {screen === "lobby" && room && (
          <VersusLobby
            room={room}
            you={you}
            roomFull={versus.roomFull}
            busy={versus.busy}
            joinLink={versus.joinLink}
            onJoin={(name) => void actions.join(name)}
            onReady={actions.ready}
            onLeave={() => {
              void actions.leave().then(onHome);
            }}
          />
        )}

        {screen === "draft" && room && (
          <DraftScreen
            room={room}
            you={you}
            countdown={versus.countdown}
            busy={versus.busy}
            onPick={actions.pick}
            onAudition={actions.auditionSound}
          />
        )}

        {screen === "build" && room && (
          <VersusBuild
            room={room}
            opponent={opponent}
            kit={versus.kit}
            pattern={versus.pattern}
            selected={versus.selected}
            playhead={versus.playhead}
            playing={versus.playing}
            countdown={versus.countdown}
            busy={versus.busy}
            bpm={versus.bpm}
            phoneLayout={buildLayout}
            layoutToggle={
              showGridToggle ? (
                <GridLayoutToggle
                  mode={gridLayout}
                  onToggle={toggleGridLayout}
                  className="build-prompt__layout-toggle"
                />
              ) : undefined
            }
            onToggle={actions.toggleCell}
            onStampCells={actions.stampCells}
            onClearCells={actions.clearCells}
            onUndo={actions.undo}
            onSelect={actions.selectSound}
            onAudition={actions.auditionSound}
            onBpmChange={actions.setBpm}
            onPlayMine={() => void actions.playMine()}
            onStop={actions.stopPlayback}
            onClear={actions.clearGrid}
            onSubmit={() => void actions.submit(buildLayout)}
          />
        )}

        {screen === "waiting" && room && (
          <StatusCard
            title={you === null ? "Match in progress" : "Beat locked in ✓"}
            blurb={
              you === null
                ? "Two players are building right now. Results will appear here."
                : opponent
                  ? `Waiting for ${opponent.name} to finish…`
                  : "Waiting for the result…"
            }
          >
            <span className="versus-spinner" aria-hidden="true" />
          </StatusCard>
        )}

        {screen === "voting" && room && (
          <VersusVoting
            room={room}
            you={you}
            voteLink={versus.voteLink}
            countdown={versus.countdown}
            playing={versus.playing}
            playhead={versus.playhead}
            revealedBeat={versus.revealedBeat}
            onAudition={actions.auditionSound}
            onPlayBeat={(idx) => void actions.playBeat(idx)}
            onStop={actions.stopPlayback}
            onCloseVoting={actions.closeVoting}
          />
        )}

        {/* Feature: shared Beat Battle climax — friend/queue × standard/draft ×
            algo/vote all mount the same VersusResult (ScoreDrumroll → grade → crown). */}
        {screen === "result" && room && (
          <VersusResult
            room={room}
            you={you}
            playing={versus.playing}
            playhead={versus.playhead}
            revealedBeat={versus.revealedBeat}
            onPlayBeat={(idx) => void actions.playBeat(idx)}
            onStop={actions.stopPlayback}
            onHome={onHome}
            onNewMatch={newMatch}
          />
        )}

        {screen === "abandoned" && (
          <StatusCard
            title="Battle abandoned"
            blurb="Nobody finished this match. The room will fade away on its own."
          >
            <button type="button" className="btn btn--primary" onClick={newMatch}>
              Start a new battle
            </button>
          </StatusCard>
        )}
      </main>
    </>
  );
}
