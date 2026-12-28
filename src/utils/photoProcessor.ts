import { Buffer } from 'buffer';
import { Directory, File, Paths } from 'expo-file-system';
import { ImageManipulator, SaveFormat } from 'expo-image-manipulator';
import jpeg from 'jpeg-js';
import { ColorProfile, NormalizedRect } from '../types/puzzle';
import { analyzeJpegBase64, buildColorProfileFromRgb, clamp } from './colorAnalysis';

const PHOTOS_DIR_NAME = 'puzzle-photos';
const TABLE_ANALYSIS_MAX_DIM = 240;
const CROPPED_PIECE_MAX_DIM = 320;

export interface DecodedTablePhoto {
  rgba: Uint8Array;
  analysisWidth: number;
  analysisHeight: number;
  originalWidth: number;
  originalHeight: number;
}

function getPhotosDirectory(): Directory {
  const dir = new Directory(Paths.document, PHOTOS_DIR_NAME);
  if (!dir.exists) {
    dir.create({ intermediates: true });
  }
  return dir;
}

/**
 * Copy a temporary camera/picker photo into persistent app storage so Android
 * cache cleanup never deletes the user's puzzle pieces or table photos.
 */
export async function persistPhotoUri(
  sourceUri: string,
  prefix = 'piece'
): Promise<string> {
  if (!sourceUri || sourceUri.startsWith('data:')) {
    return sourceUri;
  }

  try {
    const dir = getPhotosDirectory();
    const extMatch = sourceUri.match(/\.([a-zA-Z0-9]+)(?:\?|$)/);
    const ext = extMatch ? extMatch[1].toLowerCase() : 'jpg';
    const filename = `${prefix}_${Date.now()}_${Math.random().toString(36).slice(2, 7)}.${ext}`;
    const srcFile = new File(sourceUri);
    const destFile = new File(dir, filename);
    srcFile.copy(destFile);
    return destFile.uri;
  } catch {
    // Fallback to original URI if copy fails (e.g. web or content URI)
    return sourceUri;
  }
}

/**
 * Delete a persisted photo file when a piece or puzzle is removed.
 */
export function deletePersistedPhoto(uri: string): void {
  if (!uri || uri.startsWith('data:')) return;
  try {
    const file = new File(uri);
    if (file.exists) {
      file.delete();
    }
  } catch {
    // Ignore cleanup errors
  }
}

/**
 * Extract the perceptual ColorProfile of a puzzle piece photo on-device by
 * downscaling it to 24x24 JPEG and running center-weighted pixel analysis.
 */
export async function extractColorProfileFromPhoto(
  photoUri: string
): Promise<ColorProfile> {
  try {
    const context = ImageManipulator.manipulate(photoUri);
    context.resize({ width: 24, height: 24 });
    const rendered = await context.renderAsync();
    const saved = await rendered.saveAsync({
      format: SaveFormat.JPEG,
      compress: 0.9,
      base64: true,
    });
    rendered.release();
    context.release();

    if (saved.base64) {
      return analyzeJpegBase64(saved.base64);
    }
  } catch (err) {
    console.warn('Color extraction failed, using neutral fallback:', err);
  }

  return buildColorProfileFromRgb({ r: 128, g: 136, b: 148 });
}

/**
 * Decode a wide table photo into a downscaled RGBA buffer (max 240px) while
 * capturing the exact full-resolution dimensions so normalized bounding boxes
 * can be re-segmented live as the user adjusts sensitivity and later cropped
 * accurately from the full-resolution table photo.
 */
export async function decodeTablePhotoForAnalysis(
  photoUri: string
): Promise<DecodedTablePhoto> {
  // 1. Inspect full-resolution orientation-normalized dimensions
  const probeCtx = ImageManipulator.manipulate(photoUri);
  const probeRef = await probeCtx.renderAsync();
  const originalWidth = probeRef.width;
  const originalHeight = probeRef.height;
  probeRef.release();
  probeCtx.release();

  // 2. Downscale preserving aspect ratio for fast on-device segmentation
  const resizeCtx = ImageManipulator.manipulate(photoUri);
  if (originalWidth >= originalHeight) {
    resizeCtx.resize({ width: Math.min(TABLE_ANALYSIS_MAX_DIM, originalWidth) });
  } else {
    resizeCtx.resize({ height: Math.min(TABLE_ANALYSIS_MAX_DIM, originalHeight) });
  }
  const resizedRef = await resizeCtx.renderAsync();
  const saved = await resizedRef.saveAsync({
    format: SaveFormat.JPEG,
    compress: 0.88,
    base64: true,
  });
  resizedRef.release();
  resizeCtx.release();

  if (!saved.base64) {
    throw new Error('Could not decode table photo for segmentation.');
  }

  const bytes = Buffer.from(saved.base64, 'base64');
  const decoded = jpeg.decode(bytes, { useTArray: true });

  return {
    rgba: decoded.data,
    analysisWidth: decoded.width,
    analysisHeight: decoded.height,
    originalWidth,
    originalHeight,
  };
}

/**
 * Crop a single detected puzzle piece out of the full-resolution table photo,
 * cap its thumbnail size to keep storage lean, and persist it into app storage.
 */
export async function cropAndPersistPieceFromTable(
  tablePhotoUri: string,
  originalWidth: number,
  originalHeight: number,
  cropBox: NormalizedRect
): Promise<string> {
  const originX = clamp(Math.floor(cropBox.x * originalWidth), 0, Math.max(0, originalWidth - 1));
  const originY = clamp(Math.floor(cropBox.y * originalHeight), 0, Math.max(0, originalHeight - 1));
  const width = clamp(
    Math.ceil(cropBox.width * originalWidth),
    1,
    Math.max(1, originalWidth - originX)
  );
  const height = clamp(
    Math.ceil(cropBox.height * originalHeight),
    1,
    Math.max(1, originalHeight - originY)
  );

  const ctx = ImageManipulator.manipulate(tablePhotoUri);
  ctx.crop({ originX, originY, width, height });

  const maxSide = Math.max(width, height);
  if (maxSide > CROPPED_PIECE_MAX_DIM) {
    if (width >= height) {
      ctx.resize({ width: CROPPED_PIECE_MAX_DIM });
    } else {
      ctx.resize({ height: CROPPED_PIECE_MAX_DIM });
    }
  }

  const rendered = await ctx.renderAsync();
  const saved = await rendered.saveAsync({
    format: SaveFormat.JPEG,
    compress: 0.85,
  });
  rendered.release();
  ctx.release();

  const persisted = await persistPhotoUri(saved.uri, 'piece');
  if (persisted !== saved.uri) {
    deletePersistedPhoto(saved.uri);
  }
  return persisted;
}
