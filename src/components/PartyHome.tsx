import { useState } from "react";
import { loadPlayerName, MAX_PLAYER_NAME } from "../game/deviceToken";
import { BUILD_SECONDS_OPTIONS, type BuildSeconds } from "../game/versusTypes";
import { VERSUS_KIT_MAX, VERSUS_KIT_MIN } from "../game/versusKit";
import {
  PARTY_MAX_PLAYERS,
  PARTY_MIN_PLAYERS,
  TELEPHONE_MAX_LISTENS,
  TELEPHONE_TURN_SECONDS_OPTIONS,
  type PartyGameMode,
  type PartyKitMode,
  type TelephoneTurnSeconds,
} from "../game/partyTypes";
import type { CreatePartyOpts } from "../lib/partyApi";

// Beat Party landing: pick the game, name yourself, set the clock, and create an
// invite-only room for 3–9 players.
//
// Two games share this screen. Tournament is the original — everyone builds at
// once and the crowd votes to a champion; it is genre-free and each player sets
// their own tempo. Telephone is a chain: one generated beat gets copied player
// by player, each hearing only the previous recreation, and the drift is
// revealed at the end.

interface PartyHomeProps {
  busy: boolean;
  onCreate: (opts: Omit<CreatePartyOpts, "token">) => void;
}

const GAME_LABEL: Record<PartyGameMode, string> = {
  tournament: "Tournament",
  telephone: "Telephone",
};

const GAME_HINT: Record<PartyGameMode, string> = {
  tournament:
    "Everyone builds a beat at the same time, then the party votes it down to one champion.",
  telephone:
    "One beat, passed down the line. Each player hears only what the player before them made, then everyone watches how far it drifted.",
};

const TIMER_LABEL: Record<BuildSeconds, string> = {
  60: "1 min",
  120: "2 min",
  180: "3 min",
  300: "5 min",
};

const TURN_LABEL: Record<TelephoneTurnSeconds, string> = {
  45: "45s",
  60: "60s",
  90: "90s",
  120: "2 min",
};

const KIT_LABEL: Record<PartyKitMode, string> = {
  shared: "Same kit",
  randomEach: "Random kits",
  draft: "Draft",
};

const KIT_HINT: Record<PartyKitMode, string> = {
  shared: "Everyone gets the exact same kit. Purest test of who grooves best.",
  randomEach: "Everyone gets a different random kit of the same size. Luck of the draw.",
  draft: "Snake-draft the sounds live — the board and pick clock scale to the crowd.",
};

export function PartyHome({ busy, onCreate }: PartyHomeProps) {
  const [name, setName] = useState(loadPlayerName);
  const [gameMode, setGameMode] = useState<PartyGameMode>("tournament");
  const [kitMode, setKitMode] = useState<PartyKitMode>("shared");
  const [buildSeconds, setBuildSeconds] = useState<BuildSeconds>(180);
  const [turnSeconds, setTurnSeconds] = useState<TelephoneTurnSeconds>(90);
  const [kitSize, setKitSize] = useState(6);

  const telephone = gameMode === "telephone";
  const playerName = name.trim() || "Player 1";

  const segment = <T extends string | number>(
    options: readonly T[],
    value: T,
    onPick: (v: T) => void,
    label: (v: T) => string
  ) => (
    <div className="versus-seg" role="group">
      {options.map((opt) => (
        <button
          key={String(opt)}
          type="button"
          className={`btn btn--sm${opt === value ? " btn--primary" : " btn--ghost"}`}
          aria-pressed={opt === value}
          onClick={() => onPick(opt)}
        >
          {label(opt)}
        </button>
      ))}
    </div>
  );

  return (
    <>
      <div className="build-prompt">
        <b>Beat Party.</b>
        <span>
          Up to {PARTY_MAX_PLAYERS} players, invite only. Pick the game below.
        </span>
      </div>

      <div className="panel">
        <div className="panel__head">
          <span className="label">Your name</span>
        </div>
        <input
          className="versus-input"
          type="text"
          value={name}
          maxLength={MAX_PLAYER_NAME}
          placeholder="Player 1"
          onChange={(e) => setName(e.target.value)}
          aria-label="Your display name"
        />
      </div>

      <div className="panel">
        <div className="panel__head">
          <span className="label">Party settings</span>
        </div>

        <div className="versus-form">
          <div className="versus-form__row">
            <span className="label">Game</span>
            {segment(
              ["tournament", "telephone"] as const,
              gameMode,
              setGameMode,
              (m) => GAME_LABEL[m]
            )}
          </div>
          <p className="versus-form__hint">{GAME_HINT[gameMode]}</p>

          {/* Telephone derives every kit from the beat being copied, so the
              kit controls have nothing to act on. */}
          {!telephone && (
            <>
              <div className="versus-form__row">
                <span className="label">Kits</span>
                {segment(
                  ["shared", "randomEach", "draft"] as const,
                  kitMode,
                  setKitMode,
                  (m) => KIT_LABEL[m]
                )}
              </div>
              <p className="versus-form__hint">{KIT_HINT[kitMode]}</p>

              {kitMode !== "draft" && (
                <div className="versus-form__row">
                  <span className="label">Kit size</span>
                  <label className="sandbox-bpm versus-kit-size">
                    <input
                      type="range"
                      min={VERSUS_KIT_MIN}
                      max={VERSUS_KIT_MAX}
                      value={kitSize}
                      onChange={(e) => setKitSize(Number(e.target.value))}
                      aria-label="Sounds in each kit"
                    />
                    <b>{kitSize}</b>
                  </label>
                </div>
              )}
            </>
          )}

          <div className="versus-form__row">
            <span className="label">{telephone ? "Per turn" : "Timer"}</span>
            {telephone
              ? segment(
                  TELEPHONE_TURN_SECONDS_OPTIONS,
                  turnSeconds,
                  setTurnSeconds,
                  (s) => TURN_LABEL[s]
                )
              : segment(BUILD_SECONDS_OPTIONS, buildSeconds, setBuildSeconds, (s) =>
                  TIMER_LABEL[s]
                )}
          </div>
          {telephone && (
            <p className="versus-form__hint">
              Turns run one at a time, so this is per player. Lock in early to
              pass it on sooner. You get {TELEPHONE_MAX_LISTENS} plays of the beat
              you&apos;re copying, and everyone else gets a free-play pad while
              they wait.
            </p>
          )}

          <button
            type="button"
            className="btn btn--primary versus-form__cta"
            disabled={busy}
            onClick={() =>
              onCreate({
                name: playerName,
                gameMode,
                kitMode,
                buildSeconds: telephone ? turnSeconds : buildSeconds,
                kitSize,
                picksPerPlayer: kitSize,
              })
            }
          >
            Create party ▸
          </button>
          <p className="versus-form__hint">
            You&apos;ll get a link to share. Start the party once at least{" "}
            {PARTY_MIN_PLAYERS} players are in.
          </p>
        </div>
      </div>
    </>
  );
}
