import { useEffect, useState } from "react";
import type { Mode } from "../types";

// Hash-based router for Beatzle. Each screen gets its own slug so the browser
// back/forward arrows move between screens and any screen is refresh-safe on a
// static host. We use the hash (not real paths) deliberately: no server-side
// SPA fallback is needed and a refresh never 404s.
//
// Why the hash and not pushState paths: assigning window.location.hash and the
// user pressing back/forward both fire `hashchange`, while history.pushState/
// replaceState do not. So we navigate by setting location.hash (history entry +
// event for free) and sync React state from the `hashchange` listener.

/** Current screen plus any payload carried in the URL (sandbox remix code,
 * versus/vote/party room id, or a listen-share beat id). */
export type Route = { mode: Mode; remix?: string; room?: string; beat?: string };

const SLUGS: Record<Exclude<Mode, "menu">, string> = {
  daily: "daily",
  personal: "personal",
  practice: "practice",
  sandbox: "sandbox",
  versus: "versus",
  vote: "vote",
  party: "party",
  listen: "listen",
  about: "about",
  soundlab: "soundlab",
  dailylab: "dailylab",
  personallab: "personallab",
  revlab: "revlab",
};

/** Parse a `window.location.hash` string into a Route. */
export function parseHash(hash: string): Route {
  // Back-compat: original share links used a bare `#remix=<code>` hash.
  const legacy = hash.match(/^#remix=(.+)$/);
  if (legacy) return { mode: "sandbox", remix: legacy[1] };

  // Strip leading "#/" (or "#"), then split off an optional query string.
  const body = hash.replace(/^#\/?/, "");
  const [slug, query = ""] = body.split("?");

  for (const mode of [
    "daily",
    "personal",
    "practice",
    "sandbox",
    "versus",
    "vote",
    "party",
    "listen",
    "about",
    "soundlab",
    "dailylab",
    "personallab",
    "revlab",
  ] as const) {
    if (slug === SLUGS[mode]) {
      // Dev-only tooling screens never resolve in production.
      if (
        (mode === "soundlab" ||
          mode === "dailylab" ||
          mode === "personallab" ||
          mode === "revlab") &&
        !import.meta.env.DEV
      ) {
        return { mode: "menu" };
      }
      if (mode === "sandbox") {
        const remix = new URLSearchParams(query).get("remix");
        return remix ? { mode, remix } : { mode };
      }
      if (mode === "versus" || mode === "vote" || mode === "party") {
        const room = new URLSearchParams(query).get("room");
        return room ? { mode, room } : { mode };
      }
      // Feature: short listen links — `b` keeps the shared URL compact.
      if (mode === "listen") {
        const beat = new URLSearchParams(query).get("b");
        return beat ? { mode, beat } : { mode };
      }
      return { mode };
    }
  }
  return { mode: "menu" };
}

/** Serialize a Route back into a hash string (inverse of parseHash). */
export function formatHash(route: Route): string {
  if (route.mode === "menu") return "#/";
  const slug = SLUGS[route.mode];
  if (route.mode === "sandbox" && route.remix) {
    return `#/${slug}?remix=${route.remix}`;
  }
  if (
    (route.mode === "versus" || route.mode === "vote" || route.mode === "party") &&
    route.room
  ) {
    return `#/${slug}?room=${route.room}`;
  }
  if (route.mode === "listen" && route.beat) {
    return `#/${slug}?b=${route.beat}`;
  }
  return `#/${slug}`;
}

/** What we report to Vercel Web Analytics for the current screen. */
export interface AnalyticsPageview {
  /** Concrete URL, one row per screen in the dashboard's Pages tab. */
  path: string;
  /** Payload-free pattern, one row per screen in the Routes tab. */
  route: string;
}

/**
 * Map a Route to the synthetic path/pattern pair reported to Web Analytics.
 *
 * Vercel keys pageviews off `location.pathname`, and ours is always "/" because
 * the router lives in the hash — so every screen collapses into a single "/" row
 * and the Pages tab says nothing about what players actually opened. Passing
 * these to <Analytics route path> reports each screen instead.
 *
 * Room ids stay in `path` (so an individual match is still inspectable) and are
 * collapsed to "[room]" in `route`, which is what makes the Routes tab a clean
 * per-screen tally. Both strings must be non-empty: <Analytics> disables its own
 * auto-tracking as soon as a `route` prop is present, so an empty one would
 * report nothing at all.
 */
export function analyticsPageview(current: Route): AnalyticsPageview {
  if (current.mode === "menu") return { path: "/", route: "/" };
  const slug = SLUGS[current.mode];
  if (current.mode === "sandbox") {
    // A remix code is an entire encoded beat, not an id worth its own Pages row.
    // Report only whether this was a shared-link arrival — that distinguishes
    // "opened someone's beat" from "hit Remix on the daily", which is the part
    // worth counting.
    return current.remix
      ? { path: `/${slug}/shared`, route: `/${slug}/shared` }
      : { path: `/${slug}`, route: `/${slug}` };
  }
  if (current.room) {
    return { path: `/${slug}/${current.room}`, route: `/${slug}/[room]` };
  }
  if (current.mode === "listen") {
    return current.beat
      ? { path: `/${slug}/${current.beat}`, route: `/${slug}/[beat]` }
      : { path: `/${slug}`, route: `/${slug}` };
  }
  return { path: `/${slug}`, route: `/${slug}` };
}

/**
 * Reactive route state. Returns the current Route and a `navigate` that pushes a
 * new history entry by setting the hash (which fires `hashchange` to sync state).
 */
export function useRoute() {
  const [route, setRoute] = useState<Route>(() =>
    parseHash(window.location.hash)
  );

  useEffect(() => {
    const onHashChange = () => setRoute(parseHash(window.location.hash));
    window.addEventListener("hashchange", onHashChange);
    return () => window.removeEventListener("hashchange", onHashChange);
  }, []);

  const navigate = (mode: Mode) => {
    // Setting the same hash is a no-op (no event), which is harmless.
    window.location.hash = formatHash({ mode });
  };

  return { route, navigate };
}
