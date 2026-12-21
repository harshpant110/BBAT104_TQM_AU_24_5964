import { BadRequestException } from '@nestjs/common';
import { randomUUID } from 'node:crypto';
import { existsSync, mkdirSync, unlinkSync } from 'node:fs';
import { basename, join } from 'node:path';
import sharp from 'sharp';
import { assertValidImageSignature, uploadsDir } from './image-upload.config';

/**
 * RestroFlow image pipeline for uploaded pictures.
 *
 * Every upload is decoded and re-encoded, never stored as sent:
 *  - the bytes must be a real JPEG, PNG, WebP or GIF (signature check, then a full decode);
 *  - width and height must be within the preset's bounds, and the pixel count is capped so a
 *    small file that expands to a huge bitmap (a "decompression bomb") is refused;
 *  - the picture is turned upright from its EXIF orientation, shrunk to the preset's largest
 *    side and written as WebP (PNG for logos, which keep transparency);
 *  - all metadata (EXIF camera data, GPS location, embedded profiles and comments) is dropped,
 *    because sharp only writes metadata when asked to;
 *  - photos also get a small "-thumb" copy for grids and lists.
 * The original upload is deleted in every case, success or failure.
 */

export interface ImagePreset {
  /** Longest side of the stored picture, in pixels (never enlarged). */
  maxSide: number;
  /** Longest side of the thumbnail; no thumbnail when absent. */
  thumbSide?: number;
  /** Smallest accepted width and height of the upload. */
  minSide: number;
  format: 'webp' | 'png';
}

export const IMAGE_PRESETS = {
  /** Website hero, food and gallery photos. */
  photo: { maxSide: 1920, thumbSide: 480, minSide: 200, format: 'webp' },
  /** Menu item pictures (POS, QR menu, kiosk, website). */
  menuItem: { maxSide: 1200, thumbSide: 400, minSide: 100, format: 'webp' },
  /** Restaurant logo: PNG keeps transparency and prints well. */
  logo: { maxSide: 1024, minSide: 32, format: 'png' },
  /** Internal evidence photos (waste entries). */
  internal: { maxSide: 1600, minSide: 64, format: 'webp' },
} as const satisfies Record<string, ImagePreset>;

/** Longest accepted side of an upload, before resizing. */
export const MAX_UPLOAD_SIDE = 10_000;
/** Largest accepted pixel count (about 40 megapixels). */
export const MAX_UPLOAD_PIXELS = 40_000_000;
const WEBP_QUALITY = 82;

/** Internal (staff-only) files live here: a dot folder inside the uploads volume, so backups keep
 * them, and the public static file server never serves dot paths. See main.ts. */
export function privateUploadsDir(): string {
  const dir = join(uploadsDir(), '.private');
  if (!existsSync(dir)) mkdirSync(dir, { recursive: true, mode: 0o750 });
  return dir;
}

export const PUBLIC_UPLOAD_PREFIX = '/api/uploads/';
export const INTERNAL_FILE_PREFIX = '/api/v1/internal-files/';

export interface ProcessedImage {
  url: string;
  thumbnailUrl: string | null;
  width: number;
  height: number;
  bytes: number;
}

function removeQuietly(path: string) {
  try {
    unlinkSync(path);
  } catch {
    /* already gone */
  }
}

/**
 * Validates and optimizes a multer upload, then deletes the original.
 * `visibility: 'internal'` stores it in the private folder, reachable only through the
 * authenticated internal-files endpoint.
 */
