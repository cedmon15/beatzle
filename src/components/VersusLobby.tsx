import { useState } from "react";
import { loadPlayerName, MAX_PLAYER_NAME } from "../game/deviceToken";
import type { RedactedRoom } from "../game/versusTypes";
import { CopyButton } from "./CopyButton";
import { ScoringLegend } from "./BeatPanel";

// Pre-match lobby: the invite link is the hero (that's all the creator wants —
// a link to hand a friend), both seats with ready state, and the join form for
// an arriving guest. The match starts when both players are ready. Auto-judge
// rooms also surface ScoringLegend so players know how they'll be graded.

interface VersusLobbyProps {
  room: RedactedRoom;
  you: 0 | 1 | null;
  roomFull: boolean;
  busy: boolean;
  joinLink: string;
  onJoin: (name: string) => void;
  onReady: () => void;
  onLeave: () => void;
}

export function VersusLobby({
  room,
  you,
  roomFull,
  busy,
  joinLink,
  onJoin,
  onReady,
  onLeave,
}: VersusLobbyProps) {
  const [name, setName] = useState(loadPlayerName);
  const canJoin = you === null && !roomFull && room.players.length < 2;
  const isHost = you === 0;
  const waitingForRival =
    isHost && room.players.length < 2;
  const summary = [
    room.matchMode === "standard" ? "Standard" : "Draft",
    room.judge === "algo" ? "Auto-judge" : "Crowd vote",
    `${Math.round(room.buildSeconds / 60)} min build`,
    room.matchMode === "standard" && room.kit ? `${room.kit.length} sounds` : null,
  ]
    .filter(Boolean)
    .join(" · ");

  return (
    <>
      <div className="build-prompt">
        <b>Beat Battle.</b>
        <span>{summary}</span>
      </div>

      <div className="panel versus-lobby">
        {waitingForRival && (
          <div className="versus-invite">
            <CopyButton
              text={joinLink}
              label="Copy invite link"
              className="btn btn--primary versus-invite__btn"
            />
            <p className="versus-form__hint">
              Send this link to a friend — they drop straight into the battle.
            </p>
          </div>
        )}

        <div className="versus-seats">
          {([0, 1] as const).map((i) => {
            const p = room.players[i];
            return (
              <div className="versus-seat" key={i}>
                {p ? (
                  <>
                    <span
                      className={`versus-dot${p.connected ? " versus-dot--on" : ""}`}
                      aria-hidden="true"
                    />
                    <span className="versus-seat__name">
                      {p.name}
                      {p.you ? " (you)" : ""}
                    </span>
                    <span className={`tag${p.ready ? " tag--accent" : ""}`}>
                      {p.ready ? "Ready" : "Not ready"}
                    </span>
                  </>
                ) : (
                  <span className="versus-seat__empty">
                    Waiting for a challenger…
                  </span>
                )}
              </div>
            );
          })}
        </div>

        {canJoin && (
          <div className="versus-join">
            <input
              className="versus-input"
              type="text"
              value={name}
              maxLength={MAX_PLAYER_NAME}
              placeholder="Your name"
              onChange={(e) => setName(e.target.value)}
              aria-label="Your display name"
            />
            <button
              type="button"
              className="btn btn--primary"
              disabled={busy}
              onClick={() => onJoin(name.trim() || "Player 2")}
            >
              Join the battle ▸
            </button>
          </div>
        )}

        {roomFull && (
          <p className="versus-form__hint">
            This room is full — you&apos;re watching from the sidelines.
          </p>
        )}

        {you !== null && (
          <div className="versus-lobby__actions">
            <button type="button" className="btn btn--ghost" onClick={onLeave}>
              Leave
            </button>
            <button
              type="button"
              className="btn btn--primary"
              disabled={busy || room.players[you]?.ready}
              onClick={onReady}
            >
              {room.players[you]?.ready ? "Waiting for opponent…" : "I'm ready ✓"}
            </button>
          </div>
        )}
      </div>

      {/* 1v1 auto-judge only — crowd-vote lobbies don't use the quality grader. */}
      {room.judge === "algo" && (
        <ScoringLegend summary="How does the auto-judge grade my beat?" />
      )}
    </>
  );
}
