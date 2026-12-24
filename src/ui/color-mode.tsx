/**
 * @module web/ui/color-mode
 *
 * React context exposing the active light/dark appearance mode.
 */
import { createContext, useContext, type ReactNode } from 'react';

const ColorModeContext = createContext<boolean | null>(null);

export interface ColorModeProviderProps {
  dark: boolean;
  children: ReactNode;
}

export function ColorModeProvider({ dark, children }: ColorModeProviderProps) {
  return <ColorModeContext.Provider value={dark}>{children}</ColorModeContext.Provider>;
}

export function useColorMode(): boolean {
  const dark = useContext(ColorModeContext);
  if (dark === null) {
    throw new Error('useColorMode must be used within a ColorModeProvider');
  }
  return dark;
}
