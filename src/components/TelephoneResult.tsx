import { useCallback, useState } from "react";
import type { Pattern, SoundId } from "../types";
import { SOUNDS } from "../game/sounds";
import {
  TELEPHONE_REVEAL_ORIGIN,
  type RedactedPartyRoom,
} from "../game/partyTypes";
import type { PartyPlaying } from "../hooks/useParty";
import { BeatGrid } from "./BeatPanel";
import { ResultConfetti } from "./ResultConfetti";
import { Shape } from "./Shape";
import { seatColorFor } from "./partyShared";

// After the walkthrough: the whole chain in one place, plus who listened best.
//
// The ranking is deliberately understated. Telephone's draw is the drift, not
// the leaderboard — so the "best ear" gets a badge and the rest of the table is
// just the chain in play order, each row expandable to hear it again.

interface TelephoneResultProps {
  room: RedactedPartyRoom;
  you: number | null;
  playing: PartyPlaying;
  playhead: number;
  originBeat: Pattern | null;
  linkBeat: (index: number) => { pattern: Pattern; kit: SoundId[] } | null;
  onPlayOrigin: () => void;
  onPlayLink: (index: number) => void;
  onStop: () => void;
  onHome: () => void;
  onNewParty: () => void;
}

export function TelephoneResult({
  room,
  you,
  playing,
  playhead,
  originBeat,
  linkBeat,
  onPlayOrigin,
  onPlayLink,
  onStop,
  onHome,
  onNewParty,
}: TelephoneResultProps) {
  const t = room.telephone;
  const links = t?.links ?? [];
  const n = room.players.length;

  /** Which row has its grid open (origin uses the sentinel). */
  const [expanded, setExpanded] = useState<number | null>(TELEPHONE_REVEAL_ORIGIN);
  const [confettiDone, setConfettiDone] = useState(false);
  // Must be referentially stable — ResultConfetti keys its rAF simulation on
  // onDone, so a fresh closure each render restarts the fall and the pieces
  // read as frozen mid-air.
  const dismissConfetti = useCallback(() => setConfettiDone(true), []);

  const scored = links.filter((l) => l.accuracy !== undefined);
  const best = scored.length
    ? scored.reduce((a, b) => ((b.accuracy ?? 0) > (a.accuracy ?? 0) ? b : a))
    : undefined;
  const bestName =
    best !== undefined ? (room.players[best.seat]?.name ?? "Player") : null;
  const youWonEar = best !== undefined && best.seat === you;

  const toggle = (key: number, play: () => void) => {
    if (expanded === key) {
      setExpanded(null);
      onStop();
      return;
    }
    setExpanded(key);
    play();
  };

  const originOpen = expanded === TELEPHONE_REVEAL_ORIGIN;

  return (
    <section className="telephone-result">
      {!confettiDone && (
        <ResultConfetti
          accuracy={youWonEar ? 100 : 90}
          dense
          onDone={dismissConfetti}
        />
      )}

      <div className="versus-result__headline">
        <b>Down the line.</b>
        <span>
          {bestName
            ? `${bestName}${youWonEar ? " (you)" : ""} kept it closest, but look what happened to it.`
            : "Here is the whole chain, start to finish."}
        </span>
      </div>

      <div className="panel telephone-chain">
        <div className="panel__head">
          <span className="label">The chain</span>
          <span className="label">{links.length + 1} beats</span>
        </div>

        <ol className="party-standings__list telephone-chain__list">
          <li
            className={`party-standings__row telephone-chain__row telephone-chain__row--origin${
              originOpen ? " party-standings__row--open" : ""
            }`}
          >
            <div className="party-standings__main">
              <span className="party-standings__rank">00</span>
              <span className="party-standings__name">The original</span>
              <span className="telephone-chain__note">generated</span>
              <button
                type="button"
                className={`btn btn--sm${originOpen ? " btn--primary" : " btn--ghost"}`}
                disabled={!originBeat}
                aria-expanded={originOpen}
                aria-label={`${originOpen ? "Hide" : "Play"} the original beat`}
                onClick={() => toggle(TELEPHONE_REVEAL_ORIGIN, onPlayOrigin)}
              >
                {originOpen ? "■" : "▶"}
              </button>
            </div>
            {originOpen && originBeat && t?.origin && (
              <div className="party-standings__beat">
                <BeatGrid
                  kit={t.origin.kit}
                  pattern={originBeat}
                  steps={room.steps}
                  playhead={playing === "origin" ? playhead : -1}
                />
              </div>
            )}
          </li>

          {links.map((link, i) => {
            const p = room.players[link.seat];
            const beat = linkBeat(i);
            const isOpen = expanded === i;
            const isBest = best !== undefined && link.seat === best.seat;
            return (
              <li
                key={i}
                className={`party-standings__row telephone-chain__row${
                  isOpen ? " party-standings__row--open" : ""
                }${isBest ? " party-standings__row--champ" : ""}`}
                style={{ ["--seat-color" as string]: seatColorFor(link.seat, n) }}
              >
                <div className="party-standings__main">
                  <span className="party-standings__rank">
                    {String(i + 1).padStart(2, "0")}
                  </span>
                  <span className="party-picks__swatch" aria-hidden="true" />
                  <span className="party-standings__name">
                    {p?.name ?? "Player"}
                    {p?.you ? " (you)" : ""}
                    {isBest && (
                      <span className="versus-result__badge">Best ear</span>
                    )}
                  </span>
                  <span className="party-standings__kit" aria-hidden="true">
                    {(link.kit ?? [])
                      .slice(0, 6)
                      .map((id) => (
                        <Shape
                          key={id}
                          kind={SOUNDS[id].shape}
                          color={`var(${SOUNDS[id].colorVar})`}
                        />
                      ))}
                  </span>
                  {link.accuracy !== undefined && (
                    <span className="party-standings__score">{link.accuracy}</span>
                  )}
                  <button
                    type="button"
                    className={`btn btn--sm${isOpen ? " btn--primary" : " btn--ghost"}`}
                    disabled={!beat}
                    aria-expanded={isOpen}
                    aria-label={`${isOpen ? "Hide" : "Play"} ${p?.name ?? "this player"}'s beat`}
                    onClick={() => toggle(i, () => onPlayLink(i))}
                  >
                    {isOpen ? "■" : "▶"}
                  </button>
                </div>
                {isOpen && beat && (
                  <div className="party-standings__beat">
                    <BeatGrid
                      kit={beat.kit}
                      pattern={beat.pattern}
                      steps={room.steps}
                      playhead={playing === link.seat ? playhead : -1}
                    />
                  </div>
                )}
              </li>
            );
          })}
        </ol>
        <p className="versus-form__hint telephone-chain__legend">
          The score is how closely each player matched the beat they actually
          heard, not the original. Nobody is penalised for someone else&apos;s
          mistake.
        </p>
      </div>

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
