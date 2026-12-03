// Reusable gate brand header displaying an optional custom logo with dark-mode surface and error fallback.
import { useEffect, useState, type ElementType, type ReactNode } from 'react';
import { Box, Stack, Typography, type SxProps, type Theme, type TypographyProps } from '@mui/material';
import type { LogoMode } from '../types.ts';
import { resolveBrandDisplay } from '../lib/branding.ts';

export interface GateBrandHeaderProps {
  siteName: string;
  logoUrl?: string | null;
  logoMode?: LogoMode;
  maxHeight?: number;
  maxWidth?: number;
  titleVariant?: TypographyProps['variant'];
  titleComponent?: ElementType;
  titleSx?: SxProps<Theme>;
  noWrap?: boolean;
  fallback?: ReactNode;
  sx?: SxProps<Theme>;
}

// Renders a gate's custom logo and/or site name with automatic fallback to text when the image fails to load.
export function GateBrandHeader({
  siteName,
  logoUrl,
  logoMode = 'with_name',
  maxHeight = 32,
  maxWidth = 160,
  titleVariant = 'subtitle1',
  titleComponent,
  titleSx,
  noWrap = false,
  fallback,
  sx,
}: GateBrandHeaderProps) {
  const [imgFailed, setImgFailed] = useState(false);

  useEffect(() => {
    setImgFailed(false);
  }, [logoUrl]);

  const { safeLogoUrl, showLogo, showName } = resolveBrandDisplay({ logoUrl, logoMode, imgFailed });

  const logoElement = showLogo && safeLogoUrl ? (
    <Box
      component={!showName && titleComponent ? titleComponent : 'span'}
      sx={(theme) => ({
        m: 0,
        display: 'inline-flex',
        alignItems: 'center',
        justifyContent: 'center',
        flexShrink: showName ? 0 : 1,
        minWidth: 0,
        maxWidth: '100%',
        borderRadius: 1,
        px: theme.palette.mode === 'dark' ? 0.75 : 0,
        py: theme.palette.mode === 'dark' ? 0.25 : 0,
        bgcolor: theme.palette.mode === 'dark' ? 'rgba(255, 255, 255, 0.92)' : 'transparent',
      })}
    >
      <img
        key={safeLogoUrl}
        src={safeLogoUrl}
        alt={siteName}
        onError={() => setImgFailed(true)}
        style={{
          maxHeight,
          maxWidth: `min(${maxWidth}px, 100%)`,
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
      direction="row"
      spacing={1}
      sx={[
        { alignItems: 'center', minWidth: 0, maxWidth: '100%' },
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
            { minWidth: 0, flex: noWrap ? 1 : undefined },
            ...(Array.isArray(titleSx) ? titleSx : titleSx ? [titleSx] : []),
          ]}
        >
          {siteName}
        </Typography>
      )}
    </Stack>
  );
}
