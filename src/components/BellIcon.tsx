// Bell glyph for the first-run "turn your sound on" hint (SoundHint).

interface BellIconProps {
  className?: string;
}

export function BellIcon({ className }: BellIconProps) {
  return (
    <svg
      className={className}
      viewBox="0 0 24 24"
      role="img"
      aria-hidden="true"
      xmlns="http://www.w3.org/2000/svg"
    >
      <path
        fill="currentColor"
        d="M12 2a6 6 0 0 0-6 6v3.6l-1.7 1.7A1 1 0 0 0 5 15h14a1 1 0 0 0 .7-1.7L18 11.6V8a6 6 0 0 0-6-6zm0 20a3 3 0 0 0 3-3H9a3 3 0 0 0 3 3z"
      />
    </svg>
  );
}
