import { useState } from "react";
import { loadPlayerName, MAX_PLAYER_NAME } from "../game/deviceToken";
import {
  PARTY_MAX_PLAYERS,
  PARTY_MIN_PLAYERS,
  TELEPHONE_MAX_LISTENS,
  type PartyKitMode,
  type RedactedPartyRoom,
} from "../game/partyTypes";
import { CopyButton } from "./CopyButton";

// Beat Party lobby: the invite link is the hero, a roster of up to nine seats,
// and — for the host (seat 0) — a Start button that opens once enough players
// have arrived. Unlike 1v1, the host drives the start (not an everyone-ready gate).

interface PartyLobbyProps {
  room: RedactedPartyRoom;
  you: number | null;
  roomFull: boolean;
  busy: boolean;
  joinLink: string;
  onJoin: (name: string) => void;
  onStart: () => void;
  onLeave: () => void;
}

const KIT_LABEL: Record<PartyKitMode, string> = {
  shared: "Same kit",
  randomEach: "Random kits",
  draft: "Draft",
};

export function PartyLobby({
  room,
  you,
  roomFull,
  busy,
  joinLink,
  onJoin,
  onStart,
  onLeave,
}: PartyLobbyProps) {
  const [name, setName] = useState(loadPlayerName);
  const count = room.players.length;
  const isHost = you === 0;
  const canJoin = you === null && !roomFull && count < PARTY_MAX_PLAYERS;
  const enoughPlayers = count >= PARTY_MIN_PLAYERS;

  const telephone = room.gameMode === "telephone";
  const summary = telephone
    ? [
        `${count} in the chain`,
        `${room.buildSeconds}s per turn`,
        `${TELEPHONE_MAX_LISTENS} plays each`,
      ].join(" · ")
    : [
        KIT_LABEL[room.kitMode],
        room.kitMode === "draft"
          ? `${room.picksPerPlayer} picks each`
          : `${room.kitSize} sounds`,
        `${Math.round(room.buildSeconds / 60)} min build`,
      ].join(" · ");

  return (
    <>
      <div className="build-prompt">
        <b>{telephone ? "Telephone." : "Beat Party."}</b>
        <span>{summary}</span>
        {telephone && (
          <span>
            One beat gets copied down the line. You only ever hear the person
            before you. The drift is revealed at the end.
          </span>
        )}
      </div>

      <div className="panel versus-lobby">
        <div className="versus-invite">
          <CopyButton
            text={joinLink}
            label="Copy invite link"
            className="btn btn--primary versus-invite__btn"
          />
          <p className="versus-form__hint">
            Send this link to friends — they drop straight into the party.{" "}
            {count}/{PARTY_MAX_PLAYERS} in so far.
          </p>
        </div>

        <div className="party-seats">
          {room.players.map((p, i) => (
            <div className="versus-seat" key={i}>
              <span
                className={`versus-dot${p.connected ? " versus-dot--on" : ""}`}
                aria-hidden="true"
              />
              <span className="versus-seat__name">
                {p.name}
                {p.you ? " (you)" : ""}
              </span>
              {p.isHost && <span className="tag tag--accent">Host</span>}
            </div>
          ))}
          {canJoin && count < PARTY_MAX_PLAYERS && (
            <div className="versus-seat versus-seat--open">
              <span className="versus-seat__empty">Open seat…</span>
            </div>
          )}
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
              onClick={() => onJoin(name.trim() || `Player ${count + 1}`)}
            >
              Join the party ▸
            </button>
          </div>
        )}

        {roomFull && (
          <p className="versus-form__hint">
            This party is full — you&apos;re watching from the sidelines.
          </p>
        )}

        {you !== null && (
          <div className="versus-lobby__actions">
            <button type="button" className="btn btn--ghost" onClick={onLeave}>
              Leave
            </button>
            {isHost ? (
              <button
                type="button"
                className="btn btn--primary"
                disabled={busy || !enoughPlayers}
                onClick={onStart}
              >
                {enoughPlayers
                  ? "Start party ▸"
                  : `Need ${PARTY_MIN_PLAYERS - count} more…`}
              </button>
            ) : (
              <span className="versus-form__hint">
                Waiting for the host to start…
              </span>
            )}
          </div>
        )}
      </div>
    </>
  );
}
