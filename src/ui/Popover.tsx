/**
 * @module web/ui/Popover
 *
 * Native HTML Popover API (`popover="auto"`) with viewport-clamped anchor positioning.
 * Closes automatically on Escape or outside tap and notifies `onClose`.
 */
import { useLayoutEffect, useRef, type CSSProperties, type ReactNode } from 'react';

export interface PopoverProps {
  id?: string;
  role?: 'dialog' | 'tooltip' | 'region';
  open: boolean;
  anchorEl: HTMLElement | null;
  onClose: () => void;
  className?: string;
  style?: CSSProperties;
  children: ReactNode;
}

const VIEWPORT_MARGIN = 12;
const ANCHOR_GAP = 8;

function positionPopover(popover: HTMLDivElement, anchor: HTMLElement): void {
  const anchorRect = anchor.getBoundingClientRect();
  const popRect = popover.getBoundingClientRect();
  const maxLeft = Math.max(VIEWPORT_MARGIN, window.innerWidth - popRect.width - VIEWPORT_MARGIN);
  const centeredLeft = anchorRect.left + (anchorRect.width - popRect.width) / 2;
  const left = Math.min(maxLeft, Math.max(VIEWPORT_MARGIN, centeredLeft));

  const belowTop = anchorRect.bottom + ANCHOR_GAP;
  const fitsBelow = belowTop + popRect.height + VIEWPORT_MARGIN <= window.innerHeight;
  const aboveTop = anchorRect.top - popRect.height - ANCHOR_GAP;
  const top = fitsBelow ? belowTop : Math.max(VIEWPORT_MARGIN, aboveTop);

  popover.style.left = `${Math.round(left)}px`;
  popover.style.top = `${Math.round(top)}px`;
}

export function Popover({
  id,
  role,
  open,
  anchorEl,
  onClose,
  className,
  style,
  children,
}: PopoverProps) {
  const popoverRef = useRef<HTMLDivElement>(null);
  const onCloseRef = useRef(onClose);

  useLayoutEffect(() => {
    onCloseRef.current = onClose;
  }, [onClose]);

  useLayoutEffect(() => {
    if (!open || !anchorEl) return;
    const el = popoverRef.current;
    if (!el) return;

    el.showPopover();
    positionPopover(el, anchorEl);

    const reposition = () => positionPopover(el, anchorEl);
    const handleToggle = (event: ToggleEvent) => {
      if (event.newState === 'closed') onCloseRef.current();
    };
    // Block window-level modal Escape handlers (e.g. BottomSheet) without preventing native popover light-dismiss.
    const stopEscape = (event: KeyboardEvent) => {
      if (event.key === 'Escape' && el.matches(':popover-open')) {
        event.stopPropagation();
        anchorEl.focus();
      }
    };

    window.addEventListener('resize', reposition);
    window.addEventListener('scroll', reposition, true);
    document.addEventListener('keydown', stopEscape, true);
    el.addEventListener('toggle', handleToggle);

    return () => {
      window.removeEventListener('resize', reposition);
      window.removeEventListener('scroll', reposition, true);
      document.removeEventListener('keydown', stopEscape, true);
      el.removeEventListener('toggle', handleToggle);
      if (el.matches(':popover-open')) el.hidePopover();
    };
  }, [open, anchorEl]);

  if (!open || !anchorEl) return null;

  const classes = ['dk-popover', className].filter(Boolean).join(' ');
  return (
    <div
      id={id}
      role={role}
      ref={popoverRef}
      popover="auto"
      className={classes}
      style={{ position: 'fixed', inset: 'auto', ...style }}
    >
      {children}
    </div>
  );
}
