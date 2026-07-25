// Shared Buy Me a Coffee CTA — Home footer + Feedback/About tip section. Uses the same
// .btn chrome as the rest of the app.

export const BUY_ME_A_COFFEE_URL = "https://buymeacoffee.com/beatzle";

interface SupportTipButtonProps {
  className?: string;
}

export function SupportTipButton({ className }: SupportTipButtonProps) {
  return (
    <a
      className={`btn btn--support${className ? ` ${className}` : ""}`}
      href={BUY_ME_A_COFFEE_URL}
      target="_blank"
      rel="noopener noreferrer"
    >
      <span className="brand__mark btn--support__mark" aria-hidden="true">
        <i />
        <i />
        <svg
          className="brand__mark-tri"
          viewBox="0 0 11 11"
          aria-hidden="true"
        >
          <polygon points="5.5,0.75 10.25,10.25 0.75,10.25" />
        </svg>
      </span>
      Keep Beatzle Ad Free!
    </a>
  );
}
