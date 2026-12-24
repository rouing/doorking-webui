/**
 * @module web/ui/Surface
 *
 * Monotonic M3 surface container primitive enforcing levels L0-L4 or outlined desktop tables.
 */
import type { ComponentPropsWithoutRef, CSSProperties, ElementType, ReactNode } from 'react';

export type SurfaceLevel = 0 | 1 | 2 | 3 | 4 | 'outlined';
export type SurfaceRadius = 'none' | 'sm' | 'md' | 'lg' | 'xl' | 'pill' | 'card';

const LEVEL_CLASS: Record<SurfaceLevel, string> = {
  0: 'dk-surface-l0',
  1: 'dk-surface-l1',
  2: 'dk-surface-l2',
  3: 'dk-surface-l3',
  4: 'dk-surface-l4',
  outlined: 'dk-surface-outlined',
};

const RADIUS_CLASS: Record<SurfaceRadius, string> = {
  none: 'dk-radius-none',
  sm: 'dk-radius-sm',
  md: 'dk-radius-md',
  lg: 'dk-radius-lg',
  xl: 'dk-radius-xl',
  pill: 'dk-radius-pill',
  card: '',
};

export type SurfaceProps<T extends ElementType = 'div'> = {
  as?: T;
  level?: SurfaceLevel;
  radius?: SurfaceRadius;
  pad?: number | string;
  className?: string;
  style?: CSSProperties;
  children?: ReactNode;
} & Omit<ComponentPropsWithoutRef<T>, 'as' | 'className' | 'style' | 'children'>;

export function Surface<T extends ElementType = 'div'>({
  as,
  level = 1,
  radius = 'card',
  pad,
  className,
  style,
  children,
  ...rest
}: SurfaceProps<T>) {
  const Component: ElementType = as ?? 'div';
  const classes = ['dk-surface', LEVEL_CLASS[level], RADIUS_CLASS[radius], className]
    .filter(Boolean)
    .join(' ');
  const mergedStyle: CSSProperties | undefined =
    pad === undefined ? style : { padding: pad, ...style };
  return (
    <Component className={classes} style={mergedStyle} {...rest}>
      {children}
    </Component>
  );
}
