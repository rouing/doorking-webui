/**
 * @module web/ui/Popover
 *
 * Native HTML Popover API (`popover="auto"`) with viewport-clamped anchor positioning.
 * Closes automatically on Escape or outside tap and notifies `onClose`.
 */
import { useLayoutEffect, useRef, type CSSProperties, type ReactNode } from 'react';

export interface PopoverProps {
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
  const top = fitsBelow
    ? belowTop
    : Math.max(VIEWPORT_MARGIN, aboveTop);

  popover.style.left = `${Math.round(left)}px`;
  popover.style.top = `${Math.round(top)}px`;
}

function isNativePopoverOpen(el: HTMLDivElement): boolean {
  try {
    return el.matches(':popover-open');
  } catch {
    return false;
  }
}

function openNativePopover(el: HTMLDivElement): boolean {
  if (typeof el.showPopover !== 'function') return false;
  if (isNativePopoverOpen(el)) return true;
  try {
    el.showPopover();
    return true;
  } catch {
    return false;
  }
}

function closeNativePopover(el: HTMLDivElement): void {
  if (typeof el.hidePopover !== 'function') return;
  if (!isNativePopoverOpen(el)) return;
  try {
    el.hidePopover();
  } catch {
    // Ignore already-closed state.
  }
}

export function Popover({ open, anchorEl, onClose, className, style, children }: PopoverProps) {
  const popoverRef = useRef<HTMLDivElement>(null);
  const onCloseRef = useRef(onClose);

  useLayoutEffect(() => {
    onCloseRef.current = onClose;
  }, [onClose]);

  useLayoutEffect(() => {
    if (!open || !anchorEl) return;
    const el = popoverRef.current;
    if (!el) return;

    let active = true;
    const native = openNativePopover(el);
    if (!native) {
      el.style.zIndex = '1400';
    }
    positionPopover(el, anchorEl);

    const reposition = () => positionPopover(el, anchorEl);
    const handleToggle = (event: Event) => {
      const toggleEvent = event as ToggleEvent;
      if (!active || toggleEvent.newState !== 'closed') return;
      active = false;
      onCloseRef.current();
    };
    const handleKeyDown = (event: KeyboardEvent) => {
      if (event.key !== 'Escape') return;
      event.stopPropagation();
      if (!native && active) {
        active = false;
        onCloseRef.current();
      }
    };
    const handlePointerDown = (event: PointerEvent) => {
      if (!active) return;
      const target = event.target as Node | null;
      if (target && (el.contains(target) || anchorEl.contains(target))) return;
      active = false;
      onCloseRef.current();
    };

    window.addEventListener('resize', reposition);
    window.addEventListener('scroll', reposition, true);
    document.addEventListener('keydown', handleKeyDown, true);
    if (native) {
      el.addEventListener('toggle', handleToggle);
    }
    if (!native) {
      document.addEventListener('pointerdown', handlePointerDown);
    }

    return () => {
      active = false;
      window.removeEventListener('resize', reposition);
      window.removeEventListener('scroll', reposition, true);
      document.removeEventListener('keydown', handleKeyDown, true);
      if (native) {
        el.removeEventListener('toggle', handleToggle);
        closeNativePopover(el);
      }
      if (!native) {
        document.removeEventListener('pointerdown', handlePointerDown);
        el.style.zIndex = '';
      }
    };
  }, [open, anchorEl]);

  if (!open || !anchorEl) return null;

  const classes = ['dk-popover', className].filter(Boolean).join(' ');
  const fallbackStyle: CSSProperties = {
    position: 'fixed',
    inset: 'auto',
    ...style,
  };

  return (
    <div ref={popoverRef} popover="auto" className={classes} style={fallbackStyle}>
      {children}
    </div>
  );
}
