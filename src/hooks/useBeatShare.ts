import { useCallback, useEffect, useRef, useState } from "react";
import type { Genre, Pattern } from "../types";
import type { MelodyResolver } from "../game/melody";
import { encodeRemix } from "../game/share";
import { canRenderBeat, renderBeatToWav } from "../audio/renderBeat";
import { mintListenShare } from "../lib/shareApi";
import { formatHash } from "./useRoute";

// Shared "share this beat" behaviour for the result modal and the sandbox.
//
// Phones: native share sheet with the WAV file. The short listen URL rides in
// `text` (not ShareData.url) so Copy in the sheet gets a playable link, while
// Messages still gets the audio — ShareData.url was what forced the OG tile.
//
// Desktop / no file-share: caption + short `#/listen?b=` on the clipboard.

interface BeatShareParams {
  pattern: Pattern;
  steps: number;
  bpm: number;
  /** Encoded into the listen/remix payload so it round-trips to the same genre. */
  genre: Genre;
  /** Per-step note (Hz) for melodic voices, so the clip matches playback. */
  melody?: MelodyResolver;
  /** Puzzle/sandbox seed — listen page rebuilds makeMelody from this. */
  seed: number;
  /** Caption shared next to the audio file / in the clipboard text. */
  caption: string;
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
  seed,
  caption,
  loops = 3,
}: BeatShareParams) {
  const [toast, setToast] = useState("");
  const flashToast = useCallback((msg: string) => {
    setToast(msg);
    window.setTimeout(() => setToast(""), 2400);
  }, []);

  // Pre-render WAV on touch devices so Share can call navigator.share() without
  // awaiting (iOS drops user-activation after an await and file-share dies).
  const fileRef = useRef<File | null>(null);
  const filePromiseRef = useRef<Promise<File | null> | null>(null);
  useEffect(() => {
    fileRef.current = null;
    filePromiseRef.current = null;
    if (!prefersNativeShare() || !canRenderBeat()) return;
    let cancelled = false;
    const p = renderBeatToWav({ pattern, steps, bpm, melody, loops })
      .then((blob) => {
        const file = new File([blob], "beatzle-beat.wav", { type: "audio/wav" });
        if (!cancelled) fileRef.current = file;
        return file;
      })
      .catch(() => null);
    filePromiseRef.current = p;
    return () => {
      cancelled = true;
    };
  }, [pattern, steps, bpm, melody, loops]);

  // Pre-mint listen id on every device — phones need it in the share `text` so
  // the sheet's Copy action gets a playable link; desktop copies it directly.
  const listenIdRef = useRef<string | null>(null);
  const listenPromiseRef = useRef<Promise<string | null> | null>(null);
  useEffect(() => {
    listenIdRef.current = null;
    listenPromiseRef.current = null;
    let cancelled = false;
    const p = mintListenShare({ genre, steps, bpm, pattern, seed })
      .then((id) => {
        if (!cancelled) listenIdRef.current = id;
        return id;
      })
      .catch(() => null);
    listenPromiseRef.current = p;
    return () => {
      cancelled = true;
    };
  }, [genre, steps, bpm, pattern, seed]);

  const buildRemixUrl = useCallback(() => {
    const code = encodeRemix({ genre, steps, bpm, pattern });
    const hash = formatHash({ mode: "sandbox", remix: code });
    return `${window.location.origin}${window.location.pathname}${hash}`;
  }, [genre, steps, bpm, pattern]);

  const buildListenUrl = useCallback((id: string) => {
    const hash = formatHash({ mode: "listen", beat: id });
    return `${window.location.origin}${window.location.pathname}${hash}`;
  }, []);

  /** Prefer short listen URL; remix only if mint never landed. Sync when possible. */
  const resolveShareUrl = useCallback(async (): Promise<string> => {
    let id = listenIdRef.current;
    if (!id && listenPromiseRef.current) id = await listenPromiseRef.current;
    if (!id) {
      try {
        id = await mintListenShare({ genre, steps, bpm, pattern, seed });
        listenIdRef.current = id;
      } catch {
        return buildRemixUrl();
      }
    }
    return buildListenUrl(id);
  }, [genre, steps, bpm, pattern, seed, buildRemixUrl, buildListenUrl]);

  const copyLink = useCallback(
    async (shareUrl: string) => {
      const clipboardText = `${caption}\n${shareUrl}`;
      try {
        await navigator.clipboard.writeText(clipboardText);
        flashToast("Link copied");
        return;
      } catch {
        /* legacy below */
      }
      flashToast(legacyCopy(clipboardText) ? "Link copied" : "Couldn't copy");
    },
    [caption, flashToast]
  );

  const share = useCallback(async () => {
    // Phones: open the native sheet with the WAV. Do not await mint/render
    // before navigator.share — that burns iOS user-activation and skips the sheet.
    if (prefersNativeShare() && typeof navigator.canShare === "function") {
      const file = fileRef.current;
      if (file) {
        // Listen URL only if already minted (sync). Copy in the sheet picks up
        // `text`; Messages still gets the file. Never ShareData.url (OG tile).
        const listenId = listenIdRef.current;
        const text = listenId
          ? `${caption}\n${buildListenUrl(listenId)}`
          : caption;
        const withText: ShareData = { files: [file], text };
        const filesOnly: ShareData = { files: [file] };
        const data = navigator.canShare(withText)
          ? withText
          : navigator.canShare(filesOnly)
            ? filesOnly
            : null;
        if (data) {
          try {
            await navigator.share(data);
            return;
          } catch (err) {
            // User dismissed the sheet — not an error.
            if (err instanceof DOMException && err.name === "AbortError") return;
            // Payload rejected: fall through to link copy.
          }
        }
      }
    }

    // Desktop, or phone with no ready WAV / share unsupported: listen link.
    const shareUrl = await resolveShareUrl();
    await copyLink(shareUrl);
  }, [caption, buildListenUrl, resolveShareUrl, copyLink]);

  return { toast, share };
}
