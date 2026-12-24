/**
 * @module web/ui/Skeleton
 *
 * Shimmer placeholder on `--mtrl-sys-color-surface-container-highest` with reduced-motion support.
 */
import type { ComponentPropsWithoutRef, CSSProperties } from 'react';

export type SkeletonVariant = 'text' | 'rounded' | 'circular';

export interface SkeletonProps extends ComponentPropsWithoutRef<'span'> {
  variant?: SkeletonVariant;
  width?: number | string;
  height?: number | string;
}

export function Skeleton({
  variant = 'text',
  width,
  height,
  className,
  style,
  ...rest
}: SkeletonProps) {
  const classes = ['dk-skeleton', `dk-skeleton-${variant}`, className].filter(Boolean).join(' ');
  const mergedStyle: CSSProperties = {
    width,
    height,
    ...style,
  };
  return <span aria-hidden="true" className={classes} style={mergedStyle} {...rest} />;
}
