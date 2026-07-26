import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import type { Genre, Pattern, SoundId } from "../types";
import { audioEngine, AUDIO_WAKE_EVENT } from "../audio/AudioEngine";
import { Sequencer } from "../audio/Sequencer";
import { getDeviceToken } from "../game/deviceToken";
import { getPersonalLevel } from "../game/levels";
import { generateDailyPattern, isSpiceFx } from "../game/generator";
import { makeMelody } from "../game/melody";
import { SOUNDS } from "../game/sounds";
import { SINGLE_PLAYER_SOUND_IDS } from "../game/soundIds";
import { Grid } from "./Grid";
import { GridWrap } from "./GridWrap";
import { Header } from "./Header";
import { EqIcon } from "./EqIcon";

// Dev-only Personal Challenge sampler (mode === "personallab"). Same shipping
// path as the live puzzle — getPersonalLevel(token, date) → generateDailyPattern
// + makeMelody — so what you hear is bit-for-bit what this device gets each day.
// Dates page like Daily Lab; the token stays this browser's so the sample is
// "your" personal rotation, not a shared one. Vite strips the Home entry and
// the route in production.

const COUNT = 100;
// Voices in the original single-player catalog; everything else is a "fresh"
// multiplayer-expansion voice pulled in by the daily reskin.
const CLASSIC = new Set<SoundId>(SINGLE_PLAYER_SOUND_IDS);

interface LabEntry {
  key: string;
  label: string;
  seed: number;
  genre: Genre;
  bpm: number;
  steps: number;
  sounds: SoundId[];
  pattern: Pattern;
  melody: ReturnType<typeof makeMelody>;
  fresh: SoundId[];
  fx: SoundId[];
}

const fmtDate = (d: Date) =>
  d.toLocaleDateString(undefined, {
    weekday: "short",
    month: "short",
    day: "numeric",
  });

interface PersonalLabProps {
  onHome: () => void;
}

