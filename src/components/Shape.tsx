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

      {/* ---- Versus-expansion shapes (one per versus-only sound). ---- */}
      {/* Egg (Thud): a tall rounded oval. */}
      {kind === "egg" && <ellipse cx="50" cy="54" rx="28" ry="40" {...common} />}
      {/* Trapezoid (Snap). */}
      {kind === "trapezoid" && (
        <polygon points="24,28 76,28 92,82 8,82" {...common} />
      )}
      {/* Wave (Brush): a filled squiggle band. */}
      {kind === "wave" && (
        <path
          d="M8 42 Q29 22 50 42 T92 42 L92 60 Q71 80 50 60 T8 60 Z"
          {...common}
        />
      )}
      {/* Quatrefoil (Smack): four rounded lobes. */}
      {kind === "quatrefoil" && (
        <path
          d="M50 12 A18 18 0 0 1 68 30 A18 18 0 0 1 88 50 A18 18 0 0 1 68 70 A18 18 0 0 1 50 88 A18 18 0 0 1 32 70 A18 18 0 0 1 12 50 A18 18 0 0 1 32 30 A18 18 0 0 1 50 12 Z"
          {...common}
        />
      )}
      {/* Kite (Sizzle): a long diamond, narrower at the bottom. */}
      {kind === "kite" && (
        <polygon points="50,8 82,40 50,92 18,40" {...common} />
      )}
      {/* Capsule (Maraca): an upright pill. */}
      {kind === "capsule" && (
        <rect x="34" y="10" width="32" height="80" rx="16" {...common} />
      )}
      {/* Sun with rays (Jingle/tambourine). */}
      {kind === "sunrays" && (
        <polygon
          points="95,50 78.6,61.9 81.8,81.8 61.9,78.6 50,95 38.1,78.6 18.2,81.8 21.4,61.9 5,50 21.4,38.1 18.2,18.2 38.1,21.4 50,5 61.9,21.4 81.8,18.2 78.6,38.1"
          {...common}
        />
      )}
      {/* Droplet (Splash): a teardrop pointing up. */}
      {kind === "droplet" && (
        <path
          d="M50 10 C66 38 76 54 76 64 A26 26 0 1 1 24 64 C24 54 34 38 50 10 Z"
          {...common}
        />
      )}
      {/* Swirl/comma (Sweep/cabasa). */}
      {kind === "spiral" && (
        <path
          d="M64 16 A24 24 0 1 0 44 58 C48 72 40 82 28 88 C46 82 58 72 64 58 Z"
          {...common}
        />
      )}
      {/* Shield (Cowbell). */}
      {kind === "shield" && (
        <path
          d="M50 10 L86 22 L86 52 C86 74 68 86 50 90 C32 86 14 74 14 52 L14 22 Z"
          {...common}
        />
      )}
      {/* Arch (Bongo): a rounded archway. */}
      {kind === "arch" && (
        <path d="M18 90 L18 46 A32 32 0 0 1 82 46 L82 90 Z" {...common} />
      )}
      {/* Lens/vesica (Tabla): a pointed oval. */}
      {kind === "lens" && (
        <path
          d="M50 12 C72 30 72 70 50 88 C28 70 28 30 50 12 Z"
          {...common}
        />
      )}
      {/* Parallelogram (Block). */}
      {kind === "parallelogram" && (
        <polygon points="30,24 90,24 70,80 10,80" {...common} />
      )}
      {/* Gear/cog (Clank): a toothed ring with a punched centre. */}
      {kind === "gear" && (
        <>
          <polygon
            points="95,50 85.1,64.5 81.8,81.8 64.5,85.1 50,95 35.5,85.1 18.2,81.8 14.9,64.5 5,50 14.9,35.5 18.2,18.2 35.5,14.9 50,5 64.5,14.9 81.8,18.2 85.1,35.5"
            {...common}
          />
          <circle cx="50" cy="50" r="13" fill="var(--paper)" stroke="var(--ink)" strokeWidth={6} />
        </>
      )}
      {/* Hourglass (China): two triangles meeting at the centre. */}
      {kind === "hourglass" && (
        <polygon points="16,12 84,12 50,50 84,88 16,88 50,50" {...common} />
      )}
      {/* Crescent (Gong): a carved moon. */}
      {kind === "crescent" && (
        <path
          d="M60 12 A40 40 0 1 0 60 88 A32 32 0 1 1 60 12 Z"
          {...common}
        />
      )}
      {/* Pinwheel (Bell): four curved blades from the centre. */}
      {kind === "pinwheel" && (
        <path
          d="M50 50 L50 12 C68 14 68 34 50 50 L88 50 C86 68 66 68 50 50 L50 88 C32 86 32 66 50 50 L12 50 C14 32 34 32 50 50 Z"
          {...common}
        />
      )}
      {/* Blob (Growl/reese): a symmetric gooey mass — six rounded lobes around a
          centre, smoothed through midpoints so it looks intentional rather than a
          lopsided splat. */}
      {kind === "blob" && (
        <path
          d="M83.9 42 Q90 50 83.9 58 Q77.7 66 73.9 75.3 Q70 84.6 60 83.3 Q50 82 40 83.3 Q30 84.6 26.2 75.3 Q22.3 66 16.2 58 Q10 50 16.2 42 Q22.3 34 26.2 24.7 Q30 15.4 40 16.7 Q50 18 60 16.7 Q70 15.4 73.9 24.7 Q77.7 34 83.9 42 Z"
          {...common}
        />
      )}
      {/* Spade (Keys). */}
      {kind === "spade" && (
        <path
          d="M50 12 C50 12 84 40 84 60 A15 15 0 0 1 55 66 C56 78 60 84 68 88 L32 88 C40 84 44 78 45 66 A15 15 0 0 1 16 60 C16 40 50 12 50 12 Z"
          {...common}
        />
      )}
      {/* Club (Organ): a three-lobe clover with a stem. */}
      {kind === "club" && (
        <path
          d="M50 18 A18 18 0 0 1 74 70 A18 18 0 0 1 26 70 A18 18 0 0 1 50 18 Z M45 58 L55 58 L58 90 L42 90 Z"
          {...common}
        />
      )}
      {/* Wedge (Arp): an upward block arrow. */}
      {kind === "wedge" && (
        <polygon
          points="50,10 86,50 66,50 66,90 34,90 34,50 14,50"
          {...common}
        />
      )}
      {/* Ribbon/bookmark (Chime): a notched banner. */}
      {kind === "ribbon" && (
        <polygon points="22,12 78,12 78,90 50,70 22,90" {...common} />
      )}
      {/* Flash/sparkle (Zap): a four-point twinkle. */}
      {kind === "flash" && (
        <path
          d="M50 8 C54 34 66 46 92 50 C66 54 54 66 50 92 C46 66 34 54 8 50 C34 46 46 34 50 8 Z"
          {...common}
        />
      )}
      {/* Funnel (Downer): inverted wedge — energy falling. */}
      {kind === "funnel" && (
        <polygon
          points="14,12 86,12 66,50 66,90 34,90 34,50"
          {...common}
        />
      )}
      {/* Blade (Rev hat): a slanted diamond tip. */}
      {kind === "blade" && (
        <polygon points="18,70 50,10 82,70 62,90 38,90" {...common} />
      )}
      {/* Crosshair (Impact): a clean target reticle — annular ring, four radial
          ticks outside it, and a punched centre dot. Replaces the old cluttered
          circle+plus overlay while keeping the same fill colour. */}
      {kind === "crosshair" && (
        <>
          {/* Four ticks radiating from the ring toward each edge. */}
          <rect x="45" y="6" width="10" height="18" {...common} />
          <rect x="45" y="76" width="10" height="18" {...common} />
          <rect x="6" y="45" width="18" height="10" {...common} />
          <rect x="76" y="45" width="18" height="10" {...common} />
          {/* Ring (annulus): filled outer disc with a hollow centre. */}
          <path
            d="M50 22 A28 28 0 1 0 50 78 A28 28 0 1 0 50 22 Z M50 38 A12 12 0 1 1 50 62 A12 12 0 1 1 50 38 Z"
            fillRule="evenodd"
            {...common}
          />
          {/* Centre dot inside the ring's hollow. */}
          <circle cx="50" cy="50" r="6" {...common} />
        </>
      )}
      {/* Slash (Whoosh): a thick diagonal band. */}
      {kind === "slash" && (
        <polygon points="68,10 88,22 32,90 12,78" {...common} />
      )}
      {/* Well (Sub drop): deep ring with a pooled centre. */}
      {kind === "well" && (
        <>
          <circle cx="50" cy="50" r="38" {...common} />
          <circle cx="50" cy="50" r="14" fill="var(--paper)" stroke="var(--ink)" strokeWidth={6} />
        </>
      )}
      {/* Steps (Hat fill): ascending stair blocks. */}
      {kind === "steps" && (
        <polygon
          points="12,78 12,90 88,90 88,30 68,30 68,50 48,50 48,66 28,66 28,78"
          {...common}
        />
      )}
      {/* Haze: soft cloud of overlapping lobes (the long air-bed voice). */}
      {kind === "haze" && (
        <path
          d="M28 58 A18 18 0 0 1 50 38 A20 20 0 0 1 78 52 A16 16 0 0 1 72 78 L28 78 A16 16 0 0 1 28 58 Z"
          {...common}
        />
      )}
      {/* Ladder (Tom run): two rails with rungs as stacked bars. */}
      {kind === "ladder" && (
        <polygon
          points="26,12 40,12 40,36 60,36 60,12 74,12 74,88 60,88 60,64 40,64 40,88 26,88 26,64 26,36"
          {...common}
        />
      )}
    </svg>
  );
}
