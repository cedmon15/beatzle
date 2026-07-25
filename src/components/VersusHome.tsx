import { useState } from "react";
import { loadPlayerName, MAX_PLAYER_NAME } from "../game/deviceToken";
import {
  BUILD_SECONDS_OPTIONS,
  type BuildSeconds,
  type JudgeMode,
  type MatchMode,
} from "../game/versusTypes";
import { VERSUS_KIT_MAX, VERSUS_KIT_MIN } from "../game/versusKit";
import type { CreateRoomOpts } from "../lib/versusApi";

// Versus landing: name yourself, then either configure a friend challenge
// (mode / judge / timer / kit size) or hop into the random queue (standard or
// draft). Versus is genre-free — tempo is chosen per player on the build grid.

interface VersusHomeProps {
  busy: boolean;
  onCreate: (opts: Omit<CreateRoomOpts, "token">) => void;
  onQuickMatch: (name: string, mode: MatchMode) => void;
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
  // Dev defaults to Crowd vote so the public vote-link flow is one click away
  // (local mock + real bots). Production still opens on Auto-judge.
  const [judge, setJudge] = useState<JudgeMode>(
    import.meta.env.DEV ? "vote" : "algo"
  );
  const [buildSeconds, setBuildSeconds] = useState<BuildSeconds>(180);
  const [kitSize, setKitSize] = useState(5);
  const [quickMode, setQuickMode] = useState<MatchMode>("standard");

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
              (j) => (j === "algo" ? "Auto-judge" : "Crowd vote")
            )}
          </div>
          <p className="versus-form__hint">
            {judge === "algo"
              ? "Our groove algorithm scores both beats instantly."
              : "Share a link — listeners vote on the better beat."}
          </p>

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

        {/* Same versus-form padding as Challenge a friend — without it the
            mode row sits flush against the panel edge. */}
        <div className="versus-form">
          <div className="versus-form__row">
            <span className="label">Mode</span>
            {segment(
              ["standard", "draft"] as const,
              quickMode,
              setQuickMode,
              (m) => (m === "standard" ? "Standard" : "Draft")
            )}
          </div>
          <p className="versus-form__hint">
            {quickMode === "standard"
              ? "Get paired with the next player in line — same kit, auto-judged, 3-minute build."
              : "Get paired for a draft battle — take turns picking sounds, then build. Auto-judged, 3-minute build."}
          </p>
          <button
            type="button"
            className="btn versus-form__cta"
            disabled={busy}
            onClick={() => onQuickMatch(playerName, quickMode)}
          >
            Find a rival ▸
          </button>
        </div>
      </div>
    </>
  );
}
