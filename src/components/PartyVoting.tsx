import type { SoundId } from "../types";
import { SOUNDS } from "../game/sounds";
import type {
  RedactedPartyDuel,
  RedactedPartyRoom,
} from "../game/partyTypes";
import type { PartyPlaying } from "../hooks/useParty";
import { Shape } from "./Shape";
import { formatCountdown, seatColorFor } from "./partyShared";

// The voting tournament: the current round's duels shown side by side. You vote
// on every duel you're NOT in (one vote per duel); duels resolve once everyone
// eligible has voted or the round timer runs out. Group stage first, then a
// single-elimination knockout to the champion (revealed on PartyResult).

interface PartyVotingProps {
  room: RedactedPartyRoom;
  you: number | null;
  countdown: number | null;
  playing: PartyPlaying;
  busy: boolean;
  onPlayBeat: (seat: number) => void;
  onStop: () => void;
  onVote: (duel: number, choice: "a" | "b") => void;
}

const STAGE_LABEL: Record<RedactedPartyDuel["stage"], string> = {
  group: "Group stage",
  semi: "Semifinal",
  final: "Final",
};

function KitStrip({ kit }: { kit: SoundId[] }) {
  return (
    <span className="party-kitstrip" aria-hidden="true">
      {kit.slice(0, 8).map((id) => (
        <Shape key={id} kind={SOUNDS[id].shape} color={`var(${SOUNDS[id].colorVar})`} />
      ))}
    </span>
  );
}

export function PartyVoting({
  room,
  you,
  countdown,
  playing,
  busy,
  onPlayBeat,
  onStop,
  onVote,
}: PartyVotingProps) {
  const t = room.tournament;
  if (!t) return null;

  const n = room.players.length;
  const round = t.rounds[t.roundIndex] ?? [];
  const roundStage = round.length ? t.duels[round[0]].stage : "group";
  const kitFor = (seat: number): SoundId[] =>
    (room.kitMode === "shared" ? room.kit : room.players[seat]?.kit) ?? [];

  const eligible = round.filter((di) => {
    const d = t.duels[di];
    return you === null || (you !== d.a && you !== d.b);
  });
  const votedCount = eligible.filter((di) => t.duels[di].myVote !== undefined).length;
  const allVoted = eligible.length > 0 && votedCount === eligible.length;

  const sideTile = (seat: number, duelIndex: number, choice: "a" | "b", duel: RedactedPartyDuel) => {
    const p = room.players[seat];
    const isMine = you === seat;
    const isPlaying = playing === seat;
    const myVote = duel.myVote;
    const votedThis = myVote === choice;
    const canVote =
      you !== null && you !== duel.a && you !== duel.b && myVote === undefined;
    const votes = choice === "a" ? duel.tallies.a : duel.tallies.b;
    return (
      <div
        className={`party-duel__side${votedThis ? " party-duel__side--picked" : ""}${
          isMine ? " party-duel__side--mine" : ""
        }`}
        style={{ ["--seat-color" as string]: seatColorFor(seat, n) }}
      >
        <div className="party-duel__name">
          <span className="party-picks__swatch" aria-hidden="true" />
          {p?.name ?? "Beat"}
          {isMine ? " (you)" : ""}
        </div>
        <KitStrip kit={kitFor(seat)} />
        <button
          type="button"
          className={`btn btn--sm${isPlaying ? " btn--primary" : " btn--ghost"} party-duel__play`}
          onClick={() => (isPlaying ? onStop() : onPlayBeat(seat))}
        >
          {isPlaying ? "■ Stop" : `▶ ${p?.name ?? "Beat"}`}
        </button>
        <button
          type="button"
          className={`btn party-duel__vote${votedThis ? " btn--primary" : ""}`}
          disabled={!canVote || busy}
          onClick={() => onVote(duelIndex, choice)}
        >
          {votedThis ? "Voted ✓" : "Vote 🗳"}
        </button>
        <span className="party-duel__tally">{votes}</span>
      </div>
    );
  };

  return (
    <>
      <div className="build-prompt">
        <b>The crowd decides.</b>
        <span>
          {STAGE_LABEL[roundStage]} — vote on every duel your beat isn&apos;t in.
        </span>
      </div>

      <div className="panel">
        <div className="versus-status">
          {countdown !== null && (
            <span
              className={`versus-countdown${countdown <= 8 ? " versus-countdown--urgent" : ""}`}
              role="timer"
              aria-label={`${countdown} seconds left in this round`}
            >
              ⏱ {formatCountdown(countdown)}
            </span>
          )}
          <span className="versus-rival" role="status">
            {allVoted
              ? "Waiting for the round to finish…"
              : `${votedCount}/${eligible.length} of your votes cast`}
          </span>
        </div>
      </div>

      <div className={`party-duels${allVoted ? " party-duels--waiting" : ""}`}>
        {round.map((di) => {
          const duel = t.duels[di];
          const amIn = you === duel.a || you === duel.b;
          return (
            <div
              className={`panel party-duel${amIn ? " party-duel--mine" : ""}`}
              key={di}
            >
              {amIn && (
                <div className="party-duel__badge">Your duel — others vote</div>
              )}
              <div className="party-duel__grid">
                {sideTile(duel.a, di, "a", duel)}
                <div className="party-vs" aria-hidden="true">
                  VS
                </div>
                {sideTile(duel.b, di, "b", duel)}
              </div>
            </div>
          );
        })}
      </div>
    </>
  );
}
