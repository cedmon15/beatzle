import { useCallback, useEffect, useState } from "react";

// Field diagnostic for browser-specific layout bugs that can't be reproduced
// locally (Safari on macOS in particular — Playwright's WebKit matches Chromium
// on this layout at every width, so a real-device report is the only ground
// truth available).
//
// Opt in with the `?diag=1` SEARCH param, not a hash route: it leaves useRoute
// untouched, works on any screen, and — because it changes the URL — forces a
// fresh HTML fetch, so a tester sitting on a cached build can't unknowingly
// report against old CSS. The stylesheet filename is reported for that reason:
// Vite content-hashes it, so it identifies the exact build being looked at.
//
// Deliberately styled with inline styles and no design tokens: if the
// stylesheet is itself the problem, this report still has to be readable.

/** True when the current URL asks for the overlay. */
export function diagRequested(): boolean {
  try {
    return new URLSearchParams(window.location.search).get("diag") !== null;
  } catch {
    return false;
  }
}

function rectOf(sel: string): DOMRect | null {
  const el = document.querySelector(sel);
  if (!el) return null;
  const r = el.getBoundingClientRect();
  return r.width || r.height ? r : null;
}

/** Intersection area in px², or 0 when the two boxes don't meaningfully touch. */
function overlapArea(a: DOMRect | null, b: DOMRect | null): number {
  if (!a || !b) return 0;
  const x = Math.min(a.right, b.right) - Math.max(a.left, b.left);
  const y = Math.min(a.bottom, b.bottom) - Math.max(a.top, b.top);
  return x > 1 && y > 1 ? Math.round(x * y) : 0;
}

function supports(decl: string): string {
  try {
    return CSS.supports(decl) ? "yes" : "NO";
  } catch {
    return "?";
  }
}

/**
 * Rough page-text scale factor. Safari's text-only zoom and its
 * "never use font sizes smaller than…" setting both inflate rendered DOM text
 * while leaving canvas metrics — and the viewport/container units every size
 * cap here is built on — untouched. A ratio meaningfully above 1 means the
 * headline is being drawn larger than any CSS cap predicted.
 */
function textScale(): string {
  try {
    const sample = "MMMMMMMMMMMMMMMMMMMM";
    const span = document.createElement("span");
    span.textContent = sample;
    span.style.cssText =
      "position:absolute;left:-9999px;top:0;font:16px monospace;white-space:pre";
    document.body.appendChild(span);
    const domW = span.getBoundingClientRect().width;
    span.remove();
    const ctx = document.createElement("canvas").getContext("2d");
    if (!ctx || !domW) return "n/a";
    ctx.font = "16px monospace";
    const canvasW = ctx.measureText(sample).width;
    return canvasW ? (domW / canvasW).toFixed(2) : "n/a";
  } catch {
    return "n/a";
  }
}

/** Advance width of the headline string per 1px of font size, in the display font. */
function advanceRatio(family: string): string {
  try {
    const ctx = document.createElement("canvas").getContext("2d");
    if (!ctx) return "n/a";
    ctx.font = `800 100px ${family}`;
    return (ctx.measureText("RECREATE IT.").width / 100).toFixed(3);
  } catch {
    return "n/a";
  }
}

interface Report {
  problems: string[];
  rows: [string, string][];
}

function collect(): Report {
  const titleEl = document.querySelector(".intro__title");
  const cs = titleEl ? getComputedStyle(titleEl) : null;

  const em = rectOf(".intro__title em");
  const copy = rectOf(".intro__copy");
  const kit = rectOf(".home-kit");
  const daily = rectOf(".home-daily");
  const secondary = rectOf(".home-secondary");

  const overKit = overlapArea(em, kit);
  const overDaily = overlapArea(em, daily);
  const overSecondary = overlapArea(em, secondary);
  const pastColumn = em && copy ? Math.round(em.right - copy.right) : 0;
  const hScroll =
    document.documentElement.scrollWidth - document.documentElement.clientWidth;

  const problems: string[] = [];
  if (overKit > 0) problems.push(`headline over kit tiles: ${overKit}px²`);
  if (overDaily > 0) problems.push(`headline over daily card: ${overDaily}px²`);
  if (overSecondary > 0)
    problems.push(`headline over mode cards: ${overSecondary}px²`);
  if (pastColumn > 1) problems.push(`headline past its column: +${pastColumn}px`);
  if (hScroll > 0) problems.push(`page scrolls sideways: +${hScroll}px`);

  // Own bundle first (its content hash identifies the exact build), then a note
  // on whether the Google Fonts sheet made it — a content blocker eating that
  // is one of the few things that changes the headline's measured width.
  const hrefs = Array.from(document.styleSheets).map((s) => s.href ?? "");
  const bundle =
    hrefs
      .map((h) => h.split("?")[0].split("/").pop() ?? "")
      .find((n) => n.endsWith(".css") && n.startsWith("index-")) ?? "inline (dev)";
  const fontsSheet = hrefs.some((h) => h.includes("fonts.googleapis.com"))
    ? "loaded"
    : "BLOCKED/missing";

  const vv = window.visualViewport;

  const rows: [string, string][] = [
    ["build (css file)", bundle],
    ["google fonts sheet", fontsSheet],
    ["url", window.location.href],
    ["userAgent", navigator.userAgent],
    [
      "viewport",
      `${window.innerWidth}x${window.innerHeight} @dpr ${window.devicePixelRatio}`,
    ],
    ["visualViewport scale", vv ? vv.scale.toFixed(2) : "n/a"],
    ["text scale (approx)", textScale()],
    ["supports cqi", supports("font-size: 1cqi")],
    ["supports :has()", supports("selector(:has(*))")],
    ["supports container-type", supports("container-type: inline-size")],
    ["Syne loaded", (() => {
      try {
        return document.fonts.check('800 60px Syne') ? "yes" : "NO";
      } catch {
        return "?";
      }
    })()],
    ["Syne advance ratio", advanceRatio("Syne")],
    ["fallback advance ratio", advanceRatio("system-ui")],
    ["title font-size", cs ? cs.fontSize : "no .intro__title on screen"],
    ["title font-family", cs ? cs.fontFamily : "n/a"],
    ["headline width", em ? `${em.width.toFixed(1)}px` : "n/a"],
    ["column width", copy ? `${copy.width.toFixed(1)}px` : "n/a"],
    ["headline past column", `${pastColumn}px`],
    ["overlap kit / daily / cards", `${overKit} / ${overDaily} / ${overSecondary} px²`],
    ["sideways scroll", `${hScroll}px`],
  ];

  return { problems, rows };
}

