import { useCallback, useRef, useState, type CSSProperties, type ReactNode } from 'react';
import { Button, Dialog } from 'material/react';
import { useBackLayer } from './back.ts';
import { OverlayHost } from './ui/index.ts';

const DIALOG_STANDARD_MAX_PX = 560;

export interface ConfirmAsk {
  title: string;
  body?: ReactNode;
  action: string;
  color?: 'red' | 'blue';
  maxWidth?: string;
  actionDisabled?: boolean;
}

function isWideDialog(maxWidth: string | undefined): boolean {
  if (!maxWidth) return false;
  const trimmed = maxWidth.trim().toLowerCase();
  if (!trimmed.endsWith('px')) return true;
  const value = Number(trimmed.slice(0, -2));
  return Number.isNaN(value) || value > DIALOG_STANDARD_MAX_PX;
}

/**
 * A confirmation dialog: `confirm({ title, body, action })` resolves true when the action button is clicked.
 * Render `dialog` once in the component.
 *
 * @returns `[ReactNode, (ask: ConfirmAsk) => Promise<boolean>]` result.
 */
export function useConfirm(): [ReactNode, (ask: ConfirmAsk) => Promise<boolean>, () => void] {
  const [ask, setAsk] = useState<ConfirmAsk | null>(null);
  const resolve = useRef<((ok: boolean) => void) | null>(null);
  const confirm = useCallback(
    (next: ConfirmAsk) =>
      new Promise<boolean>((res) => {
        if (resolve.current) resolve.current(false);
        resolve.current = res;
        setAsk(next);
      }),
    [],
  );
  const close = useCallback((ok: boolean) => {
    const fn = resolve.current;
    resolve.current = null;
    setAsk(null);
    fn?.(ok);
  }, []);
  const dismiss = useCallback(() => close(false), [close]);
  useBackLayer(ask !== null, dismiss);

  const wide = isWideDialog(ask?.maxWidth);
  const dialogStyle =
    wide && ask?.maxWidth
      ? ({ '--dk-dialog-max-width': ask.maxWidth } as CSSProperties)
      : undefined;

  const dialog = (
    <OverlayHost open={ask !== null}>
      <Dialog
        open
        headline={ask?.title}
        size="medium"
        className={wide ? 'dk-dialog-wide' : undefined}
        style={dialogStyle}
        onClose={() => close(false)}
        actions={
          <>
            <Button variant="text" onClick={() => close(false)}>
              Cancel
            </Button>
            <Button
              variant="filled"
              className={ask?.color === 'red' ? 'dk-tone-error' : undefined}
              disabled={ask?.actionDisabled}
              onClick={() => close(true)}
            >
              {ask?.action}
            </Button>
          </>
        }
      >
        {ask?.body}
      </Dialog>
    </OverlayHost>
  );
  return [dialog, confirm, dismiss];
}
