import { Buffer } from 'buffer';
import jpeg from 'jpeg-js';
import { ColorProfile, HSL, LabColor, OKLabColor, RGB } from '../types/puzzle';

export function clamp(value: number, min: number, max: number): number {
  return Math.max(min, Math.min(max, value));
}

export function rgbToHex({ r, g, b }: RGB): string {
  const toHex = (n: number) => clamp(Math.round(n), 0, 255).toString(16).padStart(2, '0');
  return `#${toHex(r)}${toHex(g)}${toHex(b)}`.toUpperCase();
}

export function hexToRgb(hex: string): RGB {
  const clean = hex.replace('#', '');
  if (clean.length !== 6) {
    return { r: 128, g: 128, b: 128 };
  }
  const num = parseInt(clean, 16);
  return {
    r: (num >> 16) & 255,
    g: (num >> 8) & 255,
    b: num & 255,
  };
}

export function rgbToHsl({ r, g, b }: RGB): HSL {
  const rn = r / 255;
  const gn = g / 255;
  const bn = b / 255;
  const max = Math.max(rn, gn, bn);
  const min = Math.min(rn, gn, bn);
  const delta = max - min;
  const l = (max + min) / 2;

  let h = 0;
  let s = 0;

  if (delta !== 0) {
    s = delta / (1 - Math.abs(2 * l - 1));
    switch (max) {
      case rn:
        h = ((gn - bn) / delta) % 6;
        break;
      case gn:
        h = (bn - rn) / delta + 2;
        break;
      case bn:
        h = (rn - gn) / delta + 4;
        break;
    }
    h *= 60;
    if (h < 0) h += 360;
  }

  return {
    h: Math.round(h),
    s: Math.round(s * 100),
    l: Math.round(l * 100),
  };
}

/**
 * Precomputed 256-entry sRGB (0..255) -> linear RGB Float32 LUT.
 * Eliminates per-pixel Math.pow calls for ~4.7x faster Hermes/V8 image passes.
 */
export const SRGB_LINEAR_LUT = new Float32Array(256);
for (let i = 0; i < 256; i++) {
  const v = i / 255;
  SRGB_LINEAR_LUT[i] = v <= 0.04045 ? v / 12.92 : Math.pow((v + 0.055) / 1.055, 2.4);
}

export function linearToSrgbByte(x: number): number {
  const clamped = x <= 0 ? 0 : x >= 1 ? 1 : x;
  const s =
    clamped <= 0.0031308
      ? 12.92 * clamped
      : 1.055 * Math.pow(clamped, 1 / 2.4) - 0.055;
  return clamp(Math.round(s * 255), 0, 255);
}

/**
 * Ottosson's exact linear sRGB -> OKLab transform.
 * Fixes CIELAB's blue-to-purple hue shift while keeping fast Euclidean distance.
 */
export function linearRgbToOklab(rl: number, gl: number, bl: number): OKLabColor {
  const l = Math.cbrt(Math.max(0, 0.4122214708 * rl + 0.5363325363 * gl + 0.0514459929 * bl));
  const m = Math.cbrt(Math.max(0, 0.2119034982 * rl + 0.6806995451 * gl + 0.1073969566 * bl));
  const s = Math.cbrt(Math.max(0, 0.0883024619 * rl + 0.2817188376 * gl + 0.6299787005 * bl));
  return {
    L: 0.2104542553 * l + 0.793617785 * m - 0.0040720468 * s,
    a: 1.9779984951 * l - 2.428592205 * m + 0.4505937099 * s,
    b: 0.0259040371 * l + 0.7827717662 * m - 0.808675766 * s,
  };
}

export function rgbToOklab({ r, g, b }: RGB): OKLabColor {
  return linearRgbToOklab(
    SRGB_LINEAR_LUT[clamp(Math.round(r), 0, 255)],
    SRGB_LINEAR_LUT[clamp(Math.round(g), 0, 255)],
    SRGB_LINEAR_LUT[clamp(Math.round(b), 0, 255)]
  );
}

export function oklabDistance(
  c1: OKLabColor,
  c2: OKLabColor,
  chromaWeight = 1.0
): number {
  const dL = c1.L - c2.L;
  const da = c1.a - c2.a;
  const db = c1.b - c2.b;
  return Math.sqrt(dL * dL + chromaWeight * (da * da + db * db));
}

