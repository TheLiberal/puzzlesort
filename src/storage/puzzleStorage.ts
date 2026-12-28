import AsyncStorage from '@react-native-async-storage/async-storage';
import { Buffer } from 'buffer';
import jpeg from 'jpeg-js';
import {
  GroupingOptions,
  PieceShapeTag,
  PuzzlePiece,
  PuzzleProject,
  RGB,
} from '../types/puzzle';
import { analyzeJpegBase64 } from '../utils/colorAnalysis';
import { groupPuzzlePieces } from '../utils/grouping';

const STORAGE_KEY = '@puzzlesort/projects_v1';

export const DEFAULT_GROUPING_OPTIONS: GroupingOptions = {
  strategy: 'smart-clusters',
  clusterCount: 0, // auto-detect
  separateEdges: true,
};

export async function loadPuzzleProjects(): Promise<PuzzleProject[]> {
  try {
    const raw = await AsyncStorage.getItem(STORAGE_KEY);
    if (!raw) return [];
    const parsed = JSON.parse(raw) as PuzzleProject[];
    return Array.isArray(parsed) ? parsed : [];
  } catch (err) {
    console.warn('Failed to load puzzles from AsyncStorage:', err);
    return [];
  }
}

export async function savePuzzleProjects(projects: PuzzleProject[]): Promise<void> {
  try {
    await AsyncStorage.setItem(STORAGE_KEY, JSON.stringify(projects));
  } catch (err) {
    console.warn('Failed to save puzzles to AsyncStorage:', err);
  }
}

/**
 * Generate a real tiny JPEG data URI with a puzzle-piece-like gradient/texture
 * so the demo puzzle works 100% offline with real pixel color analysis.
 */
function createSamplePieceDataUri(primary: RGB, accent: RGB): {
  uri: string;
  base64: string;
} {
  const width = 48;
  const height = 48;
  const frameData = Buffer.alloc(width * height * 4);

  for (let y = 0; y < height; y++) {
    for (let x = 0; x < width; x++) {
      const idx = (y * width + x) * 4;
      // Subtle table border around outer 4px, textured piece inside
      const isBorder = x < 4 || x >= width - 4 || y < 4 || y >= height - 4;
      if (isBorder) {
        frameData[idx] = 226;
        frameData[idx + 1] = 232;
        frameData[idx + 2] = 240;
        frameData[idx + 3] = 255;
      } else {
        const t = ((x + y) / (width + height)) * 0.45;
        const wave = Math.sin(x * 0.4) * Math.cos(y * 0.4) * 10;
        frameData[idx] = Math.max(0, Math.min(255, Math.round(primary.r * (1 - t) + accent.r * t + wave)));
        frameData[idx + 1] = Math.max(0, Math.min(255, Math.round(primary.g * (1 - t) + accent.g * t + wave)));
        frameData[idx + 2] = Math.max(0, Math.min(255, Math.round(primary.b * (1 - t) + accent.b * t + wave)));
        frameData[idx + 3] = 255;
      }
    }
  }

  const encoded = jpeg.encode({ data: frameData, width, height }, 85);
  const base64 = Buffer.from(encoded.data).toString('base64');
  return {
    base64,
    uri: `data:image/jpeg;base64,${base64}`,
  };
}

/**
 * Build an offline sample puzzle so the user can immediately test auto-grouping,
 * moving pieces, and filtering even before photographing real pieces.
 */
export function createSamplePuzzleProject(): PuzzleProject {
  const now = Date.now();
  const puzzleId = `puz_demo_${now.toString(36)}`;

  const sampleSpecs: Array<{
    primary: RGB;
    accent: RGB;
    shapeTag: PieceShapeTag;
    note?: string;
  }> = [
    // Sky blues
    { primary: { r: 56, g: 152, b: 236 }, accent: { r: 120, g: 190, b: 250 }, shapeTag: 'corner', note: 'Top-left sky corner' },
    { primary: { r: 74, g: 168, b: 245 }, accent: { r: 140, g: 205, b: 255 }, shapeTag: 'edge', note: 'Top sky border' },
    { primary: { r: 44, g: 132, b: 222 }, accent: { r: 92, g: 170, b: 240 }, shapeTag: 'interior' },
    { primary: { r: 62, g: 146, b: 230 }, accent: { r: 112, g: 184, b: 248 }, shapeTag: 'interior' },
    // Meadow greens
    { primary: { r: 46, g: 148, b: 78 }, accent: { r: 84, g: 182, b: 104 }, shapeTag: 'interior' },
    { primary: { r: 34, g: 126, b: 64 }, accent: { r: 68, g: 162, b: 88 }, shapeTag: 'interior' },
    { primary: { r: 58, g: 162, b: 86 }, accent: { r: 98, g: 194, b: 112 }, shapeTag: 'edge', note: 'Bottom grass edge' },
    // Sunset oranges & reds
    { primary: { r: 232, g: 92, b: 48 }, accent: { r: 248, g: 148, b: 76 }, shapeTag: 'interior' },
    { primary: { r: 214, g: 64, b: 46 }, accent: { r: 242, g: 112, b: 68 }, shapeTag: 'interior' },
    { primary: { r: 242, g: 128, b: 54 }, accent: { r: 252, g: 178, b: 92 }, shapeTag: 'interior' },
    // Golden yellows
    { primary: { r: 238, g: 196, b: 52 }, accent: { r: 250, g: 222, b: 108 }, shapeTag: 'interior' },
    { primary: { r: 228, g: 184, b: 42 }, accent: { r: 244, g: 210, b: 94 }, shapeTag: 'corner', note: 'Sunlit corner' },
  ];

  const rawPieces: PuzzlePiece[] = sampleSpecs.map((spec, idx) => {
    const { uri, base64 } = createSamplePieceDataUri(spec.primary, spec.accent);
    const colorProfile = analyzeJpegBase64(base64);
    return {
      id: `piece_demo_${idx}_${now.toString(36)}`,
      puzzleId,
      photoUri: uri,
      createdAt: now - (sampleSpecs.length - idx) * 1000,
      shapeTag: spec.shapeTag,
      colorProfile,
      groupId: null,
      note: spec.note,
    };
  });

  const grouped = groupPuzzlePieces(
    puzzleId,
    rawPieces,
    [],
    DEFAULT_GROUPING_OPTIONS
  );

  return {
    id: puzzleId,
    name: 'Alpine Sunset (Demo)',
    targetPieceCount: 500,
    createdAt: now,
    updatedAt: now,
    groupingOptions: { ...DEFAULT_GROUPING_OPTIONS },
    pieces: grouped.pieces,
    groups: grouped.groups,
  };
}
