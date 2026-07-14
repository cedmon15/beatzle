import { useState } from "react";
import { loadPlayerName, MAX_PLAYER_NAME } from "../game/deviceToken";
import { BUILD_SECONDS_OPTIONS, type BuildSeconds } from "../game/versusTypes";
import { VERSUS_KIT_MAX, VERSUS_KIT_MIN } from "../game/versusKit";
import { PARTY_MAX_PLAYERS, PARTY_MIN_PLAYERS, type PartyKitMode } from "../game/partyTypes";
import type { CreatePartyOpts } from "../lib/partyApi";

// Beat Party landing: name yourself, choose how kits are assigned, set the build
// timer, and create an invite-only room for 3–9 players. Party is genre-free —
// tempo is chosen per player on the build grid.

interface PartyHomeProps {
  busy: boolean;
  onCreate: (opts: Omit<CreatePartyOpts, "token">) => void;
}

const TIMER_LABEL: Record<BuildSeconds, string> = {
  60: "1 min",
  120: "2 min",
  180: "3 min",
  300: "5 min",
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
  const [kitMode, setKitMode] = useState<PartyKitMode>("shared");
  const [buildSeconds, setBuildSeconds] = useState<BuildSeconds>(180);
  const [kitSize, setKitSize] = useState(6);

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
          Up to {PARTY_MAX_PLAYERS} players build beats, then the crowd votes them
          down to one champion. Invite only.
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

          <div className="versus-form__row">
            <span className="label">Timer</span>
            {segment(BUILD_SECONDS_OPTIONS, buildSeconds, setBuildSeconds, (s) => TIMER_LABEL[s])}
          </div>

          <button
            type="button"
            className="btn btn--primary versus-form__cta"
            disabled={busy}
            onClick={() =>
              onCreate({
                name: playerName,
                kitMode,
                buildSeconds,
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
