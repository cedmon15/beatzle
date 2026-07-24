import { useEffect } from "react";
import { useParty } from "../hooks/useParty";
import { formatHash } from "../hooks/useRoute";
import { useMobileLayout } from "../hooks/useMobileLayout";
import { usePhoneGridLayout } from "../hooks/usePhoneGridLayout";
import { barSlotsFor } from "../game/grid";
import { Header } from "./Header";
import { GridLayoutToggle } from "./GridLayoutToggle";
import { PartyHome } from "./PartyHome";
import { PartyLobby } from "./PartyLobby";
import { PartyDraft } from "./PartyDraft";
import { PartyBuild } from "./PartyBuild";
import { PartyVoting } from "./PartyVoting";
import { PartyResult } from "./PartyResult";

// Top-level Beat Party screen (mode === "party"): one hook drives the whole
// match; this component switches on the current screen. App keys it by room id,
// so entering/leaving a party remounts with clean state. Mirrors Versus.tsx.

interface PartyProps {
  roomId?: string;
  onHome: () => void;
}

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

export function Party({ roomId, onHome }: PartyProps) {
  const party = useParty(roomId);
  const { screen, room, error, homeError, unreachable, you, actions } = party;
  const isMobile = useMobileLayout();
  const { mode: gridLayout, toggle: toggleGridLayout } = usePhoneGridLayout();

  const wideGrid = room != null && barSlotsFor(room.steps) > 16;
  const gridNeedsToggle =
    room != null && (wideGrid || (isMobile && barSlotsFor(room.steps) >= 16));
  // Voting locks the step row (no horizontal pan), so the toggle is build-only.
  const showGridToggle = screen === "build" && gridNeedsToggle;
  const buildLayout = showGridToggle ? gridLayout : undefined;

  useEffect(() => {
    actions.setBuildPhoneLayout(buildLayout);
  }, [actions, buildLayout]);

  const newParty = () => {
    window.location.hash = formatHash({ mode: "party" });
  };

  const submittedCount = room?.players.filter((p) => p.submitted).length ?? 0;
  const total = room?.players.length ?? 0;

  return (
    <>
      <Header mode="party" onHome={onHome} />
      {/* Build gets the wide stage, same as a 1v1 build — it's the same single
          full-width 32-step grid, and the heats that follow already use it. */}
      <main className={`stage${screen === "build" ? " stage--party-build" : ""}`}>
        {unreachable && (
          <div className="versus-offline" role="alert">
            Reconnecting to the party server…
          </div>
        )}

        {homeError && screen === "home" && (
          <div className="versus-offline" role="alert">
            {homeError}
          </div>
        )}

        {screen === "home" && (
          <PartyHome busy={party.busy} onCreate={(opts) => void actions.create(opts)} />
        )}

        {screen === "connecting" && (
          <StatusCard title="Joining the party…" blurb="Fetching the room state.">
            <span className="versus-spinner" aria-hidden="true" />
          </StatusCard>
        )}

        {screen === "error" && (
          <StatusCard title="Party unavailable" blurb={error ?? "Something went wrong."}>
            <button type="button" className="btn btn--primary" onClick={newParty}>
              Start a new party
            </button>
          </StatusCard>
        )}

        {screen === "lobby" && room && (
          <PartyLobby
            room={room}
            you={you}
            roomFull={party.roomFull}
            busy={party.busy}
            joinLink={party.joinLink}
            onJoin={(name) => void actions.join(name)}
            onStart={actions.start}
            onLeave={() => {
              void actions.leave().then(onHome);
            }}
          />
        )}

        {screen === "draft" && room && (
          <PartyDraft
            room={room}
            you={you}
            countdown={party.countdown}
            busy={party.busy}
            onPick={actions.pick}
            onAudition={actions.auditionSound}
          />
        )}

        {screen === "build" && room && (
          <PartyBuild
            room={room}
            isHost={you === 0}
            kit={party.kit}
            pattern={party.pattern}
            selected={party.selected}
            playhead={party.playhead}
            playing={party.playing}
            countdown={party.countdown}
            busy={party.busy}
            bpm={party.bpm}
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
            onForceVote={actions.forceVote}
          />
        )}

        {screen === "waiting" && room && (
          <StatusCard
            title={you === null ? "Party in progress" : "Beat locked in ✓"}
            blurb={
              you === null
                ? "Players are building right now. Voting will appear here."
                : `Waiting for the rest of the party… ${submittedCount}/${total} beats in.`
            }
          >
            <span className="versus-spinner" aria-hidden="true" />
          </StatusCard>
        )}

        {screen === "voting" && room && (
          <PartyVoting
            room={room}
            you={you}
            countdown={party.countdown}
            playhead={party.playhead}
            playing={party.playing}
            onAudition={actions.auditionSound}
            revealedBeat={party.revealedBeat}
            onPlayBeat={(seat) => void actions.playBeat(seat)}
            onStop={actions.stopPlayback}
            onVote={actions.vote}
            onUnvote={actions.unvote}
          />
        )}

        {screen === "result" && room && (
          <PartyResult
            room={room}
            you={you}
            playing={party.playing}
            playhead={party.playhead}
            revealedBeat={party.revealedBeat}
            onPlayBeat={(seat) => void actions.playBeat(seat)}
            onStop={actions.stopPlayback}
            onHome={onHome}
            onNewParty={newParty}
          />
        )}

        {screen === "abandoned" && (
          <StatusCard
            title="Party abandoned"
            blurb="Nobody finished this party. The room will fade away on its own."
          >
            <button type="button" className="btn btn--primary" onClick={newParty}>
              Start a new party
            </button>
          </StatusCard>
        )}
      </main>
    </>
  );
}