export function DiagOverlay() {
  const [report, setReport] = useState<Report | null>(null);

  const refresh = useCallback(() => setReport(collect()), []);

  useEffect(() => {
    refresh();
    // Re-measure once webfonts settle — metrics shift when Syne swaps in.
    let raf = 0;
    const settle = () => {
      raf = requestAnimationFrame(refresh);
    };
    document.fonts?.ready.then(settle).catch(() => undefined);
    const t = window.setTimeout(refresh, 900);
    window.addEventListener("resize", refresh);
    window.addEventListener("orientationchange", refresh);
    return () => {
      window.clearTimeout(t);
      cancelAnimationFrame(raf);
      window.removeEventListener("resize", refresh);
      window.removeEventListener("orientationchange", refresh);
    };
  }, [refresh]);

  if (!report) return null;

  const text = report.rows.map(([k, v]) => `${k}: ${v}`).join("\n");
  const ok = report.problems.length === 0;

  return (
    <div
      style={{
        position: "fixed",
        left: 0,
        right: 0,
        bottom: 0,
        zIndex: 99999,
        maxHeight: "52vh",
        overflowY: "auto",
        background: "#101014",
        color: "#f2f2f2",
        font: "12px/1.45 ui-monospace, Menlo, Consolas, monospace",
        padding: "10px 12px",
        borderTop: "3px solid #ff5b24",
        WebkitTextSizeAdjust: "100%",
      }}
    >
      <div
        style={{
          display: "flex",
          alignItems: "center",
          gap: 10,
          flexWrap: "wrap",
          marginBottom: 8,
        }}
      >
        <strong style={{ fontSize: 13 }}>Beatzle layout diagnostic</strong>
        <button
          onClick={refresh}
          style={{
            font: "inherit",
            color: "#101014",
            background: "#ffc21a",
            border: "none",
            padding: "3px 10px",
            cursor: "pointer",
          }}
        >
          re-measure
        </button>
        <span style={{ opacity: 0.7 }}>screenshot this whole panel</span>
      </div>

      <div
        style={{
          background: ok ? "#123d21" : "#5c1111",
          border: `2px solid ${ok ? "#2ecc71" : "#ff4d4d"}`,
          padding: "7px 9px",
          marginBottom: 9,
          fontWeight: 700,
        }}
      >
        {ok ? (
          "NO OVERLAP DETECTED on this screen"
        ) : (
          <>
            OVERLAP DETECTED
            <ul style={{ margin: "5px 0 0", paddingLeft: 18, fontWeight: 400 }}>
              {report.problems.map((p) => (
                <li key={p}>{p}</li>
              ))}
            </ul>
          </>
        )}
      </div>

      <table style={{ borderCollapse: "collapse", width: "100%" }}>
        <tbody>
          {report.rows.map(([k, v]) => (
            <tr key={k}>
              <td
                style={{
                  padding: "2px 10px 2px 0",
                  opacity: 0.68,
                  whiteSpace: "nowrap",
                  verticalAlign: "top",
                }}
              >
                {k}
              </td>
              <td style={{ padding: "2px 0", wordBreak: "break-all" }}>{v}</td>
            </tr>
          ))}
        </tbody>
      </table>

      <textarea
        readOnly
        value={text}
        onFocus={(e) => e.currentTarget.select()}
        style={{
          width: "100%",
          height: 60,
          marginTop: 9,
          font: "inherit",
          color: "#f2f2f2",
          background: "#1c1c22",
          border: "1px solid #444",
          padding: 6,
        }}
      />
    </div>
  );
}
