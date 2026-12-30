/**
 * @module web/ui/Accordion
 *
 * Accessible flat L1 disclosure with sibling `headerAction` slot outside `<button aria-expanded>`
 * so interactive triggers (such as `<HelpTip>`) are never nested inside a button.
 */
import { useEffect, useId, useState, type CSSProperties, type ReactNode } from 'react';
import { Icon } from './icons.tsx';

const UNMOUNT_FALLBACK_MS = 220;

export interface AccordionProps {
  summary: ReactNode;
  headerAction?: ReactNode;
  expanded?: boolean;
  defaultExpanded?: boolean;
  unmountOnExit?: boolean;
  onChange?: (expanded: boolean) => void;
  id?: string;
  className?: string;
  style?: CSSProperties;
  children: ReactNode;
}

export function Accordion({
  summary,
  headerAction,
  expanded,
  defaultExpanded = false,
  unmountOnExit = false,
  onChange,
  id,
  className,
  style,
  children,
}: AccordionProps) {
  const autoId = useId();
  const [internalOpen, setInternalOpen] = useState(defaultExpanded);
  const isControlled = expanded !== undefined;
  const open = isControlled ? expanded : internalOpen;
  const [keepMounted, setKeepMounted] = useState(open);
  if (open && !keepMounted) setKeepMounted(true);

  useEffect(() => {
    if (!unmountOnExit || open || !keepMounted) return;
    const reduced =
      typeof window !== 'undefined' &&
      window.matchMedia?.('(prefers-reduced-motion: reduce)').matches;
    const timer = window.setTimeout(() => setKeepMounted(false), reduced ? 0 : UNMOUNT_FALLBACK_MS);
    return () => window.clearTimeout(timer);
  }, [unmountOnExit, open, keepMounted]);

  const triggerId = `${id ?? autoId}-trigger`;
  const panelId = `${id ?? autoId}-panel`;
  const showChildren = !unmountOnExit || open || keepMounted;

  const toggle = () => {
    const next = !open;
    if (!isControlled) setInternalOpen(next);
    onChange?.(next);
  };

  const classes = ['dk-accordion', className].filter(Boolean).join(' ');
  const chevronClasses = ['dk-accordion-chevron', open ? 'dk-accordion-chevron-open' : '']
    .filter(Boolean)
    .join(' ');
  const panelClasses = ['dk-accordion-panel', open ? 'dk-accordion-panel-open' : '']
    .filter(Boolean)
    .join(' ');

  return (
    <section className={classes} style={style}>
      <div className="dk-accordion-header">
        <button
          id={triggerId}
          type="button"
          className="dk-accordion-trigger"
          aria-expanded={open}
          aria-controls={panelId}
          onClick={toggle}
        >
          <span className="dk-accordion-title">{summary}</span>
          <span className={chevronClasses} aria-hidden="true">
            <Icon name="expandMore" size={20} />
          </span>
        </button>
        {headerAction && <div className="dk-accordion-action">{headerAction}</div>}
      </div>
      <div
        id={panelId}
        role={open ? 'region' : undefined}
        aria-labelledby={triggerId}
        aria-hidden={!open || undefined}
        className={panelClasses}
        inert={!open ? true : undefined}
        onTransitionEnd={(event) => {
          if (
            unmountOnExit &&
            !open &&
            event.target === event.currentTarget &&
            event.propertyName === 'grid-template-rows'
          ) {
            setKeepMounted(false);
          }
        }}
      >
        <div className="dk-accordion-panel-inner">
          <div className="dk-accordion-body">{showChildren ? children : null}</div>
        </div>
      </div>
    </section>
  );
}
