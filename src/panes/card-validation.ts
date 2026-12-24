/**
 * @module web/ui/panes/card-validation
 *
 * Pure DoorKing device (card) number validation for range `00000–65405` (`0x0000–0xFF7D`).
 */

import { MAX_CARD_NUMBER, MIN_CARD_NUMBER } from '@rouing/doorking-protocol/board-1812';

export { MAX_CARD_NUMBER, MIN_CARD_NUMBER };
export const CARD_RANGE_ERROR = `Device codes are 00000-${MAX_CARD_NUMBER}`;

export type CardValidationResult =
  | { ok: true; value: string; number: number }
  | { ok: false; error: string };

/**
 * Validates and normalizes a DoorKing device (card) number (`00000–65405`).
 *
 * Accepts `"0"`, `"0000"`, `"00000"`, and numeric strings up to `"65405"`, returning the
 * zero-padded 5-digit string alongside its numeric value. Rejects empty, negative, non-numeric,
 * or out-of-range inputs (`65406+`).
 *
 * @param raw - User-entered card number text.
 * @returns Normalized 5-digit card value or validation error message.
 */
export function validateCardNumber(raw: string): CardValidationResult {
  const trimmed = raw.trim();
  if (!/^\d+$/.test(trimmed)) return { ok: false, error: CARD_RANGE_ERROR };
  const number = Number(trimmed);
  if (!Number.isInteger(number) || number < MIN_CARD_NUMBER || number > MAX_CARD_NUMBER) {
    return { ok: false, error: CARD_RANGE_ERROR };
  }
  return { ok: true, value: String(number).padStart(5, '0'), number };
}
