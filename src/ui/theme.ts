/**
 * @module web/ui/theme
 *
 * Pure-TypeScript Material Design 3 Expressive color tokens and WCAG 2.1 / CIE L* contrast helpers.
 * Zero React, CSS, or DOM imports so `node --test` executes natively without browser shims.
 */

export interface M3ColorScheme {
  readonly surfaceLowest: string;
  readonly surfaceDim: string;
  readonly surface: string;
  readonly surfaceLow: string;
  readonly surfaceContainer: string;
  readonly surfaceHigh: string;
  readonly surfaceHighest: string;
  readonly surfaceBright: string;
  readonly surfaceVariant: string;
  readonly surfaceTint: string;
  readonly onSurface: string;
  readonly onSurfaceVariant: string;
  readonly outline: string;
  readonly outlineVariant: string;
  readonly shadow: string;
  readonly scrim: string;
  readonly inverseSurface: string;
  readonly inverseOnSurface: string;
  readonly inversePrimary: string;
  readonly primary: string;
  readonly onPrimary: string;
  readonly primaryContainer: string;
  readonly onPrimaryContainer: string;
  readonly primaryFixed: string;
  readonly primaryFixedDim: string;
  readonly onPrimaryFixed: string;
  readonly onPrimaryFixedVariant: string;
  readonly secondary: string;
  readonly onSecondary: string;
  readonly secondaryContainer: string;
  readonly onSecondaryContainer: string;
  readonly secondaryFixed: string;
  readonly secondaryFixedDim: string;
  readonly onSecondaryFixed: string;
  readonly onSecondaryFixedVariant: string;
  readonly tertiary: string;
  readonly onTertiary: string;
  readonly tertiaryContainer: string;
  readonly onTertiaryContainer: string;
  readonly tertiaryFixed: string;
  readonly tertiaryFixedDim: string;
  readonly onTertiaryFixed: string;
  readonly onTertiaryFixedVariant: string;
  readonly success: string;
  readonly onSuccess: string;
  readonly successContainer: string;
  readonly onSuccessContainer: string;
  readonly warning: string;
  readonly onWarning: string;
  readonly warningContainer: string;
  readonly onWarningContainer: string;
  readonly error: string;
  readonly onError: string;
  readonly errorContainer: string;
  readonly onErrorContainer: string;
  readonly info: string;
  readonly onInfo: string;
}

export const M3_LIGHT = {
  surfaceLowest: '#FFFFFF',
  surfaceDim: '#D7DAE0',
  surface: '#F7F9FC',
  surfaceLow: '#F1F4F9',
  surfaceContainer: '#EBEEF3',
  surfaceHigh: '#E6E8EE',
  surfaceHighest: '#E0E2E8',
  surfaceBright: '#F7F9FC',
  surfaceVariant: '#DEE3EB',
  surfaceTint: '#00639B',
  onSurface: '#181C20',
  onSurfaceVariant: '#42474E',
  outline: '#72777F',
  outlineVariant: '#C2C7CF',
  shadow: '#000000',
  scrim: '#000000',
  inverseSurface: '#2D3135',
  inverseOnSurface: '#EFF1F6',
  inversePrimary: '#96CCFF',
  primary: '#00639B',
  onPrimary: '#FFFFFF',
  primaryContainer: '#CEE5FF',
  onPrimaryContainer: '#001D33',
  primaryFixed: '#CEE5FF',
  primaryFixedDim: '#96CCFF',
  onPrimaryFixed: '#001D33',
  onPrimaryFixedVariant: '#004A76',
  secondary: '#51606F',
  onSecondary: '#FFFFFF',
  secondaryContainer: '#D5E4F7',
  onSecondaryContainer: '#0E1D2A',
  secondaryFixed: '#D5E4F7',
  secondaryFixedDim: '#B9C8DA',
  onSecondaryFixed: '#0E1D2A',
  onSecondaryFixedVariant: '#3A4857',
  tertiary: '#67587A',
  onTertiary: '#FFFFFF',
  tertiaryContainer: '#EDDCFF',
  onTertiaryContainer: '#221533',
  tertiaryFixed: '#EDDCFF',
  tertiaryFixedDim: '#D2BFE7',
  onTertiaryFixed: '#221533',
  onTertiaryFixedVariant: '#4F4061',
  success: '#146E3A',
  onSuccess: '#FFFFFF',
  successContainer: '#C8F5D6',
  onSuccessContainer: '#052E15',
  warning: '#8C4F00',
  onWarning: '#FFFFFF',
  warningContainer: '#FFE0B5',
  onWarningContainer: '#341A00',
  error: '#BA1A1A',
  onError: '#FFFFFF',
  errorContainer: '#FFDAD6',
  onErrorContainer: '#410002',
  info: '#00639B',
  onInfo: '#FFFFFF',
} as const satisfies M3ColorScheme;

