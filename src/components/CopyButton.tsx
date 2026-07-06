import { useCallback, useEffect, useRef, useState } from "react";

// Small copy-to-clipboard button with the app's share-tip toast bubble.

interface CopyButtonProps {
  text: string;
  label: string;
  className?: string;
}

export function CopyButton({ text, label, className }: CopyButtonProps) {
  const [toast, setToast] = useState<string | null>(null);
  const timer = useRef<number | null>(null);
  useEffect(
    () => () => {
      if (timer.current !== null) window.clearTimeout(timer.current);
    },
    []
  );

  const copy = useCallback(async () => {
    let copied = false;
    try {
      await navigator.clipboard.writeText(text);
      copied = true;
    } catch {
      // Older browsers / non-secure contexts: hidden-textarea fallback.
      try {
        const ta = document.createElement("textarea");
        ta.value = text;
        ta.style.position = "fixed";
        ta.style.opacity = "0";
        document.body.appendChild(ta);
        ta.select();
        copied = document.execCommand("copy");
        document.body.removeChild(ta);
      } catch {
        copied = false;
      }
    }
    setToast(copied ? "Link copied!" : "Couldn't copy");
    if (timer.current !== null) window.clearTimeout(timer.current);
    timer.current = window.setTimeout(() => setToast(null), 1800);
  }, [text]);

  return (
    <span className="share-btn-wrap">
      {toast && (
        <span className="share-tip" role="status">
          {toast}
        </span>
      )}
      <button
        type="button"
        className={className ?? "btn btn--sm"}
        onClick={() => void copy()}
      >
        {label}
      </button>
    </span>
  );
}
