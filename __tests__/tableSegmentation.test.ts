import { Buffer } from 'buffer';
import jpeg from 'jpeg-js';
import { PuzzlePiece, RGB } from '../src/types/puzzle';
import { groupPuzzlePieces } from '../src/utils/grouping';
import {
  segmentTableJpegBase64,
  segmentTableRgba,
} from '../src/utils/tableSegmentation';

interface SyntheticPieceSpec {
  x: number;
  y: number;
  w: number;
  h: number;
  interior: RGB;
  border?: RGB;
  borderThickness?: number;
}

/**
 * Render a synthetic overhead table photo with optional uneven illumination
 * gradient and puzzle pieces (with optional distinct outer borders to test
 * interior color erosion).
 */
function renderSyntheticTable(
  width: number,
  height: number,
  baseTableRgb: RGB,
  pieces: SyntheticPieceSpec[],
  options: {
    lightingGradientDelta?: number; // brightness shift across X
    noiseSpeckles?: Array<{ x: number; y: number; rgb: RGB }>;
  } = {}
): Uint8Array {
  const data = new Uint8Array(width * height * 4);
  const gradDelta = options.lightingGradientDelta ?? 0;

  for (let y = 0; y < height; y++) {
    for (let x = 0; x < width; x++) {
      const idx = (y * width + x) * 4;
      const shift = Math.round(((x / Math.max(1, width - 1)) - 0.5) * gradDelta);
      data[idx] = Math.max(0, Math.min(255, baseTableRgb.r + shift));
      data[idx + 1] = Math.max(0, Math.min(255, baseTableRgb.g + shift));
      data[idx + 2] = Math.max(0, Math.min(255, baseTableRgb.b + shift));
      data[idx + 3] = 255;
    }
  }

  for (const p of pieces) {
    const bt = p.borderThickness ?? 0;
    for (let y = p.y; y < p.y + p.h; y++) {
      for (let x = p.x; x < p.x + p.w; x++) {
        if (x < 0 || x >= width || y < 0 || y >= height) continue;
        const isBorder =
          bt > 0 &&
          (x < p.x + bt ||
            x >= p.x + p.w - bt ||
            y < p.y + bt ||
            y >= p.y + p.h - bt);
        const rgb = isBorder && p.border ? p.border : p.interior;
        const idx = (y * width + x) * 4;
        data[idx] = rgb.r;
        data[idx + 1] = rgb.g;
        data[idx + 2] = rgb.b;
        data[idx + 3] = 255;
      }
    }
  }

  if (options.noiseSpeckles) {
    for (const s of options.noiseSpeckles) {
      const idx = (s.y * width + s.x) * 4;
      data[idx] = s.rgb.r;
      data[idx + 1] = s.rgb.g;
      data[idx + 2] = s.rgb.b;
      data[idx + 3] = 255;
    }
  }

  return data;
}

