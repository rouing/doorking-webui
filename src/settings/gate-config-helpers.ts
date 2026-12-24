import type { AreaCodeMode, GateCapabilities } from '../types.ts';

export const AREA_CODE_MODE_LABELS: Record<AreaCodeMode, string> = {
  10: '10 Area Codes',
  255: '255 Area Codes',
};

const ALL_AREA_CODE_OPTIONS: readonly string[] = [
  AREA_CODE_MODE_LABELS[10],
  AREA_CODE_MODE_LABELS[255],
];

export interface AreaCodeOptionsResult {
  options: string[];
  locked: boolean;
  hidden: boolean;
  unlistedStoredValue?: string;
}

/**
 * Maps `capabilities.areaCodeModes` to Area Codes selector options, lock state, and visibility.
 * When `areaCodeModes` is empty, the field is hidden. When a single mode is listed, the field is locked
 * unless `currentValue` holds an unlisted stored value (included for display so callers can disable it).
 */
export function areaCodeOptionsFor(
  capabilities?: Partial<GateCapabilities> | null,
  currentValue?: string,
  allowStoredValue = true,
): AreaCodeOptionsResult {
  const modes = capabilities?.areaCodeModes;
  if (modes === undefined) {
    return { options: [...ALL_AREA_CODE_OPTIONS], locked: false, hidden: false };
  }
  if (modes.length === 0) {
    return { options: [], locked: false, hidden: true };
  }
  const listed = [...new Set(modes.map((mode) => AREA_CODE_MODE_LABELS[mode]))];
  const hasUnlistedStored = Boolean(
    allowStoredValue && currentValue && !listed.includes(currentValue),
  );
  if (hasUnlistedStored && currentValue) {
    return {
      options: [currentValue, ...listed],
      locked: false,
      hidden: false,
      unlistedStoredValue: currentValue,
    };
  }
  return {
    options: listed,
    locked: listed.length === 1,
    hidden: false,
  };
}

/**
 * Moves an area-code value that is not listed in `capabilities.areaCodeModes` to the first listed mode.
 */
export function normalizeAreaCodeValue(
  value: string,
  capabilities?: Partial<GateCapabilities> | null,
): string {
  const modes = capabilities?.areaCodeModes;
  if (!modes || modes.length === 0) return value;
  const listed = modes.map((mode) => AREA_CODE_MODE_LABELS[mode]);
  if (listed.includes(value)) return value;
  return listed[0] ?? value;
}

/**
 * Forces `antiPassBack: 'N'` whenever `capabilities.supportsApb === false`.
 */
export function sanitizeGateConfigForCapabilities<T extends { antiPassBack?: string }>(
  config: T,
  capabilities?: Partial<GateCapabilities> | null,
): T {
  if (capabilities?.supportsApb === false && config.antiPassBack !== 'N') {
    return { ...config, antiPassBack: 'N' };
  }
  return config;
}
