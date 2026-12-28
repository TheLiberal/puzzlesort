import { Buffer } from 'buffer';
import jpeg from 'jpeg-js';
import {
  analyzeJpegBase64,
  analyzeRgbaPixels,
  describeColorFamily,
  labDistance,
  rgbToHex,
  rgbToHsl,
  rgbToLab,
} from '../src/utils/colorAnalysis';

describe('colorAnalysis', () => {
  test('converts RGB to Hex and HSL accurately', () => {
    expect(rgbToHex({ r: 37, g: 99, b: 235 })).toBe('#2563EB');
    const blueHsl = rgbToHsl({ r: 56, g: 152, b: 236 });
    expect(blueHsl.h).toBeGreaterThan(195);
    expect(blueHsl.h).toBeLessThan(225);
    expect(blueHsl.s).toBeGreaterThan(60);
  });

  test('CIELAB distance separates distinct colors and keeps similar colors close', () => {
    const sky1 = rgbToLab({ r: 60, g: 150, b: 235 });
    const sky2 = rgbToLab({ r: 72, g: 162, b: 242 });
    const red = rgbToLab({ r: 220, g: 45, b: 40 });

    expect(labDistance(sky1, sky2)).toBeLessThan(12);
    expect(labDistance(sky1, red)).toBeGreaterThan(65);
  });

  test('describes color families sensibly', () => {
    expect(describeColorFamily(rgbToHsl({ r: 15, g: 15, b: 18 }))).toBe(
      'Deep Black & Shadow'
    );
    expect(describeColorFamily(rgbToHsl({ r: 248, g: 248, b: 245 }))).toBe(
      'Bright White & Cream'
    );
    expect(describeColorFamily(rgbToHsl({ r: 42, g: 145, b: 70 }))).toContain(
      'Green'
    );
  });

  test('center-weighted pixel analysis prioritizes the puzzle piece over table background', () => {
    const width = 24;
    const height = 24;
    const data = new Uint8Array(width * height * 4);

    // Fill outer background with white table, inner 14x14 with deep forest green piece
    for (let y = 0; y < height; y++) {
      for (let x = 0; x < width; x++) {
        const idx = (y * width + x) * 4;
        const inPiece = x >= 5 && x < 19 && y >= 5 && y < 19;
        data[idx] = inPiece ? 34 : 245;
        data[idx + 1] = inPiece ? 139 : 245;
        data[idx + 2] = inPiece ? 58 : 245;
        data[idx + 3] = 255;
      }
    }

    const profile = analyzeRgbaPixels(data, width, height);
    expect(profile.colorFamily).toContain('Green');
    expect(profile.dominantRgb.g).toBeGreaterThan(profile.dominantRgb.r);
  });

  test('decodes real base64 JPEG and extracts dominant color', () => {
    const width = 16;
    const height = 16;
    const rgba = Buffer.alloc(width * height * 4);
    for (let i = 0; i < width * height; i++) {
      rgba[i * 4] = 230;
      rgba[i * 4 + 1] = 85;
      rgba[i * 4 + 2] = 45;
      rgba[i * 4 + 3] = 255;
    }
    const encoded = jpeg.encode({ data: rgba, width, height }, 90);
    const base64 = Buffer.from(encoded.data).toString('base64');

    const profile = analyzeJpegBase64(base64);
    expect(profile.dominantRgb.r).toBeGreaterThan(190);
    expect(profile.dominantRgb.b).toBeLessThan(80);
  });
});
