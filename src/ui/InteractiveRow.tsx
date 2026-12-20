/**
 * @module web/ui/InteractiveRow
 *
 * Semantic `<button type="button">` trigger for clickable cards and list rows with keyboard focus styling.
 */
import type { ComponentPropsWithRef } from 'react';

export type InteractiveRowProps = Omit<ComponentPropsWithRef<'button'>, 'type'>;

export function InteractiveRow({ className, ...rest }: InteractiveRowProps) {
  const classes = ['dk-interactive-row', className].filter(Boolean).join(' ');
  return <button type="button" className={classes} {...rest} />;
}
