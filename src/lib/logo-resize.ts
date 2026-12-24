// Client-side image validation and proportional PNG pre-resize for gate icon and banner slots.
import type { LogoSlot } from '../types.ts';

export const ALLOWED_LOGO_MIME_TYPES = ['image/png', 'image/jpeg', 'image/webp'] as const;
export const MAX_RAW_LOGO_BYTES = 5 * 1024 * 1024;
export const MAX_ENCODED_LOGO_BYTES = 512 * 1024;
export const MAX_LOGO_DIMENSION = 256;
export const MAX_BANNER_WIDTH = 1024;
export const MAX_BANNER_HEIGHT = 256;
export const MAX_ENCODED_BANNER_BYTES = 1024 * 1024;

const ALLOWED_MIME_SET = new Set<string>(ALLOWED_LOGO_MIME_TYPES);
const PNG_DATA_URL_PREFIX = 'data:image/png;base64,';

// Returns true when the slot uses wide banner bounds rather than square icon bounds.
export function isBannerSlot(slot: LogoSlot): boolean {
  return slot === 'banner' || slot === 'banner_dark';
}

export interface LogoDimensions {
  width: number;
  height: number;
}

export interface PreparedLogo {
  data: string;
  contentType: 'image/png';
  previewUrl: string;
  width: number;
  height: number;
  byteLength: number;
}

// Validates uploaded file MIME type and pre-resize byte size, returning an error message or null.
export function validateLogoFileMeta(contentType: string, byteSize: number): string | null {
  const mime = contentType.trim().toLowerCase();
  if (!ALLOWED_MIME_SET.has(mime)) {
    return 'Please choose a PNG, JPEG, or WebP image.';
  }
  if (!Number.isFinite(byteSize) || byteSize <= 0) {
    return 'The selected image file is empty.';
  }
  if (byteSize > MAX_RAW_LOGO_BYTES) {
    return 'Image file must be 5 MB or smaller before resizing.';
  }
  return null;
}

// Scales dimensions proportionally to fit within maxWidth x maxHeight without upscaling smaller images.
export function fitLogoDimensions(
  width: number,
  height: number,
  maxWidth = MAX_LOGO_DIMENSION,
  maxHeight = maxWidth,
): LogoDimensions {
  if (!Number.isFinite(width) || !Number.isFinite(height) || width <= 0 || height <= 0) {
    throw new Error('Could not read image dimensions.');
  }
  if (
    !Number.isFinite(maxWidth) ||
    !Number.isFinite(maxHeight) ||
    maxWidth <= 0 ||
    maxHeight <= 0
  ) {
    throw new Error('Invalid target dimensions.');
  }
  if (width <= maxWidth && height <= maxHeight) {
    return { width: Math.max(1, Math.round(width)), height: Math.max(1, Math.round(height)) };
  }
  const scale = Math.min(maxWidth / width, maxHeight / height);
  return {
    width: Math.max(1, Math.min(maxWidth, Math.round(width * scale))),
    height: Math.max(1, Math.min(maxHeight, Math.round(height * scale))),
  };
}

// Computes exact decoded byte length of a base64 string without allocating a binary buffer.
export function base64DecodedByteLength(base64: string): number {
  const clean = base64.replace(/\s+/g, '');
  if (!clean) return 0;
  let padding = 0;
  if (clean.endsWith('==')) padding = 2;
  if (!padding && clean.endsWith('=')) padding = 1;
  return Math.max(0, Math.floor((clean.length * 3) / 4) - padding);
}

// Extracts raw PNG base64 payload and decoded byte count from a canvas PNG data URL.
export function parsePngDataUrl(dataUrl: string): { base64: string; decodedBytes: number } {
  if (!dataUrl.startsWith(PNG_DATA_URL_PREFIX)) {
    throw new Error('Could not encode logo as PNG.');
  }
  const base64 = dataUrl.slice(PNG_DATA_URL_PREFIX.length);
  const decodedBytes = base64DecodedByteLength(base64);
  if (!base64 || decodedBytes <= 0) {
    throw new Error('Encoded PNG logo is empty.');
  }
  return { base64, decodedBytes };
}

interface DecodedImage {
  source: CanvasImageSource;
  width: number;
  height: number;
  cleanup: () => void;
}

function loadViaImageElement(file: File): Promise<DecodedImage> {
  return new Promise((resolve, reject) => {
    const objectUrl = URL.createObjectURL(file);
    const img = new Image();
    img.onload = () => {
      resolve({
        source: img,
        width: img.naturalWidth || img.width,
        height: img.naturalHeight || img.height,
        cleanup: () => URL.revokeObjectURL(objectUrl),
      });
    };
    img.onerror = () => {
      URL.revokeObjectURL(objectUrl);
      reject(new Error('Could not read the selected image file.'));
    };
    img.src = objectUrl;
  });
}

async function decodeImageFile(file: File): Promise<DecodedImage> {
  if (typeof createImageBitmap === 'function') {
    try {
      const bitmap = await createImageBitmap(file);
      return {
        source: bitmap,
        width: bitmap.width,
        height: bitmap.height,
        cleanup: () => bitmap.close(),
      };
    } catch {
      // Fall through to HTMLImageElement decoding when createImageBitmap rejects the format.
    }
  }
  return loadViaImageElement(file);
}

// Validates, proportionally resizes to slot PNG bounds via canvas, and enforces the decoded byte cap.
export async function prepareGateLogoUpload(
  file: File,
  slot: LogoSlot = 'icon',
): Promise<PreparedLogo> {
  const metaError = validateLogoFileMeta(file.type, file.size);
  if (metaError) throw new Error(metaError);

  const banner = isBannerSlot(slot);
  const maxWidth = banner ? MAX_BANNER_WIDTH : MAX_LOGO_DIMENSION;
  const maxHeight = banner ? MAX_BANNER_HEIGHT : MAX_LOGO_DIMENSION;
  const maxBytes = banner ? MAX_ENCODED_BANNER_BYTES : MAX_ENCODED_LOGO_BYTES;

  const decoded = await decodeImageFile(file);
  try {
    const { width, height } = fitLogoDimensions(decoded.width, decoded.height, maxWidth, maxHeight);
    const canvas = document.createElement('canvas');
    canvas.width = width;
    canvas.height = height;
    const ctx = canvas.getContext('2d');
    if (!ctx) throw new Error('Browser canvas is unavailable for image resizing.');

    ctx.imageSmoothingEnabled = true;
    ctx.imageSmoothingQuality = 'high';
    ctx.clearRect(0, 0, width, height);
    ctx.drawImage(decoded.source, 0, 0, width, height);

    const previewUrl = canvas.toDataURL('image/png');
    const { base64, decodedBytes } = parsePngDataUrl(previewUrl);
    if (decodedBytes > maxBytes) {
      const msg = banner
        ? 'The resized PNG banner exceeds the 1 MB limit. Try a simpler image or smaller file.'
        : 'The resized PNG logo exceeds the 512 KB limit. Try a simpler image or smaller file.';
      throw new Error(msg);
    }

    return {
      data: base64,
      contentType: 'image/png',
      previewUrl,
      width,
      height,
      byteLength: decodedBytes,
    };
  } finally {
    decoded.cleanup();
  }
}
