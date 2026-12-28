import { Directory, File, Paths } from 'expo-file-system';
import { ImageManipulator, SaveFormat } from 'expo-image-manipulator';
import { ColorProfile } from '../types/puzzle';
import { analyzeJpegBase64, buildColorProfileFromRgb } from './colorAnalysis';

const PHOTOS_DIR_NAME = 'puzzle-photos';

function getPhotosDirectory(): Directory {
  const dir = new Directory(Paths.document, PHOTOS_DIR_NAME);
  if (!dir.exists) {
    dir.create({ intermediates: true });
  }
  return dir;
}

/**
 * Copy a temporary camera/picker photo into persistent app storage so Android
 * cache cleanup never deletes the user's puzzle pieces.
 */
export async function persistPhotoUri(sourceUri: string): Promise<string> {
  if (!sourceUri || sourceUri.startsWith('data:')) {
    return sourceUri;
  }

  try {
    const dir = getPhotosDirectory();
    const extMatch = sourceUri.match(/\.([a-zA-Z0-9]+)(?:\?|$)/);
    const ext = extMatch ? extMatch[1].toLowerCase() : 'jpg';
    const filename = `piece_${Date.now()}_${Math.random().toString(36).slice(2, 7)}.${ext}`;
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

    if (saved.base64) {
      return analyzeJpegBase64(saved.base64);
    }
  } catch (err) {
    console.warn('Color extraction failed, using neutral fallback:', err);
  }

  return buildColorProfileFromRgb({ r: 128, g: 136, b: 148 });
}
