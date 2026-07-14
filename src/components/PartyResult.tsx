import { useEffect, useState } from "react";
import type { Pattern, SoundId } from "../types";
import { SOUNDS } from "../game/sounds";
import type { RedactedPartyRoom } from "../game/partyTypes";
import type { PartyPlaying } from "../hooks/useParty";
import { useMobileLayout } from "../hooks/useMobileLayout";
import type { PhoneGridLayout } from "../hooks/usePhoneGridLayout";
import { Grid } from "./Grid";
import { ResultConfetti } from "./ResultConfetti";
import { Shape } from "./Shape";
import { seatColorFor } from "./partyShared";

// The climactic finish: a brief suspense beat, then the champion is crowned with
// confetti, a podium of the top finishers, and playback of every beat. Reduced
// motion skips straight to the crowned state.

interface PartyResultProps {
  room: RedactedPartyRoom;
  you: number | null;
  playing: PartyPlaying;
  playhead: number;
  revealedBeat: (seat: number) => { pattern: Pattern; kit: SoundId[] } | null;
  onPlayBeat: (seat: number) => void;
  onStop: () => void;
  onHome: () => void;
  onNewParty: () => void;
  submittedPhoneLayout?: PhoneGridLayout;
}

const SUSPENSE_MS = 1900;
const MEDALS = ["🥇", "🥈", "🥉"];

function prefersReducedMotion(): boolean {
  return (
    typeof window !== "undefined" &&
    window.matchMedia("(prefers-reduced-motion: reduce)").matches
  );
}

export function PartyResult({
  room,
  you,
  playing,
  playhead,
  revealedBeat,
  onPlayBeat,
  onStop,
  onHome,
  onNewParty,
  submittedPhoneLayout,
}: PartyResultProps) {
  const mobile = useMobileLayout();
  const resultPhoneLayout = mobile ? submittedPhoneLayout : undefined;

  const t = room.tournament;
  const n = room.players.length;
  const champion = t?.championSeat;
  const standings = t?.standings ?? (champion !== undefined ? [champion] : []);
  const youWon = you !== null && you === champion;

  const skip = prefersReducedMotion() || champion === undefined;
  const [crowned, setCrowned] = useState(skip);
  const [confettiDone, setConfettiDone] = useState(false);

  useEffect(() => {
    if (crowned) return;
    const id = window.setTimeout(() => setCrowned(true), SUSPENSE_MS);
    return () => window.clearTimeout(id);
  }, [crowned]);

  const champName =
    champion !== undefined ? (room.players[champion]?.name ?? "Champion") : "…";
  const championBeat = champion !== undefined ? revealedBeat(champion) : null;
  const kitFor = (seat: number): SoundId[] =>
    (room.kitMode === "shared" ? room.kit : room.players[seat]?.kit) ?? [];

  const headline = !crowned
    ? "AND THE CHAMPION IS…"
    : youWon
      ? "YOU WIN"
      : `${champName} WINS`;

  return (
    <section className="party-result" data-reveal={crowned ? "crowned" : "suspense"}>
      {crowned && !confettiDone && (
        <ResultConfetti
          accuracy={youWon ? 100 : 90}
          onDone={() => setConfettiDone(true)}
        />
      )}

      <div className="versus-result__headline party-result__headline">
        <b>
          {headline}
          {crowned ? " 🏆" : ""}.
        </b>
        <span>
          {crowned
            ? "Voted the best beat in the party."
            : "Tallying the final duel…"}
        </span>
      </div>

      {crowned && champion !== undefined && (
        <div
          className="panel party-champion"
          style={{ ["--seat-color" as string]: seatColorFor(champion, n) }}
        >
          <div className="party-champion__crown" aria-hidden="true">
            👑
          </div>
          <div className="party-champion__name">
            {champName}
            {you === champion ? " (you)" : ""}
          </div>
          <button
            type="button"
            className={`btn btn--sm${playing === champion ? " btn--primary" : " btn--ghost"}`}
            disabled={!championBeat}
            onClick={playing === champion ? onStop : () => onPlayBeat(champion)}
          >
            {playing === champion ? "■ Stop" : "▶ Play the winner"}
          </button>
          {championBeat && (
            <div className="versus-result__grid-frame party-champion__grid">
              <div className="grid-wrap versus-result__grid">
                <Grid
                  sounds={championBeat.kit}
                  pattern={championBeat.pattern}
                  steps={room.steps}
                  playhead={playing === champion ? playhead : -1}
                  readOnly
                  phoneLayout={resultPhoneLayout}
                  hidePhoneScrollChrome
                  forceWrap8={mobile && !resultPhoneLayout}
                />
              </div>
            </div>
          )}
        </div>
      )}

      {crowned && standings.length > 0 && (
        <div className="panel party-standings">
          <div className="panel__head">
            <span className="label">Final standings</span>
          </div>
          <ol className="party-standings__list">
            {standings.map((seat, rank) => {
              const p = room.players[seat];
              const q = p?.quality?.total;
              return (
                <li
                  className="party-standings__row"
                  key={seat}
                  style={{ ["--seat-color" as string]: seatColorFor(seat, n) }}
                >
                  <span className="party-standings__rank">
                    {MEDALS[rank] ?? `${rank + 1}.`}
                  </span>
                  <span className="party-picks__swatch" aria-hidden="true" />
                  <span className="party-standings__name">
                    {p?.name ?? "Player"}
                    {p?.you ? " (you)" : ""}
                  </span>
                  <span className="party-standings__kit" aria-hidden="true">
                    {kitFor(seat)
                      .slice(0, 6)
                      .map((id) => (
                        <Shape
                          key={id}
                          kind={SOUNDS[id].shape}
                          color={`var(${SOUNDS[id].colorVar})`}
                        />
                      ))}
                  </span>
                  {q !== undefined && (
                    <span className="party-standings__score">{Math.round(q)}</span>
                  )}
                  <button
                    type="button"
                    className="btn btn--sm btn--ghost"
                    onClick={playing === seat ? onStop : () => onPlayBeat(seat)}
                  >
                    {playing === seat ? "■" : "▶"}
                  </button>
                </li>
              );
            })}
          </ol>
        </div>
      )}

      <div className="versus-result__actions">
        <button type="button" className="btn" onClick={onHome}>
          Menu
        </button>
        <button type="button" className="btn btn--primary" onClick={onNewParty}>
          New party ▸
        </button>
      </div>
    </section>
  );
}