export const M3_DARK = {
  surfaceLowest: '#111519',
  surfaceDim: '#14181C',
  surface: '#181C20',
  surfaceLow: '#202429',
  surfaceContainer: '#262A2F',
  surfaceHigh: '#2E3339',
  surfaceHighest: '#373C42',
  surfaceBright: '#3E4349',
  surfaceVariant: '#494F57',
  surfaceTint: '#96CCFF',
  onSurface: '#E4E8EE',
  onSurfaceVariant: '#C2C7CF',
  outline: '#9398A0',
  outlineVariant: '#494F57',
  shadow: '#000000',
  scrim: '#000000',
  inverseSurface: '#E4E8EE',
  inverseOnSurface: '#2D3135',
  inversePrimary: '#00639B',
  primary: '#96CCFF',
  onPrimary: '#003353',
  primaryContainer: '#004A76',
  onPrimaryContainer: '#CEE5FF',
  primaryFixed: '#CEE5FF',
  primaryFixedDim: '#96CCFF',
  onPrimaryFixed: '#001D33',
  onPrimaryFixedVariant: '#004A76',
  secondary: '#B9C8DA',
  onSecondary: '#233240',
  secondaryContainer: '#3A4857',
  onSecondaryContainer: '#D5E4F7',
  secondaryFixed: '#D5E4F7',
  secondaryFixedDim: '#B9C8DA',
  onSecondaryFixed: '#0E1D2A',
  onSecondaryFixedVariant: '#3A4857',
  tertiary: '#D2BFE7',
  onTertiary: '#382A4A',
  tertiaryContainer: '#4F4061',
  onTertiaryContainer: '#EDDCFF',
  tertiaryFixed: '#EDDCFF',
  tertiaryFixedDim: '#D2BFE7',
  onTertiaryFixed: '#221533',
  onTertiaryFixedVariant: '#4F4061',
  success: '#7CE2A0',
  onSuccess: '#00391B',
  successContainer: '#0E532B',
  onSuccessContainer: '#C8F5D6',
  warning: '#FFB963',
  onWarning: '#4F2B00',
  warningContainer: '#703F00',
  onWarningContainer: '#FFE0B5',
  error: '#FFB4AB',
  onError: '#690005',
  errorContainer: '#93000A',
  onErrorContainer: '#FFDAD6',
  info: '#96CCFF',
  onInfo: '#003353',
} as const satisfies M3ColorScheme;

export const M3_SURFACE_LADDER = [
  'surfaceLowest',
  'surface',
  'surfaceLow',
  'surfaceContainer',
  'surfaceHigh',
  'surfaceHighest',
] as const;

