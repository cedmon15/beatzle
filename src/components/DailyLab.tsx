import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import type { Genre, Pattern, SoundId } from "../types";
import { audioEngine, AUDIO_WAKE_EVENT } from "../audio/AudioEngine";
import { Sequencer } from "../audio/Sequencer";
import { getDailyLevel } from "../game/levels";
import { generateDailyPattern, isSpiceFx } from "../game/generator";
import { makeMelody } from "../game/melody";
import { SOUNDS } from "../game/sounds";
import { SINGLE_PLAYER_SOUND_IDS } from "../game/soundIds";
import { Grid } from "./Grid";
import { GridWrap } from "./GridWrap";
import { Header } from "./Header";
import { EqIcon } from "./EqIcon";

// Dev-only daily-beat sampler (mode === "dailylab"). Generates the next N days'
// dailies through the exact shipping path — getDailyLevel (genre rotation +
// same-role reskin + Friday spice FX) then generateDailyPattern + makeMelody — and
// plays each one through the same Sequencer/voices the puzzle uses, so what you
// hear here is bit-for-bit what players will get. Lets us audition a wide sample at once to
// judge how fresh/good the rotation sounds. Vite strips the Home entry and the
// route in production; this file never ships as a reachable screen.

const COUNT = 100;
const VOTES_ROUTE = "/__daily-lab/votes";
// Voices in the original single-player catalog; everything else is a "fresh"
// multiplayer-expansion voice pulled in by the daily reskin.
const CLASSIC = new Set<SoundId>(SINGLE_PLAYER_SOUND_IDS);

type DailyVote = "good" | "meh" | "bad";

interface DailyVoteRecord {
  date: string;
  vote: DailyVote;
  seed: number;
  genre: Genre;
  bpm: number;
  steps: number;
  sounds: SoundId[];
  fresh: SoundId[];
  /** Free-text why — especially useful for meh/bad when iterating the generator. */
  note?: string;
}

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
  fresh: SoundId[]; // non-classic voices swapped in by the reskin
  fx: SoundId[]; // spice fills/builds in this kit (Fri always, Thu sometimes)
}

const fmtDate = (d: Date) =>
  d.toLocaleDateString(undefined, {
    weekday: "short",
    month: "short",
    day: "numeric",
  });

interface DailyLabProps {
  onHome: () => void;
}

