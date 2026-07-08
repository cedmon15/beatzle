import type { MouseEvent } from "react";
import type { PhoneGridLayout } from "../hooks/usePhoneGridLayout";

// Phone build-row toggle — horizontal scroll vs 8+8 stacked rows.

interface GridLayoutToggleProps {
  mode: PhoneGridLayout;
  onToggle: () => void;
  className?: string;
  /** L1 how-to tour: show scroll lit and ignore taps. */
  locked?: boolean;
}

function ScrollIcon({ className }: { className?: string }) {
  return (
    <svg
      className={className}
      viewBox="0 0 32 32"
      role="img"
      aria-hidden="true"
      xmlns="http://www.w3.org/2000/svg"
    >
      <rect x="4" y="12" width="24" height="8" rx="1.5" fill="var(--ink)" />
      <path
        fill="var(--ink)"
        d="M22 16l4-3v6l-4-3zm-14 0l-4-3v6l4-3z"
        opacity="0.55"
      />
    </svg>
  );
}

function StackedIcon({ className }: { className?: string }) {
  return (
    <svg
      className={className}
      viewBox="0 0 32 32"
      role="img"
      aria-hidden="true"
      xmlns="http://www.w3.org/2000/svg"
    >
      <rect x="4" y="7" width="24" height="7" rx="1.5" fill="var(--ink)" />
      <rect x="4" y="18" width="24" height="7" rx="1.5" fill="var(--ink)" />
    </svg>
  );
}

export function GridLayoutToggle({ mode, onToggle, className, locked = false }: GridLayoutToggleProps) {
  const isScroll = locked || mode === "scroll";
  const handleClick = (e: MouseEvent<HTMLButtonElement>) => {
    if (locked) return;
    onToggle();
    // Drop focus after tap so the accent ring does not look "stuck" on phone.
    e.currentTarget.blur();
  };
  return (
    <button
      type="button"
      className={`grid-layout-btn${isScroll ? " grid-layout-btn--scroll" : ""}${className ? ` ${className}` : ""}`}
      data-tour="grid-layout-toggle"
      aria-pressed={isScroll}
      aria-disabled={locked || undefined}
      disabled={locked}
      aria-label={
        locked
          ? "Horizontal grid (locked during tutorial)"
          : isScroll
            ? "Horizontal grid. Tap for stacked rows."
            : "Stacked grid. Tap for horizontal scroll."
      }
      title={locked ? "Horizontal scroll (tutorial)" : isScroll ? "Horizontal scroll" : "Stacked rows"}
      onClick={handleClick}
    >
      {isScroll ? (
        <ScrollIcon className="grid-layout-btn__icon" />
      ) : (
        <StackedIcon className="grid-layout-btn__icon" />
      )}
    </button>
  );
}