export async function processUploadedImage(
  file: Express.Multer.File,
  preset: ImagePreset,
  visibility: 'public' | 'internal' = 'public',
): Promise<ProcessedImage> {
  try {
    // Fast rejection of non-images (also deletes the file).
    assertValidImageSignature(file.path);
    let meta: sharp.Metadata;
    try {
      meta = await sharp(file.path, {
        limitInputPixels: MAX_UPLOAD_PIXELS,
      }).metadata();
    } catch {
      throw new BadRequestException(
        'The picture could not be read. Use a JPG, PNG, WebP or GIF file.',
      );
    }
    const w = meta.width ?? 0;
    const h = meta.pageHeight ?? meta.height ?? 0;
    if (w < preset.minSide || h < preset.minSide) {
      throw new BadRequestException(
        `The picture is too small (${w}×${h}). It must be at least ${preset.minSide}×${preset.minSide} pixels.`,
      );
    }
    if (
      w > MAX_UPLOAD_SIDE ||
      h > MAX_UPLOAD_SIDE ||
      w * h > MAX_UPLOAD_PIXELS
    ) {
      throw new BadRequestException(
        `The picture is too large (${w}×${h}). Use one up to ${MAX_UPLOAD_SIDE} pixels on its longest side.`,
      );
    }

    const dir = visibility === 'internal' ? privateUploadsDir() : uploadsDir();
    const id = randomUUID();
    const ext = preset.format;
    const name = `${id}.${ext}`;
    const out = join(dir, name);
    const encode = (img: sharp.Sharp) =>
      ext === 'png'
        ? img.png({ compressionLevel: 9, palette: false })
        : img.webp({ quality: WEBP_QUALITY });
    const base = () =>
      sharp(file.path, {
        limitInputPixels: MAX_UPLOAD_PIXELS,
        animated: false, // animated GIF/WebP: first frame only
      }).rotate();

    let info: sharp.OutputInfo;
    try {
      info = await encode(
        base().resize({
          width: preset.maxSide,
          height: preset.maxSide,
          fit: 'inside',
          withoutEnlargement: true,
        }),
      ).toFile(out);
    } catch {
      removeQuietly(out);
      throw new BadRequestException(
        'The picture could not be processed. Try another file.',
      );
    }

    let thumbnailUrl: string | null = null;
    if (preset.thumbSide) {
      const thumbName = `${id}-thumb.${ext}`;
      try {
        await encode(
          base().resize({
            width: preset.thumbSide,
            height: preset.thumbSide,
            fit: 'inside',
            withoutEnlargement: true,
          }),
        ).toFile(join(dir, thumbName));
        thumbnailUrl = urlFor(thumbName, visibility);
      } catch {
        // A missing thumbnail only means the full picture is used instead.
        thumbnailUrl = null;
      }
    }

    return {
      url: urlFor(name, visibility),
      thumbnailUrl,
      width: info.width,
      height: info.height,
      bytes: info.size,
    };
  } finally {
    removeQuietly(file.path);
  }
}

function urlFor(name: string, visibility: 'public' | 'internal') {
  return (
    (visibility === 'internal' ? INTERNAL_FILE_PREFIX : PUBLIC_UPLOAD_PREFIX) +
    name
  );
}

/** "/api/uploads/<id>.webp" -> "/api/uploads/<id>-thumb.webp" when that file exists, else null. */
export function thumbnailUrlFor(url: string | null | undefined): string | null {
  if (!url || !url.startsWith(PUBLIC_UPLOAD_PREFIX)) return null;
  const name = basename(url);
  const m = /^([A-Za-z0-9-]+)\.(webp|png|jpe?g)$/.exec(name);
  if (!m || m[1].endsWith('-thumb')) return null;
  const thumb = `${m[1]}-thumb.${m[2]}`;
  return existsSync(join(uploadsDir(), thumb))
    ? PUBLIC_UPLOAD_PREFIX + thumb
    : null;
}

/** File name of the thumbnail that belongs to an upload name, for clean-up. */
export function thumbnailNameFor(name: string): string | null {
  const m = /^([A-Za-z0-9-]+)\.(webp|png|jpe?g)$/.exec(name);
  if (!m || m[1].endsWith('-thumb')) return null;
  return `${m[1]}-thumb.${m[2]}`;
}