export function DailyLab({ onHome }: DailyLabProps) {
  const seqRef = useRef<Sequencer>();
  if (!seqRef.current) seqRef.current = new Sequencer();

  // Batch 7: open on the first fully un-voted window. Batches 1–6 covered
  // offsets 0..499, so COUNT*5 (offset 500 ≈ 2027-11-29) is the first all-fresh
  // day. Earlier/Later still let you page back to already-rated windows.
  const [startOffset, setStartOffset] = useState(COUNT * 5);
  const [selected, setSelected] = useState(0);
  const [playing, setPlaying] = useState(false);
  const [playingKey, setPlayingKey] = useState<string | null>(null);
  const [playhead, setPlayhead] = useState(-1);
  const [votes, setVotes] = useState<Record<string, DailyVoteRecord>>({});
  const [noteDraft, setNoteDraft] = useState("");
  const [savingVoteFor, setSavingVoteFor] = useState<string | null>(null);
  const [voteError, setVoteError] = useState<string | null>(null);

  // Build the COUNT-day window off today (+ startOffset). Uses the real shipping
  // generators so the sample is exactly what daily players will hear.
  const entries = useMemo<LabEntry[]>(() => {
    const base = new Date();
    base.setHours(12, 0, 0, 0); // noon-anchor so Day-of-month math never rolls over a DST edge
    const list: LabEntry[] = [];
    for (let i = 0; i < COUNT; i++) {
      const date = new Date(base.getTime());
      date.setDate(base.getDate() + startOffset + i);
      const lvl = getDailyLevel(date);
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
  }, [startOffset]);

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

  // Keep the note box in sync when flipping days or when a prior vote loads.
  useEffect(() => {
    const key = entries[selected]?.key;
    setNoteDraft(key ? (votes[key]?.note ?? "") : "");
  }, [selected, entries, votes]);

  // Tidy up if the screen unmounts mid-loop.
  useEffect(() => () => seqRef.current?.stop(), []);
  // iOS lock/unlock: resync the look-ahead scheduler when audio wakes.
  useEffect(() => {
    const onWake = () => seqRef.current?.resyncClock();
    window.addEventListener(AUDIO_WAKE_EVENT, onWake);
    return () => window.removeEventListener(AUDIO_WAKE_EVENT, onWake);
  }, []);

  // Daily Lab is dev-only; its Vite middleware reloads prior ratings so each
  // date has one durable vote even when the browser or sample window changes.
  useEffect(() => {
    let cancelled = false;
    void fetch(VOTES_ROUTE)
      .then(async (response) => {
        if (!response.ok) throw new Error(`Vote store returned ${response.status}`);
        return (await response.json()) as DailyVoteRecord[];
      })
      .then((records) => {
        if (cancelled) return;
        setVotes(
          Object.fromEntries(records.map((record) => [record.date, record]))
        );
      })
      .catch((error: unknown) => {
        if (!cancelled) setVoteError(`Could not load votes: ${String(error)}`);
      });
    return () => {
      cancelled = true;
    };
  }, []);

  const auditionSound = useCallback((sound: SoundId) => {
    void audioEngine.preview(sound);
  }, []);

  const current = entries[selected];
  const currentLive = playing && playingKey === current?.key;

  const saveVote = useCallback(
    async (vote: DailyVote, note = noteDraft) => {
      if (!current) return;
      const trimmed = note.trim();
      const record: DailyVoteRecord = {
        date: current.key,
        vote,
        seed: current.seed,
        genre: current.genre,
        bpm: current.bpm,
        steps: current.steps,
        sounds: current.sounds,
        fresh: current.fresh,
        ...(trimmed ? { note: trimmed } : {}),
      };
      setSavingVoteFor(current.key);
      setVoteError(null);
      try {
        const response = await fetch(VOTES_ROUTE, {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify(record),
        });
        if (!response.ok) {
          const detail = (await response.json().catch(() => null)) as {
            error?: string;
          } | null;
          throw new Error(detail?.error ?? `Vote store returned ${response.status}`);
        }
        const saved = (await response.json()) as DailyVoteRecord;
        setVotes((existing) => ({ ...existing, [saved.date]: saved }));
      } catch (error) {
        setVoteError(`Could not save vote: ${String(error)}`);
      } finally {
        setSavingVoteFor(null);
      }
    },
    [current, noteDraft]
  );

  const step = (delta: number) => {
    const next = Math.min(entries.length - 1, Math.max(0, selected + delta));
    if (next === selected) return;
    if (playing) void play(next);
    else setSelected(next);
  };

  return (
    <>
      <Header mode="dailylab" onHome={onHome} />
      <main className="stage">
        <div className="build-prompt">
          <b>Daily lab.</b>
          <span>
            Dev only — {COUNT} upcoming dailies, generated exactly as shipped.
            Click one to hear it. <b>✦</b> = spice FX, <b>＋</b> = new voice.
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

            <div
              className="transport"
              style={{
                justifyContent: "flex-start",
                margin: "0 0 0.45rem",
                flexWrap: "wrap",
              }}
            >
              <span className="label">Rate this daily:</span>
              {(["good", "meh", "bad"] as const).map((vote) => {
                const selectedVote = votes[current.key]?.vote === vote;
                return (
                  <button
                    key={vote}
                    type="button"
                    className={`btn btn--sm${
                      selectedVote ? " btn--primary" : " btn--ghost"
                    }`}
                    aria-pressed={selectedVote}
                    disabled={savingVoteFor === current.key}
                    onClick={() => void saveVote(vote)}
                  >
                    {vote[0].toUpperCase() + vote.slice(1)}
                  </button>
                );
              })}
              {savingVoteFor === current.key && (
                <span className="label">Saving…</span>
              )}
              {voteError && (
                <span role="alert" className="label">
                  {voteError}
                </span>
              )}
            </div>

            <label
              className="label"
              style={{ display: "block", marginBottom: "0.75rem" }}
            >
              What&apos;s wrong / notes
              <textarea
                value={noteDraft}
                rows={2}
                placeholder="e.g. hats too busy, kick clashes with clap, empty-sounding…"
                disabled={savingVoteFor === current.key}
                onChange={(e) => setNoteDraft(e.target.value)}
                // Re-save with the same rating when a note is edited after voting.
                onBlur={() => {
                  const existing = votes[current.key];
                  if (!existing) return;
                  const trimmed = noteDraft.trim();
                  if ((existing.note ?? "") === trimmed) return;
                  void saveVote(existing.vote, noteDraft);
                }}
                style={{
                  display: "block",
                  width: "100%",
                  marginTop: "0.35rem",
                  resize: "vertical",
                  font: "inherit",
                  padding: "0.45rem 0.55rem",
                  borderRadius: 6,
                  border: "1px solid currentColor",
                  background: "var(--paper-2)",
                  color: "inherit",
                }}
              />
            </label>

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
            <span className="label">Upcoming dailies</span>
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
                    {votes[e.key] && (
                      <span className="label">{votes[e.key].vote}</span>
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
