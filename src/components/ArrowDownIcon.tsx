// Down arrow used inline in the kit correction (Palette): the notice sits directly
// above the chips, so the arrow points at the panel it is talking about.

interface ArrowDownIconProps {
  className?: string;
}

export function ArrowDownIcon({ className }: ArrowDownIconProps) {
  return (
    <svg
      className={className}
      viewBox="0 0 24 24"
      role="img"
      aria-hidden="true"
      xmlns="http://www.w3.org/2000/svg"
    >
      <path
        fill="none"
        stroke="currentColor"
        strokeWidth="3"
        strokeLinecap="round"
        strokeLinejoin="round"
        d="M12 4v15m0 0 6.5-6.5M12 19l-6.5-6.5"
      />
    </svg>
  );
}
