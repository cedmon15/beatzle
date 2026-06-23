import { useCallback, useEffect, useRef, useState } from "react";
import type { Genre, Pattern } from "../types";
import type { MelodyResolver } from "../game/melody";
import { encodeRemix } from "../game/share";
import { canRenderBeat, renderBeatToWav } from "../audio/renderBeat";
import { formatHash } from "./useRoute";

// Shared "share this beat" behaviour for the result modal and the sandbox.
//
// On phones the share artifact is an actual audio clip of the beat (rendered
// offline by audio/renderBeat), handed to the native share sheet as a file so it
// drops straight into Messages with no download. Everywhere else (desktop, or a
// browser without file-share) it falls back to copying a self-contained #remix=
// link that opens the sandbox and plays the beat — no server either way.

interface BeatShareParams {
  pattern: Pattern;
  steps: number;
  bpm: number;
  /** Encoded into the fallback remix link so it round-trips to the same genre. */
  genre: Genre;
  /** Per-step note (Hz) for melodic voices, so the clip matches playback. */
  melody?: MelodyResolver;
  /** Caption shared next to the audio file in the native sheet. */
  caption: string;
  /** App URL shared as a separate link field (renders as a preview card). */
  url?: string;
  /** Times to repeat the bar back-to-back in the clip. */
  loops?: number;
}

/** Native share sheet only on touch-primary devices; desktop copies a link. */
function prefersNativeShare(): boolean {
  return (
    typeof navigator !== "undefined" &&
    typeof navigator.share === "function" &&
    window.matchMedia("(pointer: coarse)").matches
  );
}

/**
 * Synchronous last-resort copy for browsers without the async Clipboard API
 * (older mobile Safari/WebView). Must run inside the user gesture.
 */
function legacyCopy(text: string): boolean {
  const ta = document.createElement("textarea");
  ta.value = text;
  ta.setAttribute("readonly", "");
  ta.style.position = "fixed";
  ta.style.top = "-1000px";
  ta.style.opacity = "0";
  document.body.appendChild(ta);
  ta.select();
  ta.setSelectionRange(0, text.length);
  let ok = false;
  try {
    ok = document.execCommand("copy");
  } catch {
    ok = false;
  }
  document.body.removeChild(ta);
  return ok;
}

export function useBeatShare({
  pattern,
  steps,
  bpm,
  genre,
  melody,
  caption,
  url,
  loops = 3,
}: BeatShareParams) {
  const [toast, setToast] = useState("");
  const flashToast = useCallback((msg: string) => {
    setToast(msg);
    window.setTimeout(() => setToast(""), 2400);
  }, []);

  // Pre-render the beat to a WAV whenever the inputs change, so the Share tap can
  // hand the file to navigator.share() synchronously. Awaiting the render inside
  // the tap handler would spend the iOS user-activation and break file-share, so
  // the finished File is kept ready in a ref. Only touch devices (where file-share
  // works) pay the render cost; desktop uses the link fallback.
  const fileRef = useRef<File | null>(null);
  const promiseRef = useRef<Promise<File | null> | null>(null);
  useEffect(() => {
    fileRef.current = null;
    promiseRef.current = null;
    if (!prefersNativeShare() || !canRenderBeat()) return;
    let cancelled = false;
    const p = renderBeatToWav({ pattern, steps, bpm, melody, loops })
      .then((blob) => {
        const file = new File([blob], "groovle-beat.wav", { type: "audio/wav" });
        if (!cancelled) fileRef.current = file;
        return file;
      })
      .catch(() => null);
    promiseRef.current = p;
    return () => {
      cancelled = true;
    };
  }, [pattern, steps, bpm, melody, loops]);

  /** Self-contained link that opens the sandbox and plays this beat (no server). */
  const buildRemixUrl = useCallback(() => {
    const code = encodeRemix({ genre, steps, bpm, pattern });
    const hash = formatHash({ mode: "sandbox", remix: code });
    return `${window.location.origin}${window.location.pathname}${hash}`;
  }, [genre, steps, bpm, pattern]);

  const share = useCallback(async () => {
    // Phones: share the rendered audio clip straight into Messages — no download.
    if (prefersNativeShare()) {
      let file = fileRef.current;
      if (!file && promiseRef.current) {
        // Pre-render not finished yet (rare — it's a few ms). Waiting here may
        // spend the iOS activation; if so it simply degrades to the link copy.
        file = await promiseRef.current;
      }
      if (file && typeof navigator.canShare === "function") {
        // Link rides in the `url` field, not the caption, so Messages renders it
        // as its own preview card after the audio rather than inline text. If a
        // platform won't take files + url together, still share the audio without
        // the url (rather than dropping all the way to the link-copy fallback).
        const withUrl: ShareData = { files: [file], text: caption, url };
        const noUrl: ShareData = { files: [file], text: caption };
        const data =
          url && navigator.canShare(withUrl)
            ? withUrl
            : navigator.canShare(noUrl)
              ? noUrl
              : null;
        if (data) {
          try {
            await navigator.share(data);
            return;
          } catch (err) {
            // User dismissed the sheet — not an error, don't toast.
            if (err instanceof DOMException && err.name === "AbortError") return;
            // Anything else (payload unsupported): fall back to the link copy.
          }
        }
      }
    }

    // Fallback (desktop / no file-share): caption + playable remix link so the
    // clipboard carries the score brag line, not just the URL.
    const remixUrl = buildRemixUrl();
    const clipboardText = `${caption}\n${remixUrl}`;
    try {
      await navigator.clipboard.writeText(clipboardText);
      flashToast("Link copied");
      return;
    } catch {
      // fall through to legacy copy
    }

    flashToast(legacyCopy(clipboardText) ? "Link copied" : "Couldn't copy");
  }, [caption, url, buildRemixUrl, flashToast]);

  return { toast, share };
}
