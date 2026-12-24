/**
 * @module web/ui/Collapse
 *
 * Pure CSS `grid-template-rows: 0fr -> 1fr` disclosure wrapper.
 */
import type { CSSProperties, ReactNode } from 'react';

export interface CollapseProps {
  open: boolean;
  unmountOnExit?: boolean;
  className?: string;
  style?: CSSProperties;
  children: ReactNode;
}

export function Collapse({
  open,
  unmountOnExit = false,
  className,
  style,
  children,
}: CollapseProps) {
  if (unmountOnExit && !open) return null;
  const classes = ['dk-collapse', open ? 'dk-collapse-open' : '', className]
    .filter(Boolean)
    .join(' ');
  return (
    <div className={classes} style={style} inert={!open ? true : undefined}>
      <div className="dk-collapse-inner">{children}</div>
    </div>
  );
}