/**
 * Convert sRGB (0..255) to perceptual CIELAB (D65 illuminant).
 */
export function rgbToLab({ r, g, b }: RGB): LabColor {
  const rl = SRGB_LINEAR_LUT[clamp(Math.round(r), 0, 255)];
  const gl = SRGB_LINEAR_LUT[clamp(Math.round(g), 0, 255)];
  const bl = SRGB_LINEAR_LUT[clamp(Math.round(b), 0, 255)];

  const x = (rl * 0.4124564 + gl * 0.3575761 + bl * 0.1804375) / 0.95047;
  const y = (rl * 0.2126729 + gl * 0.7151522 + bl * 0.072175) / 1.0;
  const z = (rl * 0.0193339 + gl * 0.119192 + bl * 0.9503041) / 1.08883;

  const f = (t: number) => (t > 0.008856 ? Math.cbrt(t) : 7.787 * t + 16 / 116);

  const fx = f(x);
  const fy = f(y);
  const fz = f(z);

  return {
    L: 116 * fy - 16,
    a: 500 * (fx - fy),
    b: 200 * (fy - fz),
  };
}

/**
 * Euclidean Delta-E (CIE76) distance in Lab space.
 */
export function labDistance(c1: LabColor, c2: LabColor): number {
  const dL = c1.L - c2.L;
  const da = c1.a - c2.a;
  const db = c1.b - c2.b;
  return Math.sqrt(dL * dL + da * da + db * db);
}

/**
 * Maps an HSL color to a human-friendly puzzle group label.
 */
export function describeColorFamily(hsl: HSL): string {
  const { h, s, l } = hsl;

  if (l <= 16) return 'Deep Black & Shadow';
  if (l >= 88 && s <= 22) return 'Bright White & Cream';
  if (s <= 14) {
    if (l < 40) return 'Charcoal Gray';
    if (l < 70) return 'Neutral Gray';
    return 'Silver & Light Gray';
  }

  if (h >= 15 && h <= 45 && l < 42 && s < 68) {
    return 'Earth & Brown';
  }

  if (h < 15 || h >= 345) return l < 42 ? 'Deep Crimson' : 'Red & Coral';
  if (h < 40) return l > 65 ? 'Peach & Sand' : 'Warm Orange';
  if (h < 68) return l > 68 ? 'Pale Yellow' : 'Gold & Yellow';
  if (h < 155) return l < 38 ? 'Forest Green' : 'Leaf & Meadow Green';
  if (h < 195) return 'Teal & Turquoise';
  if (h < 245) return l > 62 ? 'Sky Blue' : 'Deep Blue';
  if (h < 285) return 'Indigo & Violet';
  if (h < 325) return 'Purple & Magenta';
  return 'Rose & Pink';
}

export function buildColorProfileFromRgb(
  dominantRgb: RGB,
  secondaryRgb: RGB = dominantRgb,
  averageBrightness?: number,
  colorVariance = 15,
  extra?: { textureEnergy?: number; isMultiColor?: boolean }
): ColorProfile {
  const dominantHsl = rgbToHsl(dominantRgb);
  const dominantLab = rgbToLab(dominantRgb);
  const dominantOklab = rgbToOklab(dominantRgb);
  const brightness =
    averageBrightness !== undefined
      ? clamp(Math.round(averageBrightness), 0, 100)
      : dominantHsl.l;

  return {
    dominantHex: rgbToHex(dominantRgb),
    dominantRgb,
    dominantHsl,
    dominantLab,
    dominantOklab,
    secondaryHex: rgbToHex(secondaryRgb),
    averageBrightness: brightness,
    colorVariance: clamp(Math.round(colorVariance), 0, 100),
    textureEnergy:
      extra?.textureEnergy !== undefined
        ? clamp(Math.round(extra.textureEnergy), 0, 100)
        : undefined,
    isMultiColor: extra?.isMultiColor,
    colorFamily: describeColorFamily(dominantHsl),
  };
}

/**
 * Analyze raw RGBA pixel data (e.g., from a downscaled 24x24 camera thumbnail).
 * Uses center-weighted sampling so the table/background around the puzzle piece
 * has much less influence than the piece itself in the center of the guide box.
 */
