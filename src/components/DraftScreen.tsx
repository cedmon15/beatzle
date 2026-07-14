import { useState } from "react";
import type { SoundId } from "../types";
import { SOUNDS } from "../game/sounds";
import { ALL_SOUND_IDS } from "../game/soundIds";
import { DRAFT_ORDER, type RedactedRoom } from "../game/versusTypes";
import { Shape } from "./Shape";
import { formatCountdown } from "./VersusBuild";

// The snake-ish draft board: the match's seeded pool (a 15-sound slice of the
// full catalog, DRAFT_POOL_SIZE) as chips, claimed chips tinted by seat, a turn
// banner with the pick countdown, and the pick-order strip (A B B A B A …). Tap
// a chip to audition + arm it, then confirm — mispicks are forever. Timed-out
// picks are auto-drafted server-side.

interface DraftScreenProps {
  room: RedactedRoom;
  you: 0 | 1 | null;
  countdown: number | null;
  busy: boolean;
  onPick: (sound: SoundId) => void;
  onAudition: (sound: SoundId) => void;
}

export function DraftScreen({
  room,
  you,
  countdown,
  busy,
  onPick,
  onAudition,
}: DraftScreenProps) {
  const [armed, setArmed] = useState<SoundId | null>(null);
  const draft = room.draft;
  if (!draft) return null;

  const turn = DRAFT_ORDER[draft.pickIndex];
  const myTurn = you !== null && turn === you;
  const turnName = room.players[turn]?.name ?? "Player";
  const ownerOf = (id: SoundId): 0 | 1 | null =>
    draft.picks[0].includes(id) ? 0 : draft.picks[1].includes(id) ? 1 : null;

  // The fixed board for this match: the still-available pool plus everything
  // already drafted (roomStore removes a pick from `pool` when it's taken, so we
  // reunite them here). Rendered in canonical order so the layout never shifts.
  const drafted = new Set<SoundId>([...draft.picks[0], ...draft.picks[1]]);
  const boardSet = new Set<SoundId>([...draft.pool, ...drafted]);
  const board = ALL_SOUND_IDS.filter((id) => boardSet.has(id));

  const tapChip = (id: SoundId) => {
    onAudition(id);
    if (myTurn && draft.pool.includes(id)) setArmed(id);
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
        <span>Six sounds each — steal what your rival needs.</span>
      </div>

      <div className="panel">
        <div className="versus-status">
          {countdown !== null && (
            <span
              className={`versus-countdown${countdown <= 8 ? " versus-countdown--urgent" : ""}`}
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

        <div className="versus-draft-order" aria-label="Pick order">
          {DRAFT_ORDER.map((seat, i) => (
            <span
              key={i}
              className={[
                "versus-draft-order__dot",
                seat === 0 ? "versus-draft-order__dot--a" : "versus-draft-order__dot--b",
                i < draft.pickIndex ? "versus-draft-order__dot--done" : "",
                i === draft.pickIndex ? "versus-draft-order__dot--now" : "",
              ]
                .filter(Boolean)
                .join(" ")}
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
          {board.map((id) => {
            const s = SOUNDS[id];
            const owner = ownerOf(id);
            const taken = owner !== null;
            const classNames = [
              "chip",
              taken ? "chip--taken" : "",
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
                title={
                  taken
                    ? `Drafted by ${room.players[owner]?.name ?? "player"} — tap to hear`
                    : "Tap to hear"
                }
              >
                <span className="chip__swatch">
                  <Shape kind={s.shape} color={`var(${s.colorVar})`} />
                </span>
                {s.label}
                {taken && (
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

      <div className="versus-duel">
        {([0, 1] as const).map((idx) => (
          <div className="panel versus-duel__side" key={idx}>
            <div className="panel__head">
              <span className="label">
                {room.players[idx]?.name ?? "Player"}
                {you === idx ? " (you)" : ""} · {draft.picks[idx].length}/6
              </span>
            </div>
            <div className="palette">
              {draft.picks[idx].length === 0 && (
                <span className="versus-form__hint">No sounds yet.</span>
              )}
              {draft.picks[idx].map((id) => (
                <button
                  type="button"
                  className="chip"
                  key={id}
                  onClick={() => onAudition(id)}
                  title={`Hear ${SOUNDS[id].label}`}
                >
                  <span className="chip__swatch">
                    <Shape
                      kind={SOUNDS[id].shape}
                      color={`var(${SOUNDS[id].colorVar})`}
                    />
                  </span>
                  {SOUNDS[id].label}
                </button>
              ))}
            </div>
          </div>
        ))}
      </div>
    </>
  );
}
