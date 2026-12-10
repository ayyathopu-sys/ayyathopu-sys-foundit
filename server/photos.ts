/**
 * Photo helpers shared by intake, the photo route and the vision route.
 * One place parses, checks the size and hashes a photo.
 */

export const PHOTO_LIMIT = 5_000_000;

// A data URL is about 4/3 of the byte size. Check the string first so a huge
// payload is refused before atob decodes it.
const BASE64_LIMIT = Math.ceil((PHOTO_LIMIT * 4) / 3) + 4;

const PHOTO_PATTERN = /^data:(image\/(?:jpeg|png|webp));base64,([A-Za-z0-9+/=]+)$/;

export interface Photo {
  bytes: Uint8Array;
  type: string;
  base64: string;
}

export type PhotoResult = { ok: true; photo: Photo } | { ok: false; error: string };

/** null means "no photo in the request". */
export function parsePhoto(value: unknown): PhotoResult | null {
  if (typeof value !== 'string' || !value) return null;
  const match = PHOTO_PATTERN.exec(value);
  if (!match) return { ok: false, error: 'Photo must be a JPEG, PNG or WebP image.' };
  const base64 = match[2];
  if (base64.length > BASE64_LIMIT) {
    return { ok: false, error: 'Photo is larger than 5 MB. Use a smaller image.' };
  }
  return { ok: true, photo: { bytes: base64ToBytes(base64), type: match[1], base64 } };
}

export function base64ToBytes(base64: string): Uint8Array {
  const binary = atob(base64);
  const bytes = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i += 1) bytes[i] = binary.charCodeAt(i);
  return bytes;
}

export async function sha256(bytes: Uint8Array): Promise<string> {
  const digest = await crypto.subtle.digest('SHA-256', bytes);
  return Array.from(new Uint8Array(digest))
    .map((b) => b.toString(16).padStart(2, '0'))
    .join('');
}
