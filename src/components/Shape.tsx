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
    </svg>
  );
}
