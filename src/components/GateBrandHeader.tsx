// Reusable gate brand header rendering transparent icon/banner assets per surface and theme with text fallback.
import { useEffect, useState, type ElementType, type ReactNode } from 'react';
import { Box, Stack, Typography, useTheme, type SxProps, type Theme, type TypographyProps } from '@mui/material';
import type { LogoMode } from '../types.ts';
import { resolveBrandDisplay, type BrandSurface } from '../lib/branding.ts';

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
  titleVariant?: TypographyProps['variant'];
  titleComponent?: ElementType;
  titleSx?: SxProps<Theme>;
  noWrap?: boolean;
  fallback?: ReactNode;
  sx?: SxProps<Theme>;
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
  titleVariant = 'subtitle1',
  titleComponent,
  titleSx,
  noWrap = false,
  fallback,
  sx,
}: GateBrandHeaderProps) {
  const theme = useTheme();
  const isDark = forceDark ?? (theme.palette.mode === 'dark');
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
  const imgMaxHeight = isBanner && surface === 'hero' ? Math.max(baseMaxHeight, 52) : baseMaxHeight;
  const imgMaxWidth = isBanner
    ? (surface === 'hero' ? Math.max(baseMaxWidth, 320) : Math.max(baseMaxWidth, 160))
    : baseMaxWidth;

  const stackHeroBanner = surface === 'hero' && isBanner && showLogo && showName;

  const logoElement = showLogo && safeLogoUrl ? (
    <Box
      component={!showName && titleComponent ? titleComponent : 'span'}
      sx={{
        m: 0,
        display: 'inline-flex',
        alignItems: 'center',
        justifyContent: 'center',
        flexShrink: showName && !isBanner ? 0 : 1,
        minWidth: 0,
        maxWidth: '100%',
      }}
    >
      <img
        key={safeLogoUrl}
        src={safeLogoUrl}
        alt={siteName}
        onError={() => setImgFailed(true)}
        style={{
          maxHeight: imgMaxHeight,
          maxWidth: `min(${imgMaxWidth}px, 100%)`,
          width: 'auto',
          height: 'auto',
          objectFit: 'contain',
          display: 'block',
        }}
      />
    </Box>
  ) : null;

  return (
    <Stack
      direction={stackHeroBanner ? 'column' : 'row'}
      spacing={stackHeroBanner ? 0.75 : 1}
      sx={[
        { alignItems: stackHeroBanner ? 'flex-start' : 'center', minWidth: 0, maxWidth: '100%' },
        ...(Array.isArray(sx) ? sx : sx ? [sx] : []),
      ]}
    >
      {logoElement ?? fallback ?? null}
      {showName && (
        <Typography
          variant={titleVariant}
          component={titleComponent ?? 'span'}
          noWrap={noWrap}
          sx={[
            { minWidth: 0, flex: noWrap && !stackHeroBanner ? 1 : undefined },
            ...(Array.isArray(titleSx) ? titleSx : titleSx ? [titleSx] : []),
          ]}
        >
          {siteName}
        </Typography>
      )}
    </Stack>
  );
}
