import { useCallback, useEffect, useMemo, useRef } from "react";
import { practiceUnlockedMax } from "../game/dev";

// Practice level picker — lives in the header on desktop; scroll/drag horizontally
// when levels overflow. Active level pops forward (neo-brutalist shadow lift).

interface LevelSelectProps {
  currentLevel: number;
  completedLevels: number[];
  onSelect: (level: number) => void;
}

const DRAG_THRESHOLD_PX = 6;

type DragState = {
  pending: boolean;
  active: boolean;
  moved: boolean;
  startX: number;
  scrollLeft: number;
  pointerId: number;
};

const IDLE_DRAG: DragState = {
  pending: false,
  active: false,
  moved: false,
  startX: 0,
  scrollLeft: 0,
  pointerId: -1,
};

export function LevelSelect({
  currentLevel,
  completedLevels,
  onSelect,
}: LevelSelectProps) {
  const trackRef = useRef<HTMLDivElement>(null);
  const dragRef = useRef<DragState>(IDLE_DRAG);

  const unlockedMax = practiceUnlockedMax(completedLevels);
  const levels = Array.from({ length: unlockedMax }, (_, i) => i + 1);
  const completedSet = useMemo(() => new Set(completedLevels), [completedLevels]);

  const scrollToLevel = useCallback((level: number, behavior: ScrollBehavior = "smooth") => {
    const track = trackRef.current;
    if (!track) return;
    // Centered flex row: no scroll range until chips overflow the track.
    if (track.scrollWidth <= track.clientWidth + 1) {
      track.scrollLeft = 0;
      return;
    }
    const chip = track.querySelector<HTMLElement>(`[data-level="${level}"]`);
    if (!chip) return;
    const trackRect = track.getBoundingClientRect();
    const chipRect = chip.getBoundingClientRect();
    const targetLeft =
      track.scrollLeft +
      (chipRect.left - trackRect.left) -
      (trackRect.width - chipRect.width) / 2;
    track.scrollTo({ left: targetLeft, behavior });
  }, []);

  useEffect(() => {
    scrollToLevel(currentLevel);
  }, [currentLevel, unlockedMax, scrollToLevel]);

  // Header track: center chips when they all fit; switch to flex-start once they overflow.
  useEffect(() => {
    const track = trackRef.current;
    if (!track) return;

    const syncOverflow = () => {
      const overflows = track.scrollWidth > track.clientWidth + 1;
      track.classList.toggle("level-select__track--overflow", overflows);
    };

    syncOverflow();
    const ro = new ResizeObserver(syncOverflow);
    ro.observe(track);
    return () => ro.disconnect();
  }, [unlockedMax]);

  useEffect(() => {
    const track = trackRef.current;
    if (!track) return;

    const endDrag = (e: PointerEvent) => {
      const d = dragRef.current;
      if (!d.pending && !d.active) return;
      if (e.pointerId !== d.pointerId) return;

      const wasDrag = d.active && d.moved;
      if (d.active) {
        track.releasePointerCapture(e.pointerId);
        track.classList.remove("level-select__track--dragging");
      }
      dragRef.current = IDLE_DRAG;

      window.removeEventListener("pointermove", onPointerMove);
      window.removeEventListener("pointerup", endDrag);
      window.removeEventListener("pointercancel", endDrag);

      if (wasDrag) {
        const blockClick = (ev: MouseEvent) => {
          ev.preventDefault();
          ev.stopImmediatePropagation();
        };
        track.addEventListener("click", blockClick, { capture: true, once: true });
      }
    };

    const onPointerMove = (e: PointerEvent) => {
      const d = dragRef.current;
      if (!d.pending && !d.active) return;
      if (e.pointerId !== d.pointerId) return;

      const dx = e.clientX - d.startX;
      if (!d.active && Math.abs(dx) > DRAG_THRESHOLD_PX) {
        d.active = true;
        d.moved = true;
        track.setPointerCapture(e.pointerId);
        track.classList.add("level-select__track--dragging");
      }
      if (d.active) {
        track.scrollLeft = d.scrollLeft - dx;
      }
    };

    const onPointerDown = (e: PointerEvent) => {
      if (e.button !== 0) return;
      dragRef.current = {
        pending: true,
        active: false,
        moved: false,
        startX: e.clientX,
        scrollLeft: track.scrollLeft,
        pointerId: e.pointerId,
      };
      // Defer capture until the pointer moves — immediate capture steals button clicks.
      window.addEventListener("pointermove", onPointerMove);
      window.addEventListener("pointerup", endDrag);
      window.addEventListener("pointercancel", endDrag);
    };

    track.addEventListener("pointerdown", onPointerDown);
    return () => {
      track.removeEventListener("pointerdown", onPointerDown);
      window.removeEventListener("pointermove", onPointerMove);
      window.removeEventListener("pointerup", endDrag);
      window.removeEventListener("pointercancel", endDrag);
    };
  }, [unlockedMax]);

  const handleSelect = useCallback(
    (n: number) => {
      onSelect(n);
    },
    [onSelect]
  );

  if (unlockedMax < 1) return null;

  return (
    <nav className="level-select header__levels" aria-label="Practice levels">
      <div className="level-select__track" ref={trackRef}>
        {levels.map((n) => {
          const isCurrent = n === currentLevel;
          const isCompleted = completedSet.has(n);
          const classNames = [
            "level-select__item",
            isCompleted ? "level-select__item--completed" : "",
            isCurrent ? "level-select__item--current" : "",
          ]
            .filter(Boolean)
            .join(" ");

          return (
            <button
              key={n}
              type="button"
              className={classNames}
              data-level={n}
              aria-label={`Level ${n}${isCompleted ? ", completed" : ""}`}
              aria-current={isCurrent ? "true" : undefined}
              onClick={() => handleSelect(n)}
            >
              {isCompleted ? (
                <span className="level-select__check" aria-hidden="true">
                  ✓
                </span>
              ) : null}
              <span className="level-select__num">{n}</span>
            </button>
          );
        })}
      </div>
    </nav>
  );
}
