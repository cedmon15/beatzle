import { forwardRef, type HTMLAttributes, type ReactNode } from "react";

interface GridWrapProps extends HTMLAttributes<HTMLDivElement> {
  children: ReactNode;
}

/**
 * Beat-grid scroll container — forwards ref to the inner `.grid-wrap` element.
 *
 * The outer `.grid-wrap-frame` is a non-scrolling positioning parent that paints
 * one solid gutter strip (feature: no-peek row labels) over the left padding, so
 * cells that scroll under the sticky row labels vanish into a continuous block
 * that matches the panel — same trick as the versus review grid, generalized to
 * every build grid (daily, practice, sandbox, sound lab, versus/party build).
 * The strip must live outside this scroll container so overflow can't clip it and
 * scrolling cells can't composite over it. `data-tour`/className/ref stay on the
 * inner `.grid-wrap` because Grid.tsx and the how-to tour resolve it by `.closest`.
 */
export const GridWrap = forwardRef<HTMLDivElement, GridWrapProps>(function GridWrap(
  { children, className, ...rest },
  ref,
) {
  return (
    <div className="grid-wrap-frame">
      <div ref={ref} className={`grid-wrap${className ? ` ${className}` : ""}`} {...rest}>
        {children}
      </div>
    </div>
  );
});
