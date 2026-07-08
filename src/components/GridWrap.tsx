import { forwardRef, type HTMLAttributes, type ReactNode } from "react";

interface GridWrapProps extends HTMLAttributes<HTMLDivElement> {
  children: ReactNode;
}

/** Beat-grid scroll container — forwards ref to the inner `.grid-wrap` element. */
export const GridWrap = forwardRef<HTMLDivElement, GridWrapProps>(function GridWrap(
  { children, className, ...rest },
  ref,
) {
  return (
    <div ref={ref} className={`grid-wrap${className ? ` ${className}` : ""}`} {...rest}>
      {children}
    </div>
  );
});