export const M3_CSS_TOKEN_MAP = {
  surfaceLowest: '--mtrl-sys-color-surface-container-lowest',
  surfaceDim: '--mtrl-sys-color-surface-dim',
  surface: '--mtrl-sys-color-surface',
  surfaceLow: '--mtrl-sys-color-surface-container-low',
  surfaceContainer: '--mtrl-sys-color-surface-container',
  surfaceHigh: '--mtrl-sys-color-surface-container-high',
  surfaceHighest: '--mtrl-sys-color-surface-container-highest',
  surfaceBright: '--mtrl-sys-color-surface-bright',
  surfaceVariant: '--mtrl-sys-color-surface-variant',
  surfaceTint: '--mtrl-sys-color-surface-tint',
  onSurface: '--mtrl-sys-color-on-surface',
  onSurfaceVariant: '--mtrl-sys-color-on-surface-variant',
  outline: '--mtrl-sys-color-outline',
  outlineVariant: '--mtrl-sys-color-outline-variant',
  shadow: '--mtrl-sys-color-shadow',
  scrim: '--mtrl-sys-color-scrim',
  inverseSurface: '--mtrl-sys-color-inverse-surface',
  inverseOnSurface: '--mtrl-sys-color-inverse-on-surface',
  inversePrimary: '--mtrl-sys-color-inverse-primary',
  primary: '--mtrl-sys-color-primary',
  onPrimary: '--mtrl-sys-color-on-primary',
  primaryContainer: '--mtrl-sys-color-primary-container',
  onPrimaryContainer: '--mtrl-sys-color-on-primary-container',
  primaryFixed: '--mtrl-sys-color-primary-fixed',
  primaryFixedDim: '--mtrl-sys-color-primary-fixed-dim',
  onPrimaryFixed: '--mtrl-sys-color-on-primary-fixed',
  onPrimaryFixedVariant: '--mtrl-sys-color-on-primary-fixed-variant',
  secondary: '--mtrl-sys-color-secondary',
  onSecondary: '--mtrl-sys-color-on-secondary',
  secondaryContainer: '--mtrl-sys-color-secondary-container',
  onSecondaryContainer: '--mtrl-sys-color-on-secondary-container',
  secondaryFixed: '--mtrl-sys-color-secondary-fixed',
  secondaryFixedDim: '--mtrl-sys-color-secondary-fixed-dim',
  onSecondaryFixed: '--mtrl-sys-color-on-secondary-fixed',
  onSecondaryFixedVariant: '--mtrl-sys-color-on-secondary-fixed-variant',
  tertiary: '--mtrl-sys-color-tertiary',
  onTertiary: '--mtrl-sys-color-on-tertiary',
  tertiaryContainer: '--mtrl-sys-color-tertiary-container',
  onTertiaryContainer: '--mtrl-sys-color-on-tertiary-container',
  tertiaryFixed: '--mtrl-sys-color-tertiary-fixed',
  tertiaryFixedDim: '--mtrl-sys-color-tertiary-fixed-dim',
  onTertiaryFixed: '--mtrl-sys-color-on-tertiary-fixed',
  onTertiaryFixedVariant: '--mtrl-sys-color-on-tertiary-fixed-variant',
  success: '--mtrl-sys-color-success',
  onSuccess: '--mtrl-sys-color-on-success',
  successContainer: '--dk-color-success-container',
  onSuccessContainer: '--dk-color-on-success-container',
  warning: '--mtrl-sys-color-warning',
  onWarning: '--mtrl-sys-color-on-warning',
  warningContainer: '--dk-color-warning-container',
  onWarningContainer: '--dk-color-on-warning-container',
  error: '--mtrl-sys-color-error',
  onError: '--mtrl-sys-color-on-error',
  errorContainer: '--mtrl-sys-color-error-container',
  onErrorContainer: '--mtrl-sys-color-on-error-container',
  info: '--mtrl-sys-color-info',
  onInfo: '--mtrl-sys-color-on-info',
} as const satisfies Record<keyof M3ColorScheme, string>;

interface RgbColor {
  readonly r: number;
  readonly g: number;
  readonly b: number;
}

const HEX_PATTERN = /^#([0-9a-fA-F]{6})$/;
const CIE_EPSILON = 216 / 24389;
const CIE_KAPPA = 24389 / 27;

function hexToRgb(hex: string): RgbColor {
  const match = HEX_PATTERN.exec(hex);
  if (!match || !match[1]) {
    throw new Error(`Invalid 6-digit hex color: "${hex}"`);
  }
  const value = Number.parseInt(match[1], 16);
  return {
    r: (value >> 16) & 0xff,
    g: (value >> 8) & 0xff,
    b: value & 0xff,
  };
}

function linearizeChannel(channel: number): number {
  const normalized = channel / 255;
  if (normalized <= 0.04045) return normalized / 12.92;
  return ((normalized + 0.055) / 1.055) ** 2.4;
}

function relativeLuminance(hex: string): number {
  const { r, g, b } = hexToRgb(hex);
  return 0.2126 * linearizeChannel(r) + 0.7152 * linearizeChannel(g) + 0.0722 * linearizeChannel(b);
}

export function contrastRatio(foregroundHex: string, backgroundHex: string): number {
  const l1 = relativeLuminance(foregroundHex);
  const l2 = relativeLuminance(backgroundHex);
  const lighter = Math.max(l1, l2);
  const darker = Math.min(l1, l2);
  return (lighter + 0.05) / (darker + 0.05);
}

export function cieLightness(hex: string): number {
  const y = relativeLuminance(hex);
  if (y > CIE_EPSILON) {
    return 116 * Math.cbrt(y) - 16;
  }
  return (CIE_KAPPA * y);
}
