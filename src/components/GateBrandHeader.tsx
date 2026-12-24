// Reusable gate brand header rendering transparent icon/banner assets per surface and theme with text fallback.
import { useEffect, useState, type CSSProperties, type ReactNode } from 'react';
import type { LogoMode } from '../types.ts';
import { resolveBrandDisplay, type BrandSurface } from '../lib/branding.ts';
import { Inline, Typography, useColorMode, type TypographyVariant } from '../ui/index.ts';

export interface GateBrandHeaderProps {
  siteName: string;
  logoUrl?: string | null;
  logoDarkUrl?: string | null;
  bannerUrl?: string | null;
  bannerDarkUrl?: string | null;
  logoMode?: LogoMode;
  surface?: BrandSurface;
  forceDark?: boolean;
  maxHeight?: number;
  maxWidth?: number;
  titleVariant?: TypographyVariant;
  titleAs?: 'h1' | 'h2' | 'h3' | 'h4' | 'h5' | 'h6' | 'p' | 'span' | 'div';
  titleStyle?: CSSProperties;
  noWrap?: boolean;
  fallback?: ReactNode;
  style?: CSSProperties;
  className?: string;
}

// Renders a gate's icon or banner and/or site name transparently on any surface with automatic text fallback.
export function GateBrandHeader({
  siteName,
  logoUrl,
  logoDarkUrl,
  bannerUrl,
  bannerDarkUrl,
  logoMode = 'with_name',
  surface = 'compact',
  forceDark,
  maxHeight,
  maxWidth,
  titleVariant = 'titleMedium',
  titleAs = 'span',
  titleStyle,
  noWrap = false,
  fallback,
  style,
  className,
}: GateBrandHeaderProps) {
  const darkMode = useColorMode();
  const isDark = forceDark ?? darkMode;
  const [imgFailed, setImgFailed] = useState(false);

  const { safeLogoUrl, isBanner, showLogo, showName } = resolveBrandDisplay({
    logoUrl,
    logoDarkUrl,
    bannerUrl,
    bannerDarkUrl,
    surface,
    isDark,
    logoMode,
    imgFailed,
  });

  useEffect(() => {
    setImgFailed(false);
  }, [safeLogoUrl]);

  const baseMaxHeight = maxHeight ?? (surface === 'hero' ? 48 : 32);
  const baseMaxWidth = maxWidth ?? (surface === 'hero' ? 220 : 160);
  const imgMaxHeight = isBanner
    ? surface === 'hero'
      ? Math.max(baseMaxHeight, 56)
      : Math.max(baseMaxHeight, 28)
    : baseMaxHeight;
  const imgMaxWidth = isBanner
    ? surface === 'hero'
      ? Math.max(baseMaxWidth, 320)
      : Math.max(baseMaxWidth, 160)
    : baseMaxWidth;

  const LogoContainer = showName ? 'span' : titleAs;
  const logoElement =
    showLogo && safeLogoUrl ? (
      <LogoContainer
        style={{
          margin: 0,
          display: 'inline-flex',
          alignItems: 'center',
          justifyContent: 'flex-start',
          flexShrink: showName && !isBanner ? 0 : 1,
          minWidth: 0,
          maxWidth: `min(${imgMaxWidth}px, 100%)`,
        }}
      >
        <img
          key={safeLogoUrl}
          src={safeLogoUrl}
          alt={siteName}
          onError={() => setImgFailed(true)}
          style={{
            maxHeight: imgMaxHeight,
            maxWidth: '100%',
            minWidth: 0,
            width: 'auto',
            height: 'auto',
            objectFit: 'contain',
            display: 'block',
          }}
        />
      </LogoContainer>
    ) : null;

  return (
    <Inline
      as={titleAs === 'span' ? 'span' : 'div'}
      gap={8}
      align="center"
      className={className}
      style={{ minWidth: 0, maxWidth: '100%', ...style }}
    >
      {logoElement ?? fallback ?? null}
      {showName && (
        <Typography
          variant={titleVariant}
          as={titleAs}
          noWrap={noWrap}
          style={{ minWidth: 0, flex: noWrap ? 1 : undefined, ...titleStyle }}
        >
          {siteName}
        </Typography>
      )}
    </Inline>
  );
}