export function PersonalLab({ onHome }: PersonalLabProps) {
  const seqRef = useRef<Sequencer>();
  if (!seqRef.current) seqRef.current = new Sequencer();

  // Stable for the session — same token the Personal Challenge puzzle uses.
  const token = useMemo(() => getDeviceToken(), []);
  const [startOffset, setStartOffset] = useState(0);
  const [selected, setSelected] = useState(0);
  const [playing, setPlaying] = useState(false);
  const [playingKey, setPlayingKey] = useState<string | null>(null);
  const [playhead, setPlayhead] = useState(-1);

  // Build the COUNT-day window off today (+ startOffset) through the real
  // personal generator so the sample matches what this device would play.
  const entries = useMemo<LabEntry[]>(() => {
    const base = new Date();
    base.setHours(12, 0, 0, 0); // noon-anchor so Day-of-month math never rolls over a DST edge
    const list: LabEntry[] = [];
    for (let i = 0; i < COUNT; i++) {
      const date = new Date(base.getTime());
      date.setDate(base.getDate() + startOffset + i);
      const lvl = getPersonalLevel(token, date);
      list.push({
        key: date.toISOString().slice(0, 10),
        label: fmtDate(date),
        seed: lvl.seed,
        genre: lvl.genre,
        bpm: lvl.bpm,
        steps: lvl.steps,
        sounds: lvl.sounds,
        pattern: generateDailyPattern(lvl.seed, lvl.genre, lvl.steps, lvl.sounds),
        melody: makeMelody(lvl.genre, lvl.steps, lvl.seed),
        fresh: lvl.sounds.filter((id) => !CLASSIC.has(id)),
        fx: lvl.sounds.filter(isSpiceFx),
      });
    }
    return list;
  }, [startOffset, token]);

  const stop = useCallback(() => {
    seqRef.current?.stop();
    setPlaying(false);
    setPlayingKey(null);
    setPlayhead(-1);
  }, []);

  const play = useCallback(
    async (i: number) => {
      const e = entries[i];
      if (!e) return;
      await audioEngine.resume();
      seqRef.current?.stop();
      setSelected(i);
      setPlaying(true);
      setPlayingKey(e.key);
      seqRef.current?.start(e.pattern, e.steps, e.bpm, {
        loop: true,
        onStep: setPlayhead,
        melody: e.melody,
      });
    },
    [entries]
  );

  // Shifting the window resets the cursor and silences the old loop.
  useEffect(() => {
    stop();
    setSelected(0);
  }, [startOffset, stop]);

  useEffect(() => () => seqRef.current?.stop(), []);
  // iOS lock/unlock: resync the look-ahead scheduler when audio wakes.
  useEffect(() => {
    const onWake = () => seqRef.current?.resyncClock();
    window.addEventListener(AUDIO_WAKE_EVENT, onWake);
    return () => window.removeEventListener(AUDIO_WAKE_EVENT, onWake);
  }, []);

  const auditionSound = useCallback((sound: SoundId) => {
    void audioEngine.preview(sound);
  }, []);

  const current = entries[selected];
  const currentLive = playing && playingKey === current?.key;

  const step = (delta: number) => {
    const next = Math.min(entries.length - 1, Math.max(0, selected + delta));
    if (next === selected) return;
    if (playing) void play(next);
    else setSelected(next);
  };

  return (
    <>
      <Header mode="personallab" onHome={onHome} />
      <main className="stage">
        <div className="build-prompt">
          <b>Personal lab.</b>
          <span>
            Dev only — {COUNT} upcoming personal challenges for this device,
            generated exactly as shipped. Click one to hear it. <b>✦</b> = spice
            FX, <b>＋</b> = new voice.
          </span>
        </div>

        {current && (
          <div className="panel">
            <div className="panel__head">
              <span className="label">
                {current.label} · {current.genre} · {current.bpm} BPM
              </span>
              <div className="transport" style={{ margin: 0 }}>
                <button
                  type="button"
                  className="btn btn--ghost"
                  onClick={() => (currentLive ? stop() : void play(selected))}
                >
                  {currentLive ? (
                    <>
                      <EqIcon bpm={current.bpm} /> Stop
                    </>
                  ) : (
                    "▶ Play"
                  )}
                </button>
              </div>
            </div>

            <div
              style={{
                display: "flex",
                flexWrap: "wrap",
                gap: "0.4rem",
                marginBottom: "0.6rem",
              }}
            >
              {current.sounds.map((id) => {
                const s = SOUNDS[id];
                const fx = isSpiceFx(id);
                const fresh = !CLASSIC.has(id);
                return (
                  <span
                    key={id}
                    className="tag"
                    style={{ borderColor: `var(${s.colorVar})` }}
                  >
                    <i
                      style={{
                        display: "inline-block",
                        width: 8,
                        height: 8,
                        borderRadius: 2,
                        background: `var(${s.colorVar})`,
                        marginRight: 6,
                        verticalAlign: "middle",
                      }}
                    />
                    {s.label}
                    {fx ? " ✦" : fresh ? " ＋" : ""}
                  </span>
                );
              })}
            </div>

            <GridWrap>
              <Grid
                sounds={current.sounds}
                pattern={current.pattern}
                steps={current.steps}
                playhead={currentLive ? playhead : -1}
                onSoundPreview={auditionSound}
                readOnly
              />
            </GridWrap>

            <div
              className="transport"
              style={{ justifyContent: "space-between" }}
            >
              <button
                type="button"
                className="btn btn--sm btn--ghost"
                onClick={() => step(-1)}
                disabled={selected === 0}
              >
                ◀ Prev
              </button>
              <span className="label">
                {selected + 1} / {entries.length}
                {startOffset ? ` (+${startOffset}d)` : ""}
              </span>
              <button
                type="button"
                className="btn btn--sm btn--ghost"
                onClick={() => step(1)}
                disabled={selected === entries.length - 1}
              >
                Next ▶
              </button>
            </div>
          </div>
        )}

        <div className="panel">
          <div className="panel__head">
            <span className="label">Upcoming personals</span>
            <div className="transport" style={{ margin: 0 }}>
              <button
                type="button"
                className="btn btn--sm btn--ghost"
                onClick={() => setStartOffset((o) => Math.max(0, o - COUNT))}
                disabled={startOffset === 0}
              >
                ◀ Earlier
              </button>
              <button
                type="button"
                className="btn btn--sm btn--ghost"
                onClick={() => setStartOffset((o) => o + COUNT)}
              >
                Later ▶
              </button>
            </div>
          </div>
          <ol
            style={{
              listStyle: "none",
              margin: 0,
              padding: 0,
              display: "grid",
              gap: 2,
            }}
          >
            {entries.map((e, i) => {
              const active = i === selected;
              const isLive = playing && playingKey === e.key;
              return (
                <li key={e.key}>
                  <button
                    type="button"
                    onClick={() => void play(i)}
                    aria-current={active}
                    style={{
                      width: "100%",
                      textAlign: "left",
                      cursor: "pointer",
                      display: "flex",
                      alignItems: "center",
                      gap: "0.5rem",
                      padding: "0.35rem 0.5rem",
                      borderRadius: 6,
                      border: active
                        ? "1px solid currentColor"
                        : "1px solid transparent",
                      background: active ? "var(--paper-2)" : "transparent",
                      font: "inherit",
                      color: "inherit",
                    }}
                  >
                    <span style={{ width: 12, flex: "0 0 auto" }}>
                      {isLive ? "●" : ""}
                    </span>
                    <b style={{ flex: "0 0 auto", minWidth: 104 }}>{e.label}</b>
                    <span
                      className="label"
                      style={{ flex: "0 0 auto", minWidth: 60 }}
                    >
                      {e.genre}
                    </span>
                    <span
                      className="label"
                      style={{ flex: "0 0 auto", minWidth: 56 }}
                    >
                      {e.bpm} BPM
                    </span>
                    <span
                      style={{
                        flex: 1,
                        display: "flex",
                        flexWrap: "wrap",
                        gap: 3,
                      }}
                    >
                      {e.sounds.map((id) => (
                        <i
                          key={id}
                          title={SOUNDS[id].label}
                          style={{
                            width: 9,
                            height: 9,
                            borderRadius: 2,
                            background: `var(${SOUNDS[id].colorVar})`,
                            outline: isSpiceFx(id)
                              ? "1px solid currentColor"
                              : "none",
                          }}
                        />
                      ))}
                    </span>
                    {e.fx.length > 0 && <span className="tag">✦ FX</span>}
                    {e.fresh.length > 0 && (
                      <span className="label">＋{e.fresh.length}</span>
                    )}
                  </button>
                </li>
              );
            })}
          </ol>
        </div>
      </main>
    </>
  );
}
