/**
 * @module web/ui/OverlayHost
 *
 * `OverlayHost` portals open modal children directly into `document.body` (outside disabled fieldsets
 * and stacking contexts inside `#root`) and stops bubbling `Escape` keydown events so closing a nested
 * modal never dismisses an underlying modal.
 */
import type { KeyboardEvent, ReactNode } from 'react';
import { createPortal } from 'react-dom';

export interface OverlayHostProps {
  open: boolean;
  children: ReactNode;
}

function stopEscapePropagation(event: KeyboardEvent<HTMLDivElement>): void {
  if (event.key === 'Escape') {
    event.stopPropagation();
  }
}

export function OverlayHost({ open, children }: OverlayHostProps) {
  if (!open || typeof document === 'undefined') return null;
  return createPortal(
    <div className="dk-overlay-host" onKeyDown={stopEscapePropagation}>
      {children}
    </div>,
    document.body,
  );
}