export function analyzeRgbaPixels(
  data: Uint8Array | Uint8ClampedArray,
  width: number,
  height: number
): ColorProfile {
  if (width <= 0 || height <= 0 || data.length < width * height * 4) {
    return buildColorProfileFromRgb({ r: 128, g: 128, b: 128 });
  }

  const innerSamples: RGB[] = [];
  const cx = (width - 1) / 2;
  const cy = (height - 1) / 2;
  const maxDist = Math.sqrt(cx * cx + cy * cy) || 1;

  let gradSum = 0;
  let gradCount = 0;

  for (let y = 0; y < height; y++) {
    for (let x = 0; x < width; x++) {
      const dx = x - cx;
      const dy = y - cy;
      const normDist = Math.sqrt(dx * dx + dy * dy) / maxDist;
      if (normDist > 0.65) continue;

      const idx = (y * width + x) * 4;
      if (data[idx + 3] < 128) continue;

      innerSamples.push({ r: data[idx], g: data[idx + 1], b: data[idx + 2] });

      if (x + 1 < width && y + 1 < height) {
        const l0 = (data[idx] * 77 + data[idx + 1] * 150 + data[idx + 2] * 29) >> 8;
        const rIdx = idx + 4;
        const dIdx = idx + width * 4;
        const lr = (data[rIdx] * 77 + data[rIdx + 1] * 150 + data[rIdx + 2] * 29) >> 8;
        const ld = (data[dIdx] * 77 + data[dIdx + 1] * 150 + data[dIdx + 2] * 29) >> 8;
        gradSum += Math.abs(lr - l0) + Math.abs(ld - l0);
        gradCount++;
      }
    }
  }

  const textureEnergy =
    gradCount > 0 ? clamp((gradSum / gradCount / 60) * 100, 0, 100) : 0;

  return analyzeColorSamples(innerSamples, textureEnergy);
}

/**
 * Analyze an explicit list of RGB pixel samples (e.g., eroded interior pixels of
 * a segmented puzzle piece) using HSV glare trimming + 2-means OKLab clustering
 * to extract clean dominant/secondary colors and flag multi-color boundary pieces.
 */
