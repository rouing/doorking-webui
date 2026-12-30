import {
  useId,
  useRef,
  useState,
  useSyncExternalStore,
  type KeyboardEvent,
  type MouseEvent,
} from 'react';
import { Tooltip } from 'material/react';
import { HELP } from './help.ts';
import { Icon, Popover, Typography } from './ui/index.ts';

const NO_HOVER_QUERY =
  typeof window !== 'undefined' && typeof window.matchMedia === 'function'
    ? window.matchMedia('(hover: none)')
    : null;

function useTouchPointer(): boolean {
  return useSyncExternalStore(
    (onChange) => {
      if (!NO_HOVER_QUERY) return () => {};
      NO_HOVER_QUERY.addEventListener('change', onChange);
      return () => NO_HOVER_QUERY.removeEventListener('change', onChange);
    },
    () => Boolean(NO_HOVER_QUERY?.matches),
    () => false,
  );
}

interface HelpTipProps {
  of?: string;
  text?: string;
}

/**
 * A small "?" icon button that shows more detail on hover/focus (desktop) or tap/click popover.
 * Uses `<span role="button">` so ancestor `<fieldset disabled>` wrappers on read-only pages
 * do not disable help icons.
 *
 * @param props - Component props.
 * @param props.of - Key in `HELP`.
 * @param props.text - Custom help text.
 * @returns Rendered React element.
 */
export function HelpTip({ of, text }: HelpTipProps) {
  const touch = useTouchPointer();
  const triggerId = useId();
  const popoverId = `${triggerId}-pop`;
  const [anchorEl, setAnchorEl] = useState<HTMLElement | null>(null);
  const wasOpenOnPointerDownRef = useRef(false);
  const content = text ?? (of ? HELP[of] : undefined);
  if (!content) return null;

  const togglePopover = (target: HTMLElement) => {
    setAnchorEl((current) => (current ? null : target));
  };

  // popover="auto" light-dismisses on pointerdown before click fires, so remember prior open state.
  const handlePointerDown = () => {
    wasOpenOnPointerDownRef.current = Boolean(anchorEl);
  };

  const handleClick = (event: MouseEvent<HTMLSpanElement>) => {
    event.preventDefault();
    event.stopPropagation();
    if (wasOpenOnPointerDownRef.current) {
      wasOpenOnPointerDownRef.current = false;
      setAnchorEl(null);
      return;
    }
    togglePopover(event.currentTarget);
  };

  const handleKeyDown = (event: KeyboardEvent<HTMLSpanElement>) => {
    if (event.key !== 'Enter' && event.key !== ' ') return;
    event.preventDefault();
    event.stopPropagation();
    togglePopover(event.currentTarget);
  };

  return (
    <>
      <span
        id={triggerId}
        role="button"
        tabIndex={0}
        aria-label="More information"
        aria-expanded={Boolean(anchorEl)}
        aria-controls={anchorEl ? popoverId : undefined}
        className="dk-helptip-trigger"
        onPointerDown={handlePointerDown}
        onClick={handleClick}
        onKeyDown={handleKeyDown}
      >
        <Icon name="helpOutlineOutlined" size={16} />
      </span>
      {!touch && !anchorEl && <Tooltip for={triggerId} text={content} position="top" />}
      <Popover
        id={popoverId}
        role="tooltip"
        open={Boolean(anchorEl)}
        anchorEl={anchorEl}
        onClose={() => setAnchorEl(null)}
      >
        <div onClick={(event) => event.stopPropagation()}>
          <Typography variant="bodyMedium">{content}</Typography>
        </div>
      </Popover>
    </>
  );
}
