import { useState } from "react";
import type { Genre } from "../types";
import { GENRE_LABEL } from "../game/share";
import { loadPlayerName, MAX_PLAYER_NAME } from "../game/deviceToken";
import {
  BUILD_SECONDS_OPTIONS,
  VERSUS_GENRES,
  type BuildSeconds,
  type JudgeMode,
  type MatchMode,
} from "../game/versusTypes";
import { VERSUS_KIT_MAX, VERSUS_KIT_MIN } from "../game/versusKit";
import type { CreateRoomOpts } from "../lib/versusApi";

// Versus landing: name yourself, then either configure a friend challenge
// (mode / judge / genre / timer / kit size) or hop into the random queue.

interface VersusHomeProps {
  busy: boolean;
  onCreate: (opts: Omit<CreateRoomOpts, "token">) => void;
  onQuickMatch: (name: string) => void;
}

const TIMER_LABEL: Record<BuildSeconds, string> = {
  60: "1 min",
  120: "2 min",
  180: "3 min",
  300: "5 min",
};

export function VersusHome({ busy, onCreate, onQuickMatch }: VersusHomeProps) {
  const [name, setName] = useState(loadPlayerName);
  const [matchMode, setMatchMode] = useState<MatchMode>("standard");
  const [judge, setJudge] = useState<JudgeMode>("algo");
  const [genre, setGenre] = useState<Genre | "random">("random");
  const [buildSeconds, setBuildSeconds] = useState<BuildSeconds>(180);
  const [kitSize, setKitSize] = useState(5);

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
        <b>Beat Battle.</b>
        <span>Same tools, one winner. Challenge a friend or find a rival.</span>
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
          <span className="label">Challenge a friend</span>
        </div>

        <div className="versus-form">
          <div className="versus-form__row">
            <span className="label">Mode</span>
            {segment(
              ["standard", "draft"] as const,
              matchMode,
              setMatchMode,
              (m) => (m === "standard" ? "Standard" : "Draft")
            )}
          </div>
          <p className="versus-form__hint">
            {matchMode === "standard"
              ? "You both get the same kit. Best beat wins."
              : "Take turns drafting sounds — 6 each — then build."}
          </p>

          <div className="versus-form__row">
            <span className="label">Judge</span>
            {segment(
              ["algo", "vote"] as const,
              judge,
              setJudge,
              (j) => (j === "algo" ? "Robo-judge" : "Crowd vote")
            )}
          </div>
          <p className="versus-form__hint">
            {judge === "algo"
              ? "Our groove algorithm scores both beats instantly."
              : "Share a link — listeners vote on the better beat."}
          </p>

          <div className="versus-form__row">
            <span className="label">Genre</span>
            <select
              className="versus-select"
              value={genre}
              onChange={(e) => setGenre(e.target.value as Genre | "random")}
              aria-label="Genre"
            >
              <option value="random">Surprise us</option>
              {VERSUS_GENRES.map((g) => (
                <option key={g} value={g}>
                  {GENRE_LABEL[g]}
                </option>
              ))}
            </select>
          </div>

          <div className="versus-form__row">
            <span className="label">Timer</span>
            {segment(BUILD_SECONDS_OPTIONS, buildSeconds, setBuildSeconds, (s) => TIMER_LABEL[s])}
          </div>

          {matchMode === "standard" && (
            <div className="versus-form__row">
              <span className="label">Kit size</span>
              <label className="sandbox-bpm versus-kit-size">
                <input
                  type="range"
                  min={VERSUS_KIT_MIN}
                  max={VERSUS_KIT_MAX}
                  value={kitSize}
                  onChange={(e) => setKitSize(Number(e.target.value))}
                  aria-label="Sounds in the kit"
                />
                <b>{kitSize}</b>
              </label>
            </div>
          )}

          <button
            type="button"
            className="btn btn--primary versus-form__cta"
            disabled={busy}
            onClick={() =>
              onCreate({
                name: playerName,
                matchMode,
                judge,
                genre,
                buildSeconds,
                kitSize,
              })
            }
          >
            Create challenge ▸
          </button>
        </div>
      </div>

      <div className="panel">
        <div className="panel__head">
          <span className="label">Quick match</span>
        </div>
        <p className="versus-form__hint">
          Get paired with the next player in line. Standard kit, robo-judged,
          3-minute build.
        </p>
        <button
          type="button"
          className="btn versus-form__cta"
          disabled={busy}
          onClick={() => onQuickMatch(playerName)}
        >
          Find a rival ▸
        </button>
      </div>
    </>
  );
}
