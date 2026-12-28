import { Buffer } from 'buffer';
import jpeg from 'jpeg-js';
import { ColorProfile, HSL, LabColor, RGB } from '../types/puzzle';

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
 * Convert sRGB (0..255) to perceptual CIELAB (D65 illuminant).
 * Clustering in CIELAB matches human color perception much better than raw RGB.
 */
export function rgbToLab({ r, g, b }: RGB): LabColor {
  const linearize = (c: number) => {
    const v = c / 255;
    return v <= 0.04045 ? v / 12.92 : Math.pow((v + 0.055) / 1.055, 2.4);
  };

  const rl = linearize(r);
  const gl = linearize(g);
  const bl = linearize(b);

  // sRGB to XYZ (D65)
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

  // Earthy / brown tones (low-mid lightness warm hues)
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
  colorVariance = 15
): ColorProfile {
  const dominantHsl = rgbToHsl(dominantRgb);
  const dominantLab = rgbToLab(dominantRgb);
  const brightness =
    averageBrightness !== undefined
      ? clamp(Math.round(averageBrightness), 0, 100)
      : dominantHsl.l;

  return {
    dominantHex: rgbToHex(dominantRgb),
    dominantRgb,
    dominantHsl,
    dominantLab,
    secondaryHex: rgbToHex(secondaryRgb),
    averageBrightness: brightness,
    colorVariance: clamp(Math.round(colorVariance), 0, 100),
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

  // Quantize into 16x16x16 color histogram bins with center-weighting
  const bins = new Map<
    string,
    { weight: number; rSum: number; gSum: number; bSum: number }
  >();

  let totalWeight = 0;
  let lumSum = 0;
  let rMean = 0;
  let gMean = 0;
  let bMean = 0;

  const cx = (width - 1) / 2;
  const cy = (height - 1) / 2;
  const maxDist = Math.sqrt(cx * cx + cy * cy) || 1;

  for (let y = 0; y < height; y++) {
    for (let x = 0; x < width; x++) {
      const idx = (y * width + x) * 4;
      const r = data[idx];
      const g = data[idx + 1];
      const b = data[idx + 2];
      const a = data[idx + 3];
      if (a < 128) continue;

      const dx = x - cx;
      const dy = y - cy;
      const normDist = Math.sqrt(dx * dx + dy * dy) / maxDist;

      // Focus heavily on the inner 65% where the puzzle piece sits
      const weight = normDist <= 0.65 ? 1.0 - normDist * 0.45 : 0.12;

      totalWeight += weight;
      const lum = (0.299 * r + 0.587 * g + 0.114 * b) / 2.55;
      lumSum += lum * weight;
      rMean += r * weight;
      gMean += g * weight;
      bMean += b * weight;

      const key = `${r >> 5}-${g >> 5}-${b >> 5}`;
      const existing = bins.get(key);
      if (existing) {
        existing.weight += weight;
        existing.rSum += r * weight;
        existing.gSum += g * weight;
        existing.bSum += b * weight;
      } else {
        bins.set(key, {
          weight,
          rSum: r * weight,
          gSum: g * weight,
          bSum: b * weight,
        });
      }
    }
  }

  if (totalWeight === 0 || bins.size === 0) {
    return buildColorProfileFromRgb({ r: 128, g: 128, b: 128 });
  }

  rMean /= totalWeight;
  gMean /= totalWeight;
  bMean /= totalWeight;

  // Compute color variance (pattern complexity) across the inner region
  let varianceSum = 0;
  let innerCount = 0;
  for (let y = 0; y < height; y++) {
    for (let x = 0; x < width; x++) {
      const dx = x - cx;
      const dy = y - cy;
      const normDist = Math.sqrt(dx * dx + dy * dy) / maxDist;
      if (normDist > 0.65) continue;

      const idx = (y * width + x) * 4;
      const dr = data[idx] - rMean;
      const dg = data[idx + 1] - gMean;
      const db = data[idx + 2] - bMean;
      varianceSum += Math.sqrt(dr * dr + dg * dg + db * db);
      innerCount++;
    }
  }

  const avgDeviation = innerCount > 0 ? varianceSum / innerCount : 0;
  // Normalize 0..150 RGB deviation to 0..100
  const colorVariance = clamp((avgDeviation / 140) * 100, 0, 100);

  // Pick top dominant and secondary distinct bins
  const sortedBins = Array.from(bins.values()).sort((a, b) => b.weight - a.weight);
  const top = sortedBins[0];
  const dominantRgb: RGB = {
    r: Math.round(top.rSum / top.weight),
    g: Math.round(top.gSum / top.weight),
    b: Math.round(top.bSum / top.weight),
  };

  let secondaryRgb = dominantRgb;
  const domLab = rgbToLab(dominantRgb);
  for (let i = 1; i < sortedBins.length; i++) {
    const candidate = sortedBins[i];
    const rgb: RGB = {
      r: Math.round(candidate.rSum / candidate.weight),
      g: Math.round(candidate.gSum / candidate.weight),
      b: Math.round(candidate.bSum / candidate.weight),
    };
    if (labDistance(domLab, rgbToLab(rgb)) >= 14) {
      secondaryRgb = rgb;
      break;
    }
  }

  return buildColorProfileFromRgb(
    dominantRgb,
    secondaryRgb,
    lumSum / totalWeight,
    colorVariance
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
