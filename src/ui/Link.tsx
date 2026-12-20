/**
 * @module web/ui/Link
 *
 * Semantic anchor (`<a>`) or button-link (`<button type="button">`) styled with `--mtrl-sys-color-primary`.
 */
import type { ComponentPropsWithoutRef, ReactNode } from 'react';

export type AnchorLinkProps = ComponentPropsWithoutRef<'a'> & {
  href: string;
  children?: ReactNode;
};

export type ButtonLinkProps = Omit<ComponentPropsWithoutRef<'button'>, 'type'> & {
  href?: undefined;
  children?: ReactNode;
};

export type LinkProps = AnchorLinkProps | ButtonLinkProps;

export function Link(props: LinkProps) {
  if ('href' in props && props.href !== undefined) {
    const { className, children, ...rest } = props;
    const classes = ['dk-link', className].filter(Boolean).join(' ');
    return (
      <a className={classes} {...rest}>
        {children}
      </a>
    );
  }
  const { className, children, ...rest } = props;
  const classes = ['dk-link', className].filter(Boolean).join(' ');
  return (
    <button type="button" className={classes} {...rest}>
      {children}
    </button>
  );
}
