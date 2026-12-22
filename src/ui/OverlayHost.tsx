import type { ReactNode } from 'react';
import { createPortal } from 'react-dom';

export interface OverlayHostProps {
  open: boolean;
  children: ReactNode;
}

// Portals dialog controls outside disabled fieldsets so they remain interactive.
export function OverlayHost({ open, children }: OverlayHostProps) {
  if (!open || typeof document === 'undefined') return null;
  return createPortal(children, document.body);
}
