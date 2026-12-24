/**
 * @module web/ui/Typography
 *
 * M3 Expressive typography primitive mapped directly to `--mtrl-sys-typescale-*` tokens.
 */
import type { ComponentPropsWithoutRef, CSSProperties, ElementType, ReactNode } from 'react';

export type TypographyVariant =
  | 'displayLarge'
  | 'displayMedium'
  | 'displaySmall'
  | 'headlineLarge'
  | 'headlineMedium'
  | 'headlineSmall'
  | 'titleLarge'
  | 'titleMedium'
  | 'titleSmall'
  | 'bodyLarge'
  | 'bodyMedium'
  | 'bodySmall'
  | 'labelLarge'
  | 'labelMedium'
  | 'labelSmall';

export type TypographyTone = 'default' | 'muted' | 'primary' | 'success' | 'warning' | 'error';

const DEFAULT_ELEMENT: Record<TypographyVariant, ElementType> = {
  displayLarge: 'h1',
  displayMedium: 'h1',
  displaySmall: 'h2',
  headlineLarge: 'h1',
  headlineMedium: 'h2',
  headlineSmall: 'h2',
  titleLarge: 'p',
  titleMedium: 'p',
  titleSmall: 'p',
  bodyLarge: 'p',
  bodyMedium: 'p',
  bodySmall: 'p',
  labelLarge: 'span',
  labelMedium: 'span',
  labelSmall: 'span',
};

export type TypographyProps<T extends ElementType = 'p'> = {
  as?: T;
  variant?: TypographyVariant;
  tone?: TypographyTone;
  noWrap?: boolean;
  mono?: boolean;
  tabularNums?: boolean;
  className?: string;
  style?: CSSProperties;
  children?: ReactNode;
} & Omit<ComponentPropsWithoutRef<T>, 'as' | 'variant' | 'className' | 'style' | 'children'>;

export function Typography<T extends ElementType = 'p'>({
  as,
  variant = 'bodyMedium',
  tone,
  noWrap = false,
  mono = false,
  tabularNums = false,
  className,
  style,
  children,
  ...rest
}: TypographyProps<T>) {
  const Component: ElementType = as ?? DEFAULT_ELEMENT[variant];
  const classes = [
    'dk-type',
    `dk-type-${variant}`,
    tone ? `dk-type-tone-${tone}` : '',
    noWrap ? 'dk-type-nowrap' : '',
    mono ? 'dk-type-mono' : '',
    tabularNums ? 'dk-type-tabular' : '',
    className,
  ]
    .filter(Boolean)
    .join(' ');
  return (
    <Component className={classes} style={style} {...rest}>
      {children}
    </Component>
  );
}
