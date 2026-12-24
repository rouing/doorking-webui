/**
 * @module web/ui/Layout
 *
 * Zero-runtime CSS-in-JS layout primitives (`Stack`, `Inline`, `Container`).
 */
import type { ComponentPropsWithoutRef, CSSProperties, ElementType } from 'react';

export type ContainerMaxWidth = 'xs' | 'sm' | 'md' | 'lg';

export interface StackProps extends ComponentPropsWithoutRef<'div'> {
  as?: ElementType;
  gap?: number | string;
  align?: CSSProperties['alignItems'];
  justify?: CSSProperties['justifyContent'];
}

export function Stack({
  as,
  gap = 12,
  align,
  justify,
  className,
  style,
  children,
  ...rest
}: StackProps) {
  const Component: ElementType = as ?? 'div';
  const classes = ['dk-stack', className].filter(Boolean).join(' ');
  const mergedStyle: CSSProperties = {
    gap,
    alignItems: align,
    justifyContent: justify,
    ...style,
  };
  return (
    <Component className={classes} style={mergedStyle} {...rest}>
      {children}
    </Component>
  );
}

export interface InlineProps extends ComponentPropsWithoutRef<'div'> {
  as?: ElementType;
  gap?: number | string;
  align?: CSSProperties['alignItems'];
  justify?: CSSProperties['justifyContent'];
  wrap?: boolean;
}

export function Inline({
  as,
  gap = 8,
  align,
  justify,
  wrap = false,
  className,
  style,
  children,
  ...rest
}: InlineProps) {
  const Component: ElementType = as ?? 'div';
  const classes = ['dk-inline', wrap ? 'dk-inline-wrap' : '', className].filter(Boolean).join(' ');
  const mergedStyle: CSSProperties = {
    gap,
    alignItems: align,
    justifyContent: justify,
    ...style,
  };
  return (
    <Component className={classes} style={mergedStyle} {...rest}>
      {children}
    </Component>
  );
}

export interface ContainerProps extends ComponentPropsWithoutRef<'div'> {
  maxWidth?: ContainerMaxWidth;
}

export function Container({ maxWidth = 'md', className, children, ...rest }: ContainerProps) {
  const classes = ['dk-container', `dk-container-${maxWidth}`, className].filter(Boolean).join(' ');
  return (
    <div className={classes} {...rest}>
      {children}
    </div>
  );
}
