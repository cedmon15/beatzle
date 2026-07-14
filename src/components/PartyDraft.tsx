import { useState } from "react";
import type { SoundId } from "../types";
import { SOUNDS } from "../game/sounds";
import type { RedactedPartyRoom } from "../game/partyTypes";
import { Shape } from "./Shape";
import { formatCountdown, seatColorFor } from "./partyShared";

// The N-player snake draft board: the seeded catalog slice as chips (each sound
// draftable once, or twice in ≥5-player parties), claimed copies shown per chip,
// a turn banner with the scaled pick clock, the snake-order strip tinted by seat,
// and each player's kit-in-progress. Tap a chip to audition + arm it, confirm to
// draft — timed-out picks are auto-drafted server-side.

interface PartyDraftProps {
  room: RedactedPartyRoom;
  you: number | null;
  countdown: number | null;
  busy: boolean;
  onPick: (sound: SoundId) => void;
  onAudition: (sound: SoundId) => void;
}

export function PartyDraft({
  room,
  you,
  countdown,
  busy,
  onPick,
  onAudition,
}: PartyDraftProps) {
  const [armed, setArmed] = useState<SoundId | null>(null);
  const draft = room.draft;
  if (!draft) return null;

  const n = room.players.length;
  const turn = draft.order[draft.pickIndex];
  const myTurn = you !== null && turn === you;
  const turnName = room.players[turn]?.name ?? "Player";
  const myPicks = you !== null ? draft.picks[you] ?? [] : [];
  const picksNeeded = room.picksPerPlayer;

  const remainingCopies = (id: SoundId): number =>
    draft.pool.filter((x) => x === id).length;

  const tapChip = (id: SoundId) => {
    onAudition(id);
    if (myTurn && remainingCopies(id) > 0 && !myPicks.includes(id)) setArmed(id);
  };

  const confirm = () => {
    if (armed && myTurn) {
      onPick(armed);
      setArmed(null);
    }
  };

  return (
    <>
      <div className="build-prompt">
        <b>Draft your kit.</b>
        <span>
          {picksNeeded} sounds each — snake order, so watch the wrap-around.
        </span>
      </div>

      <div className="panel">
        <div className="versus-status">
          {countdown !== null && (
            <span
              className={`versus-countdown${countdown <= 6 ? " versus-countdown--urgent" : ""}`}
              role="timer"
              aria-label={`${countdown} seconds to pick`}
            >
              ⏱ {formatCountdown(countdown)}
            </span>
          )}
          <span className="versus-rival" role="status">
            {myTurn ? "Your pick!" : `${turnName} is picking…`}
          </span>
        </div>

        <div className="versus-draft-order party-draft-order" aria-label="Pick order">
          {draft.order.map((seat, i) => (
            <span
              key={i}
              className={[
                "versus-draft-order__dot",
                i < draft.pickIndex ? "versus-draft-order__dot--done" : "",
                i === draft.pickIndex ? "versus-draft-order__dot--now" : "",
              ]
                .filter(Boolean)
                .join(" ")}
              style={{ backgroundColor: seatColorFor(seat, n) }}
              title={`Pick ${i + 1}: ${room.players[seat]?.name ?? "Player"}`}
            />
          ))}
        </div>
      </div>

      <div className="panel">
        <div className="panel__head">
          <span className="label">Sound pool</span>
          <span className="label">Tap to hear · confirm to draft</span>
        </div>
        <div className="palette versus-draft-pool">
          {draft.board.map((id) => {
            const s = SOUNDS[id];
            const left = remainingCopies(id);
            const mine = myPicks.includes(id);
            const soldOut = left === 0;
            const classNames = [
              "chip",
              soldOut ? "chip--taken" : "",
              armed === id ? "chip--armed" : "",
            ]
              .filter(Boolean)
              .join(" ");
            return (
              <button
                key={id}
                type="button"
                className={classNames}
                data-sound={id}
                onClick={() => tapChip(id)}
                aria-pressed={armed === id}
                disabled={busy}
                title={
                  soldOut
                    ? `${s.label} — all copies drafted`
                    : mine
                      ? `${s.label} — already in your kit`
                      : "Tap to hear"
                }
              >
                <span className="chip__swatch">
                  <Shape kind={s.shape} color={`var(${s.colorVar})`} />
                </span>
                {s.label}
                {draft.copies > 1 && !soldOut && (
                  <span className="chip__badge chip__badge--count" aria-hidden="true">
                    ×{left}
                  </span>
                )}
                {soldOut && (
                  <span className="chip__badge" aria-hidden="true">
                    ✓
                  </span>
                )}
              </button>
            );
          })}
        </div>
        {myTurn && (
          <button
            type="button"
            className="btn btn--primary versus-form__cta"
            disabled={!armed || busy}
            onClick={confirm}
          >
            {armed ? `Draft ${SOUNDS[armed].label} ✓` : "Pick a sound"}
          </button>
        )}
      </div>

      <div className="panel">
        <div className="panel__head">
          <span className="label">Kits so far</span>
        </div>
        <div className="party-picks">
          {room.players.map((p, seat) => (
            <div
              className={`party-picks__col${turn === seat ? " party-picks__col--now" : ""}`}
              key={seat}
              style={{ ["--seat-color" as string]: seatColorFor(seat, n) }}
            >
              <div className="party-picks__name">
                <span className="party-picks__swatch" aria-hidden="true" />
                {p.name}
                {p.you ? " (you)" : ""} · {draft.picks[seat]?.length ?? 0}/{picksNeeded}
              </div>
              <div className="party-picks__chips">
                {(draft.picks[seat] ?? []).map((id) => (
                  <button
                    type="button"
                    className="chip chip--mini"
                    key={id}
                    onClick={() => onAudition(id)}
                    title={`Hear ${SOUNDS[id].label}`}
                  >
                    <span className="chip__swatch">
                      <Shape kind={SOUNDS[id].shape} color={`var(${SOUNDS[id].colorVar})`} />
                    </span>
                  </button>
                ))}
              </div>
            </div>
          ))}
        </div>
      </div>
    </>
  );
}
