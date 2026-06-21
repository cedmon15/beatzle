import type { ShapeKind } from "../types";

// Renders a sound's visual identity as an SVG. The shape/color mapping is the
// game's whole "non-technical UI" idea (a Boom is a Blue Circle, etc.), so this
// component is reused everywhere a sound appears: grid cells, palette chips, and
// the result preview. `color` is resolved by the caller from the sound's
// colorVar CSS token.

interface ShapeProps {
  kind: ShapeKind;
  color: string;
  className?: string;
}

export function Shape({ kind, color, className }: ShapeProps) {
  // Hard ink outline, flat fill, no glow/drop-shadow - reads as a bold Bauhaus
  // glyph rather than the typical soft "AI" icon.
  const common = {
    fill: color,
    stroke: "var(--ink)",
    strokeWidth: 6,
    strokeLinejoin: "round" as const,
  };
  return (
    <svg
      className={className}
      viewBox="0 0 100 100"
      role="img"
      aria-hidden="true"
    >
      {kind === "circle" && <circle cx="50" cy="50" r="40" {...common} />}
      {kind === "square" && (
        <rect x="14" y="14" width="72" height="72" rx="12" {...common} />
      )}
      {kind === "triangle" && (
        <polygon points="50,12 90,84 10,84" {...common} />
      )}
      {kind === "diamond" && (
        <polygon points="50,8 88,50 50,92 12,50" {...common} />
      )}
      {kind === "hexagon" && (
        <polygon points="50,10 88,30 88,70 50,90 12,70 12,30" {...common} />
      )}
      {kind === "star" && (
        <polygon
          points="50,8 61,38 93,38 67,58 77,90 50,70 23,90 33,58 7,38 39,38"
          {...common}
        />
      )}
      {kind === "cross" && (
        <polygon
          points="34,10 66,10 66,34 90,34 90,66 66,66 66,90 34,90 34,66 10,66 10,34 34,34"
          {...common}
        />
      )}
      {kind === "pentagon" && (
        <polygon points="50,8 90,38 74,86 26,86 10,38" {...common} />
      )}
      {kind === "chevron" && (
        <polygon
          points="50,12 90,44 90,70 50,38 10,70 10,44"
          {...common}
        />
      )}
      {kind === "burst" && (
        <polygon
          points="50,6 60,32 86,18 70,42 94,50 70,58 86,82 60,68 50,94 40,68 14,82 30,58 6,50 30,42 14,18 40,32"
          {...common}
        />
      )}
      {kind === "heart" && (
        <path
          d="M50 86 C18 62 12 40 28 26 C40 16 50 28 50 36 C50 28 60 16 72 26 C88 40 82 62 50 86 Z"
          {...common}
        />
      )}
      {kind === "flower" && (
        <path
          d="M50 12 C62 12 66 28 58 38 C70 30 86 36 86 50 C86 64 70 70 58 62 C66 72 62 88 50 88 C38 88 34 72 42 62 C30 70 14 64 14 50 C14 36 30 30 42 38 C34 28 38 12 50 12 Z"
          {...common}
        />
      )}
      {/* Cymbal annulus for the Ride: a thick ring (filled outer, hollow centre). */}
      {kind === "ring" && (
        <path
          d="M50 12 A38 38 0 1 0 50 88 A38 38 0 1 0 50 12 Z M50 34 A16 16 0 1 1 50 66 A16 16 0 1 1 50 34 Z"
          fillRule="evenodd"
          {...common}
        />
      )}
      {/* Woodblock pill for the Clave: a stubby rounded bar. */}
      {kind === "bar" && (
        <rect x="12" y="34" width="76" height="32" rx="16" {...common} />
      )}
      {/* Heavy octagon for the Sub: a solid, weighty low-end glyph. */}
      {kind === "octagon" && (
        <polygon
          points="32,10 68,10 90,32 90,68 68,90 32,90 10,68 10,32"
          {...common}
        />
      )}
      {/* Drum-head semicircle for the Conga: flat base, rounded top. */}
      {kind === "semicircle" && (
        <path d="M12 66 A38 38 0 0 1 88 66 Z" {...common} />
      )}
      {/* Lightning bolt for the Lead: a zappy synth-lead glyph. */}
      {kind === "bolt" && (
        <polygon
          points="60,6 24,56 47,56 40,94 78,40 53,40"
          {...common}
        />
      )}
    </svg>
  );
}