describe('tableSegmentation pipeline', () => {
  test('segments multiple pieces on a light table in reading order and ignores 1px noise', () => {
    const table = renderSyntheticTable(
      160,
      120,
      { r: 235, g: 235, b: 232 },
      [
        { x: 18, y: 16, w: 26, h: 24, interior: { r: 45, g: 130, b: 225 } }, // blue
        { x: 70, y: 18, w: 26, h: 24, interior: { r: 220, g: 60, b: 50 } }, // red
        { x: 120, y: 20, w: 24, h: 24, interior: { r: 42, g: 148, b: 74 } }, // green
        { x: 35, y: 74, w: 28, h: 24, interior: { r: 235, g: 195, b: 48 } }, // yellow
      ],
      {
        noiseSpeckles: [
          { x: 5, y: 5, rgb: { r: 10, g: 10, b: 10 } },
          { x: 100, y: 90, rgb: { r: 0, g: 0, b: 0 } },
        ],
      }
    );

    const result = segmentTableRgba(table, 160, 120);
    expect(result.pieces).toHaveLength(4);
    expect(result.pieces[0].colorProfile.colorFamily).toContain('Blue');
    expect(result.pieces[1].colorProfile.colorFamily).toMatch(/Red|Crimson/);
    expect(result.pieces[2].colorProfile.colorFamily).toContain('Green');
    expect(result.pieces[3].colorProfile.colorFamily).toContain('Yellow');

    // Normalized bounding boxes stay strictly within [0, 1]
    for (const piece of result.pieces) {
      expect(piece.boundingBox.x).toBeGreaterThanOrEqual(0);
      expect(piece.boundingBox.y).toBeGreaterThanOrEqual(0);
      expect(piece.boundingBox.x + piece.boundingBox.width).toBeLessThanOrEqual(1);
      expect(piece.boundingBox.y + piece.boundingBox.height).toBeLessThanOrEqual(1);
    }
  });

  test('erodes away outer border pixels so only interior color is measured', () => {
    // Pieces have a thick dark cardboard/shadow border (3px) around a bright sky-blue
    // or sunny-yellow interior on a white table. Without erosion, the dark border
    // would skew brightness/dominant color; with erosion, the interior color wins cleanly.
    const table = renderSyntheticTable(140, 100, { r: 240, g: 240, b: 240 }, [
      {
        x: 20,
        y: 25,
        w: 36,
        h: 36,
        interior: { r: 58, g: 158, b: 240 }, // Sky Blue interior
        border: { r: 28, g: 24, b: 22 }, // Dark cardboard bevel border
        borderThickness: 4,
      },
      {
        x: 82,
        y: 25,
        w: 36,
        h: 36,
        interior: { r: 242, g: 202, b: 48 }, // Gold & Yellow interior
        border: { r: 20, g: 20, b: 24 }, // Dark border
        borderThickness: 4,
      },
    ]);

    const result = segmentTableRgba(table, 140, 100);
    expect(result.pieces).toHaveLength(2);

    const bluePiece = result.pieces[0];
    const yellowPiece = result.pieces[1];

    // Interior pixel count must be strictly smaller than total segmented pixel area
    expect(bluePiece.interiorPixelCount).toBeLessThan(bluePiece.pixelArea);
    expect(bluePiece.interiorPixelCount).toBeGreaterThan(20);

    // Dominant colors match the true interiors, NOT the dark outer border
    expect(bluePiece.colorProfile.dominantRgb.b).toBeGreaterThan(210);
    expect(bluePiece.colorProfile.dominantRgb.r).toBeLessThan(90);
    expect(bluePiece.colorProfile.colorFamily).toContain('Blue');

    expect(yellowPiece.colorProfile.dominantRgb.r).toBeGreaterThan(215);
    expect(yellowPiece.colorProfile.dominantRgb.g).toBeGreaterThan(175);
    expect(yellowPiece.colorProfile.dominantRgb.b).toBeLessThan(80);
  });

  test('handles dark slate table and uneven lighting gradient cleanly', () => {
    // Dark wood/slate table with a 50-point brightness gradient from left to right
    const table = renderSyntheticTable(
      160,
      120,
      { r: 58, g: 52, b: 48 },
      [
        { x: 22, y: 30, w: 28, h: 28, interior: { r: 230, g: 225, b: 210 } }, // cream piece
        { x: 104, y: 40, w: 28, h: 28, interior: { r: 65, g: 175, b: 95 } }, // green piece
      ],
      { lightingGradientDelta: 50 }
    );

    const result = segmentTableRgba(table, 160, 120, { sensitivity: 0.5 });
    expect(result.pieces).toHaveLength(2);
    expect(result.pieces[0].colorProfile.averageBrightness).toBeGreaterThan(75);
    expect(result.pieces[1].colorProfile.colorFamily).toContain('Green');
  });

  test('sensitivity setting controls detection of low-contrast pieces', () => {
    // A subtle pale-blue piece on a light gray table
    const table = renderSyntheticTable(140, 100, { r: 215, g: 218, b: 222 }, [
      { x: 22, y: 32, w: 30, h: 30, interior: { r: 184, g: 204, b: 228 } }, // subtle low-contrast
      { x: 86, y: 32, w: 30, h: 30, interior: { r: 210, g: 50, b: 45 } }, // high-contrast red
    ]);

    const strict = segmentTableRgba(table, 140, 100, { sensitivity: 0.15 });
    const sensitive = segmentTableRgba(table, 140, 100, { sensitivity: 0.9 });

    expect(strict.pieces).toHaveLength(1);
    expect(sensitive.pieces).toHaveLength(2);
  });

  test('accumulates pieces across multiple JPEG table photos and groups them by interior CIELAB color', () => {
    // Table Photo 1: one blue piece + one red piece
    const table1Rgba = renderSyntheticTable(140, 100, { r: 236, g: 236, b: 236 }, [
      { x: 20, y: 30, w: 30, h: 30, interior: { r: 52, g: 145, b: 232 } },
      { x: 86, y: 30, w: 30, h: 30, interior: { r: 224, g: 58, b: 48 } },
    ]);
    // Table Photo 2: another blue piece + another red piece (different positions)
    const table2Rgba = renderSyntheticTable(140, 100, { r: 230, g: 228, b: 225 }, [
      { x: 25, y: 20, w: 30, h: 30, interior: { r: 214, g: 50, b: 44 } },
      { x: 88, y: 50, w: 30, h: 30, interior: { r: 64, g: 158, b: 240 } },
    ]);

    const jpeg1 = Buffer.from(
      jpeg.encode({ data: Buffer.from(table1Rgba), width: 140, height: 100 }, 90).data
    ).toString('base64');
    const jpeg2 = Buffer.from(
      jpeg.encode({ data: Buffer.from(table2Rgba), width: 140, height: 100 }, 90).data
    ).toString('base64');

    const seg1 = segmentTableJpegBase64(jpeg1);
    const seg2 = segmentTableJpegBase64(jpeg2);

    expect(seg1.pieces).toHaveLength(2);
    expect(seg2.pieces).toHaveLength(2);

    const accumulated: PuzzlePiece[] = [
      ...seg1.pieces.map((d, idx) => ({
        id: `t1_p${idx}`,
        puzzleId: 'puz_multi',
        photoUri: `file:///t1_p${idx}.jpg`,
        createdAt: 1000 + idx,
        shapeTag: 'interior' as const,
        colorProfile: d.colorProfile,
        groupId: null,
        tableLocation: {
          tablePhotoId: 'tbl_1',
          tablePhotoUri: 'file:///tbl_1.jpg',
          boundingBox: d.boundingBox,
          tableWidth: 140,
          tableHeight: 100,
          tableLabel: 'Table Photo 1',
        },
      })),
      ...seg2.pieces.map((d, idx) => ({
        id: `t2_p${idx}`,
        puzzleId: 'puz_multi',
        photoUri: `file:///t2_p${idx}.jpg`,
        createdAt: 2000 + idx,
        shapeTag: 'interior' as const,
        colorProfile: d.colorProfile,
        groupId: null,
        tableLocation: {
          tablePhotoId: 'tbl_2',
          tablePhotoUri: 'file:///tbl_2.jpg',
          boundingBox: d.boundingBox,
          tableWidth: 140,
          tableHeight: 100,
          tableLabel: 'Table Photo 2',
        },
      })),
    ];

    const grouped = groupPuzzlePieces('puz_multi', accumulated, [], {
      strategy: 'smart-clusters',
      clusterCount: 2,
      separateEdges: false,
    });

    expect(grouped.groups).toHaveLength(2);
    const byId = new Map(grouped.pieces.map((p) => [p.id, p]));

    // Blue from Table 1 (t1_p0) matches Blue from Table 2 (t2_p1)
    expect(byId.get('t1_p0')?.groupId).toBe(byId.get('t2_p1')?.groupId);
    // Red from Table 1 (t1_p1) matches Red from Table 2 (t2_p0)
    expect(byId.get('t1_p1')?.groupId).toBe(byId.get('t2_p0')?.groupId);
    // Blue and Red are in distinct groups
    expect(byId.get('t1_p0')?.groupId).not.toBe(byId.get('t1_p1')?.groupId);
  });
});