export function analyzeColorSamples(
  samples: RGB[],
  textureEnergy?: number
): ColorProfile {
  if (samples.length === 0) {
    return buildColorProfileFromRgb({ r: 128, g: 128, b: 128 });
  }

  // 1. HSV specular glare AND-rule: exclude clipped low-saturation glare hotspots
  //    (V >= 235 && S <= 0.16) without discarding white artwork when whole piece is white.
  const nonGlare: Array<{ rgb: RGB; ok: OKLabColor; v: number }> = [];
  for (let i = 0; i < samples.length; i++) {
    const rgb = samples[i];
    const maxC = Math.max(rgb.r, rgb.g, rgb.b);
    const minC = Math.min(rgb.r, rgb.g, rgb.b);
    const sat = maxC === 0 ? 0 : (maxC - minC) / maxC;
    if (maxC >= 235 && sat <= 0.16) continue;
    nonGlare.push({ rgb, ok: rgbToOklab(rgb), v: maxC });
  }

  // If almost all pixels were bright white (genuine white sky piece), keep all samples.
  const working =
    nonGlare.length >= Math.max(4, Math.floor(samples.length * 0.25))
      ? nonGlare
      : samples.map((rgb) => ({
          rgb,
          ok: rgbToOklab(rgb),
          v: Math.max(rgb.r, rgb.g, rgb.b),
        }));

  // 2. Trim top 10% brightest pixels (>p90) when sample count is sufficient to suppress soft glare
  let trimmed = working;
  if (working.length >= 12) {
    const sorted = [...working].sort((a, b) => a.v - b.v);
    trimmed = sorted.slice(0, Math.max(6, Math.floor(sorted.length * 0.9)));
  }

  const n = trimmed.length;
  let lumSum = 0;
  let rMean = 0;
  let gMean = 0;
  let bMean = 0;
  for (let i = 0; i < n; i++) {
    const { r, g, b } = trimmed[i].rgb;
    lumSum += (0.299 * r + 0.587 * g + 0.114 * b) / 2.55;
    rMean += r;
    gMean += g;
    bMean += b;
  }
  rMean /= n;
  gMean /= n;
  bMean /= n;

  let varianceSum = 0;
  for (let i = 0; i < n; i++) {
    const { r, g, b } = trimmed[i].rgb;
    const dr = r - rMean;
    const dg = g - gMean;
    const db = b - bMean;
    varianceSum += Math.sqrt(dr * dr + dg * dg + db * db);
  }
  const colorVariance = clamp((varianceSum / n / 140) * 100, 0, 100);

  // 3. 2-means clustering in Cartesian OKLab to separate dominant vs secondary region
  //    and detect multi-color boundary pieces (e.g., half blue sky, half green tree).
  let cA = trimmed[0].ok;
  let cB = trimmed[0].ok;
  let maxSeedDist = -1;
  for (let i = 1; i < n; i++) {
    const d = oklabDistance(trimmed[0].ok, trimmed[i].ok, 1.5);
    if (d > maxSeedDist) {
      maxSeedDist = d;
      cB = trimmed[i].ok;
    }
  }

  const assign = new Uint8Array(n);
  if (maxSeedDist > 0.04 && n >= 6) {
    for (let iter = 0; iter < 6; iter++) {
      let sAL = 0, sAa = 0, sAb = 0, nA = 0;
      let sBL = 0, sBa = 0, sBb = 0, nB = 0;
      for (let i = 0; i < n; i++) {
        const dA = oklabDistance(trimmed[i].ok, cA, 1.5);
        const dB = oklabDistance(trimmed[i].ok, cB, 1.5);
        if (dA <= dB) {
          assign[i] = 0;
          sAL += trimmed[i].ok.L;
          sAa += trimmed[i].ok.a;
          sAb += trimmed[i].ok.b;
          nA++;
        } else {
          assign[i] = 1;
          sBL += trimmed[i].ok.L;
          sBa += trimmed[i].ok.a;
          sBb += trimmed[i].ok.b;
          nB++;
        }
      }
      if (nA > 0) cA = { L: sAL / nA, a: sAa / nA, b: sAb / nA };
      if (nB > 0) cB = { L: sBL / nB, a: sBa / nB, b: sBb / nB };
    }
  }

  let countA = 0;
  let countB = 0;
  for (let i = 0; i < n; i++) {
    if (assign[i] === 0) countA++;
    else countB++;
  }

  const domCluster = countA >= countB ? 0 : 1;
  const minorCount = Math.min(countA, countB);
  const minorWeight = minorCount / n;
  const splitDist = oklabDistance(cA, cB, 1.5);
  const isMultiColor = minorWeight >= 0.25 && splitDist >= 0.14;

  const clusterMedianRgb = (clusterIdx: number): RGB => {
    const rs: number[] = [];
    const gs: number[] = [];
    const bs: number[] = [];
    for (let i = 0; i < n; i++) {
      if (assign[i] === clusterIdx) {
        rs.push(trimmed[i].rgb.r);
        gs.push(trimmed[i].rgb.g);
        bs.push(trimmed[i].rgb.b);
      }
    }
    if (rs.length === 0) {
      return { r: Math.round(rMean), g: Math.round(gMean), b: Math.round(bMean) };
    }
    rs.sort((a, b) => a - b);
    gs.sort((a, b) => a - b);
    bs.sort((a, b) => a - b);
    const m = Math.floor(rs.length / 2);
    return { r: rs[m], g: gs[m], b: bs[m] };
  };

  const dominantRgb = clusterMedianRgb(domCluster);
  const secondaryRgb =
    minorCount >= 2 && splitDist >= 0.08
      ? clusterMedianRgb(1 - domCluster)
      : dominantRgb;

  return buildColorProfileFromRgb(
    dominantRgb,
    secondaryRgb,
    lumSum / n,
    colorVariance,
    { textureEnergy, isMultiColor }
  );
}

/**
 * Decode a base64 JPEG (produced by expo-image-manipulator) and extract its ColorProfile.
 */
export function analyzeJpegBase64(base64: string): ColorProfile {
  const bytes = Buffer.from(base64, 'base64');
  const decoded = jpeg.decode(bytes, { useTArray: true });
  return analyzeRgbaPixels(decoded.data, decoded.width, decoded.height);
}
