import { Buffer } from 'buffer';
import jpeg from 'jpeg-js';
import { ColorProfile, NormalizedRect, RGB } from '../types/puzzle';
import {
  analyzeColorSamples,
  clamp,
  linearRgbToOklab,
  linearToSrgbByte,
  oklabDistance,
  rgbToHex,
  SRGB_LINEAR_LUT,
} from './colorAnalysis';

export interface TableSegmentationOptions {
  /**
   * 0.05..0.98 (default 0.5).
   * Higher sensitivity detects lower-contrast pieces closer to the table color.
   * Lower sensitivity rejects shadows and table texture more aggressively.
   */
  sensitivity?: number;
  /** Minimum fraction of total image area a piece must occupy (default 0.0005). */
  minAreaRatio?: number;
  /** Maximum fraction of total image area a single piece can occupy (default 0.28). */
  maxAreaRatio?: number;
  /** Minimum pixel count in the analysis buffer (default 18). */
  minPixelArea?: number;
  /**
   * Fraction of a piece's maximum interior distance transform (R) to erode away
   * from its outer boundary before measuring interior color (default 0.30, i.e. ~15% per side).
   */
  interiorErosionFraction?: number;
  /** Padding ratio added around each piece's tight bounding box for thumbnail cropping (default 0.1). */
  cropPaddingRatio?: number;
  /** Quarantine/skip pieces clipped by the outer 1% camera frame border (default true). */
  quarantineBorderPieces?: boolean;
  /** Suppress cast shadows using linearized chroma-ratio gating (default true). */
  suppressShadows?: boolean;
  /** Split touching multi-piece blobs using Half-Sample Mode + EDT watershed (default true). */
  splitTouchingPieces?: boolean;
}

export interface DetectedTablePiece {
  id: string;
  /** Tight normalized bounding box (0..1) on the table photo. */
  boundingBox: NormalizedRect;
  /** Slightly padded normalized bounding box (0..1) for clean thumbnail cropping. */
  cropBox: NormalizedRect;
  /** Number of foreground pixels in the analysis buffer. */
  pixelArea: number;
  /** Number of eroded interior pixels used for color measurement. */
  interiorPixelCount: number;
  /** Perceptual color profile extracted solely from flat-fielded, glare-trimmed interior pixels. */
  colorProfile: ColorProfile;
}

export interface TableSegmentationResult {
  pieces: DetectedTablePiece[];
  backgroundRgb: RGB;
  backgroundHex: string;
  thresholdUsed: number;
  imageWidth: number;
  imageHeight: number;
  quarantinedBorderCount: number;
  splitBlobCount: number;
}

interface RawBlob {
  pixels: number[];
  area: number;
  minX: number;
  minY: number;
  maxX: number;
  maxY: number;
  touchesBorder: boolean;
}

function medianOf(values: number[]): number {
  if (values.length === 0) return 0;
  const sorted = [...values].sort((a, b) => a - b);
  return sorted[Math.floor(sorted.length / 2)];
}

/**
 * Half-Sample Mode robust estimator (Bickel & Fruehwirth 2006) — 50% breakdown point,
 * bin-free, immune to both tiny crumbs and large touching multi-piece blobs.
 */
export function halfSampleMode(values: number[]): number {
  if (values.length === 0) return 0;
  let arr = [...values].sort((a, b) => a - b);
  while (arr.length > 3) {
    const half = Math.ceil(arr.length / 2);
    let bestStart = 0;
    let bestWidth = Infinity;
    for (let i = 0; i <= arr.length - half; i++) {
      const width = arr[i + half - 1] - arr[i];
      if (width < bestWidth) {
        bestWidth = width;
        bestStart = i;
      }
    }
    arr = arr.slice(bestStart, bestStart + half);
  }
  return arr[Math.floor(arr.length / 2)];
}

/**
 * Fast 4-connected two-pass union-find connected components on a flat Uint8Array mask.
 */
function connectedComponents(
  mask: Uint8Array,
  w: number,
  h: number
): { labels: Int32Array; count: number } {
  const n = w * h;
  const labels = new Int32Array(n);
  const parent = new Int32Array(n + 1);
  let nextLabel = 1;

  const find = (x: number): number => {
    while (parent[x] !== x) {
      parent[x] = parent[parent[x]];
      x = parent[x];
    }
    return x;
  };

  for (let y = 0; y < h; y++) {
    const row = y * w;
    for (let x = 0; x < w; x++) {
      const idx = row + x;
      if (mask[idx] === 0) continue;
      const left = x > 0 ? labels[idx - 1] : 0;
      const up = y > 0 ? labels[idx - w] : 0;
      if (left === 0 && up === 0) {
        parent[nextLabel] = nextLabel;
        labels[idx] = nextLabel++;
      } else if (left !== 0 && up === 0) {
        labels[idx] = left;
      } else if (left === 0 && up !== 0) {
        labels[idx] = up;
      } else {
        const rl = find(left);
        const ru = find(up);
        const root = rl < ru ? rl : ru;
        parent[rl] = root;
        parent[ru] = root;
        labels[idx] = root;
      }
    }
  }

  const remap = new Int32Array(nextLabel);
  let compact = 0;
  for (let i = 0; i < n; i++) {
    const l = labels[i];
    if (l === 0) continue;
    const r = find(l);
    if (remap[r] === 0) remap[r] = ++compact;
    labels[i] = remap[r];
  }
  return { labels, count: compact };
}

/**
 * Fast 2-pass Chamfer/Euclidean distance transform on a flat Uint8Array mask (O(N), zero allocs).
 */
function computeDistanceTransform(mask: Uint8Array, w: number, h: number): Float32Array {
  const n = w * h;
  const dt = new Float32Array(n);
  const INF = 1e6;
  for (let i = 0; i < n; i++) dt[i] = mask[i] ? INF : 0;

  for (let y = 0; y < h; y++) {
    const row = y * w;
    for (let x = 0; x < w; x++) {
      const idx = row + x;
      if (dt[idx] === 0) continue;
      let d = dt[idx];
      if (x > 0) d = Math.min(d, dt[idx - 1] + 1);
      if (y > 0) d = Math.min(d, dt[idx - w] + 1);
      if (x > 0 && y > 0) d = Math.min(d, dt[idx - w - 1] + 1.414);
      if (x + 1 < w && y > 0) d = Math.min(d, dt[idx - w + 1] + 1.414);
      dt[idx] = d;
    }
  }
  for (let y = h - 1; y >= 0; y--) {
    const row = y * w;
    for (let x = w - 1; x >= 0; x--) {
      const idx = row + x;
      if (dt[idx] === 0) continue;
      let d = dt[idx];
      if (x + 1 < w) d = Math.min(d, dt[idx + 1] + 1);
      if (y + 1 < h) d = Math.min(d, dt[idx + w] + 1);
      if (x + 1 < w && y + 1 < h) d = Math.min(d, dt[idx + w + 1] + 1.414);
      if (x > 0 && y + 1 < h) d = Math.min(d, dt[idx + w - 1] + 1.414);
      dt[idx] = d;
    }
  }
  return dt;
}

function buildBlob(pixels: number[], w: number, h: number, borderBand: number): RawBlob {
  let minX = w;
  let minY = h;
  let maxX = 0;
  let maxY = 0;
  let touchesBorder = false;

  for (let i = 0; i < pixels.length; i++) {
    const idx = pixels[i];
    const x = idx % w;
    const y = (idx - x) / w;
    if (x < minX) minX = x;
    if (y < minY) minY = y;
    if (x > maxX) maxX = x;
    if (y > maxY) maxY = y;
    if (
      x < borderBand ||
      y < borderBand ||
      x >= w - borderBand ||
      y >= h - borderBand
    ) {
      touchesBorder = true;
    }
  }

  return { pixels, area: pixels.length, minX, minY, maxX, maxY, touchesBorder };
}

/**
 * Segment individual puzzle pieces from a wide tabletop RGBA buffer:
 *  1. 8x6 tile-median local linear-RGB background model (eliminates vignetting & lamp gradients)
 *  2. 55th-percentile uncontaminated noise floor + chroma-weighted OKLab distance
 *  3. Linearized cast-shadow suppression gate (alpha in [0.22, 0.96] & low chroma residual)
 *  4. Border-clipped piece quarantine + Half-Sample Mode scale filter + EDT touching-piece split
 *  5. Local flat-field illumination division + 15% scale-normalized erosion (EDT >= 0.30*R)
 *     + HSV glare trimming + 2-means OKLab interior palette + gradient texture energy.
 */
export function segmentTablePiecesFromRgba(
  data: Uint8Array | Uint8ClampedArray,
  width: number,
  height: number,
  options: TableSegmentationOptions = {}
): TableSegmentationResult {
  const sensitivity = clamp(options.sensitivity ?? 0.5, 0.05, 0.98);
  const minAreaRatio = options.minAreaRatio ?? 0.0005;
  const maxAreaRatio = options.maxAreaRatio ?? 0.28;
  const minPixelArea = options.minPixelArea ?? 18;
  const erosionFraction = clamp(options.interiorErosionFraction ?? 0.3, 0.1, 0.65);
  const cropPaddingRatio = clamp(options.cropPaddingRatio ?? 0.1, 0, 0.35);
  const quarantineBorderPieces = options.quarantineBorderPieces ?? true;
  const suppressShadows = options.suppressShadows ?? true;
  const splitTouchingPieces = options.splitTouchingPieces ?? true;

  if (width <= 8 || height <= 8 || data.length < width * height * 4) {
    return {
      pieces: [],
      backgroundRgb: { r: 128, g: 128, b: 128 },
      backgroundHex: '#808080',
      thresholdUsed: 0,
      imageWidth: width,
      imageHeight: height,
      quarantinedBorderCount: 0,
      splitBlobCount: 0,
    };
  }

  const n = width * height;

  // 1. 4x3 coarse tile-median local background model in linear RGB
  //    Each tile covers ~1/12 of the frame (much larger than a single piece) so the
  //    per-tile median is always the tabletop color, never a piece interior.
  const gx = Math.min(4, Math.max(2, Math.floor(width / 32)));
  const gy = Math.min(3, Math.max(2, Math.floor(height / 32)));
  const tileR = new Float32Array(gx * gy);
  const tileG = new Float32Array(gx * gy);
  const tileB = new Float32Array(gx * gy);
  const tileLum = new Float32Array(gx * gy);
  const tileW = width / gx;
  const tileH = height / gy;
  const stride = Math.max(1, Math.floor(Math.min(width, height) / 160));

  const allTileLums: number[] = [];
  for (let ty = 0; ty < gy; ty++) {
    const y0 = Math.floor(ty * tileH);
    const y1 = Math.min(height, Math.floor((ty + 1) * tileH));
    for (let tx = 0; tx < gx; tx++) {
      const x0 = Math.floor(tx * tileW);
      const x1 = Math.min(width, Math.floor((tx + 1) * tileW));
      const rs: number[] = [];
      const gs: number[] = [];
      const bs: number[] = [];
      for (let y = y0; y < y1; y += stride) {
        for (let x = x0; x < x1; x += stride) {
          const p = (y * width + x) * 4;
          rs.push(SRGB_LINEAR_LUT[data[p]]);
          gs.push(SRGB_LINEAR_LUT[data[p + 1]]);
          bs.push(SRGB_LINEAR_LUT[data[p + 2]]);
        }
      }
      const ti = ty * gx + tx;
      const mr = medianOf(rs);
      const mg = medianOf(gs);
      const mb = medianOf(bs);
      tileR[ti] = mr;
      tileG[ti] = mg;
      tileB[ti] = mb;
      const lum = 0.2126 * mr + 0.7152 * mg + 0.0722 * mb;
      tileLum[ti] = lum;
      allTileLums.push(lum);
    }
  }

  const globalBgLinR = medianOf(Array.from(tileR));
  const globalBgLinG = medianOf(Array.from(tileG));
  const globalBgLinB = medianOf(Array.from(tileB));
  const globalBgOk = linearRgbToOklab(globalBgLinR, globalBgLinG, globalBgLinB);

  // Reject any tile whose median was hijacked by a large puzzle piece (>50% of that tile)
  for (let i = 0; i < gx * gy; i++) {
    const tOk = linearRgbToOklab(tileR[i], tileG[i], tileB[i]);
    const chromaDiff = Math.hypot(tOk.a - globalBgOk.a, tOk.b - globalBgOk.b);
    const lumDiff = Math.abs(tOk.L - globalBgOk.L);
    if (chromaDiff > 0.06 || lumDiff > 0.22) {
      tileR[i] = globalBgLinR;
      tileG[i] = globalBgLinG;
      tileB[i] = globalBgLinB;
      tileLum[i] =
        0.2126 * globalBgLinR + 0.7152 * globalBgLinG + 0.0722 * globalBgLinB;
    }
  }

  const globalBgRgb: RGB = {
    r: linearToSrgbByte(globalBgLinR),
    g: linearToSrgbByte(globalBgLinG),
    b: linearToSrgbByte(globalBgLinB),
  };
  allTileLums.sort((a, b) => a - b);
  const refBgLum = allTileLums[Math.floor(allTileLums.length * 0.75)] || 0.2;

  const sampleLocalBg = (x: number, y: number): [number, number, number] => {
    const u = clamp((x + 0.5) / tileW - 0.5, 0, gx - 1.001);
    const v = clamp((y + 0.5) / tileH - 0.5, 0, gy - 1.001);
    const x0 = Math.floor(u);
    const y0 = Math.floor(v);
    const x1 = Math.min(gx - 1, x0 + 1);
    const y1 = Math.min(gy - 1, y0 + 1);
    const fx = u - x0;
    const fy = v - y0;

    const i00 = y0 * gx + x0;
    const i10 = y0 * gx + x1;
    const i01 = y1 * gx + x0;
    const i11 = y1 * gx + x1;

    const bilerp = (arr: Float32Array) =>
      arr[i00] * (1 - fx) * (1 - fy) +
      arr[i10] * fx * (1 - fy) +
      arr[i01] * (1 - fx) * fy +
      arr[i11] * fx * fy;

    return [bilerp(tileR), bilerp(tileG), bilerp(tileB)];
  };

  // 2. Calibrate background noise floor from 55th-percentile OKLab residual
  const sampleDists: number[] = [];
  const calStride = Math.max(2, Math.floor(Math.min(width, height) / 80));
  for (let y = 0; y < height; y += calStride) {
    for (let x = 0; x < width; x += calStride) {
      const p = (y * width + x) * 4;
      const rl = SRGB_LINEAR_LUT[data[p]];
      const gl = SRGB_LINEAR_LUT[data[p + 1]];
      const bl = SRGB_LINEAR_LUT[data[p + 2]];
      const [br, bg, bb] = sampleLocalBg(x, y);
      sampleDists.push(
        oklabDistance(linearRgbToOklab(rl, gl, bl), linearRgbToOklab(br, bg, bb), 2.0)
      );
    }
  }
  sampleDists.sort((a, b) => a - b);
  const bgNoise = sampleDists[Math.floor(sampleDists.length * 0.55)] || 0.02;

  // Sensitivity 0.5 -> multiplier ~2.8; higher sensitivity lowers threshold, lower raises it
  const sensScale = 1.6 - sensitivity * 1.2; // 0.05 -> 1.54, 0.5 -> 1.0, 0.98 -> 0.42
  const distThresh = clamp(Math.max(0.055, bgNoise * 2.8) * sensScale, 0.032, 0.24);

  // 3. Foreground mask + linearized cast-shadow suppression gate
  const rawMask = new Uint8Array(n);
  for (let y = 0; y < height; y++) {
    const row = y * width;
    for (let x = 0; x < width; x++) {
      const i = row + x;
      const p = i * 4;
      const rl = SRGB_LINEAR_LUT[data[p]];
      const gl = SRGB_LINEAR_LUT[data[p + 1]];
      const bl = SRGB_LINEAR_LUT[data[p + 2]];
      const [bgR, bgG, bgB] = sampleLocalBg(x, y);

      const d = oklabDistance(
        linearRgbToOklab(rl, gl, bl),
        linearRgbToOklab(bgR, bgG, bgB),
        2.0
      );
      if (d <= distThresh) continue;

      if (suppressShadows) {
        const bgNorm2 = bgR * bgR + bgG * bgG + bgB * bgB + 1e-6;
        const bgNorm = Math.sqrt(bgNorm2);
        const alpha = (rl * bgR + gl * bgG + bl * bgB) / bgNorm2;
        if (alpha >= 0.22 && alpha <= 0.96) {
          const dr = rl - alpha * bgR;
          const dg = gl - alpha * bgG;
          const db = bl - alpha * bgB;
          const dChroma = Math.sqrt(dr * dr + dg * dg + db * db) / (bgNorm + 1e-6);
          if (dChroma < 0.11) continue;
        }
      }

      rawMask[i] = 1;
    }
  }

  // 4. 3x3 morphological majority filter (removes grain specks without bridging nearby pieces)
  const cleaned = new Uint8Array(n);
  for (let y = 1; y < height - 1; y++) {
    const row = y * width;
    for (let x = 1; x < width - 1; x++) {
      const idx = row + x;
      const sum =
        rawMask[idx - width - 1] +
        rawMask[idx - width] +
        rawMask[idx - width + 1] +
        rawMask[idx - 1] +
        rawMask[idx] +
        rawMask[idx + 1] +
        rawMask[idx + width - 1] +
        rawMask[idx + width] +
        rawMask[idx + width + 1];
      cleaned[idx] = sum >= 5 ? 1 : 0;
    }
  }

  // 5. Connected components + border quarantine + Half-Sample Mode scale filter
  const { labels, count } = connectedComponents(cleaned, width, height);
  const buckets: number[][] = Array.from({ length: count }, () => []);
  for (let i = 0; i < n; i++) {
    const l = labels[i];
    if (l > 0) buckets[l - 1].push(i);
  }

  const minAllowedPixels = Math.max(minPixelArea, Math.floor(n * minAreaRatio));
  const maxAllowedPixels = Math.floor(n * maxAreaRatio);
  const borderBand = Math.max(2, Math.round(Math.min(width, height) * 0.01));

  const rawBlobs: RawBlob[] = [];
  let quarantinedBorderCount = 0;

  for (let i = 0; i < buckets.length; i++) {
    const pix = buckets[i];
    if (pix.length < minAllowedPixels || pix.length > maxAllowedPixels) continue;
    const blob = buildBlob(pix, width, height, borderBand);
    if (quarantineBorderPieces && blob.touchesBorder) {
      quarantinedBorderCount++;
      continue;
    }
    rawBlobs.push(blob);
  }

  if (rawBlobs.length === 0) {
    return {
      pieces: [],
      backgroundRgb: globalBgRgb,
      backgroundHex: rgbToHex(globalBgRgb),
      thresholdUsed: distThresh,
      imageWidth: width,
      imageHeight: height,
      quarantinedBorderCount,
      splitBlobCount: 0,
    };
  }

  // Compute EDT once for both touching-piece splitting and interior erosion
  const dt = computeDistanceTransform(cleaned, width, height);

  // Re-estimate flat-field tile luminance strictly from background pixels (cleaned === 0)
  // so large bright pieces never contaminate the illumination surface.
  const bgTileLums: number[] = [];
  for (let ty = 0; ty < gy; ty++) {
    const y0 = Math.floor(ty * tileH);
    const y1 = Math.min(height, Math.floor((ty + 1) * tileH));
    for (let tx = 0; tx < gx; tx++) {
      const x0 = Math.floor(tx * tileW);
      const x1 = Math.min(width, Math.floor((tx + 1) * tileW));
      const lums: number[] = [];
      for (let y = y0; y < y1; y += stride) {
        for (let x = x0; x < x1; x += stride) {
          const idx = y * width + x;
          if (cleaned[idx] !== 0) continue;
          const p = idx * 4;
          lums.push(
            0.2126 * SRGB_LINEAR_LUT[data[p]] +
              0.7152 * SRGB_LINEAR_LUT[data[p + 1]] +
              0.0722 * SRGB_LINEAR_LUT[data[p + 2]]
          );
        }
      }
      const m = lums.length > 0 ? medianOf(lums) : tileLum[ty * gx + tx];
      tileLum[ty * gx + tx] = m;
      bgTileLums.push(m);
    }
  }
  bgTileLums.sort((a, b) => a - b);
  const cleanRefBgLum = bgTileLums[Math.floor(bgTileLums.length * 0.75)] || refBgLum;

  // Estimate modal single-piece area via Half-Sample Mode (only when >= 3 candidate blobs)
  const modalArea =
    rawBlobs.length >= 3 ? halfSampleMode(rawBlobs.map((b) => b.area)) : 0;

  // Helper: verify an actual EDT valley/neck exists between two candidate seeds
  // so a single large rectangular piece is never falsely split.
  const hasValleyBetween = (
    a: { x: number; y: number; dtVal: number },
    b: { x: number; y: number; dtVal: number }
  ): boolean => {
    const steps = 12;
    let minAlong = Infinity;
    for (let s = 1; s < steps; s++) {
      const t = s / steps;
      const sx = Math.round(a.x + (b.x - a.x) * t);
      const sy = Math.round(a.y + (b.y - a.y) * t);
      const val = dt[sy * width + sx];
      if (val < minAlong) minAlong = val;
    }
    return minAlong < Math.min(a.dtVal, b.dtVal) * 0.82;
  };

  // 6. Split touching multi-piece blobs (1.55x..4.5x modal area) with valley & child-area validation
  const finalBlobs: RawBlob[] = [];
  let splitBlobCount = 0;

  for (const blob of rawBlobs) {
    if (modalArea > 0) {
      if (blob.area < modalArea * 0.32 || blob.area > modalArea * 4.8) {
        continue;
      }
    }

    if (
      splitTouchingPieces &&
      modalArea > 0 &&
      blob.area >= modalArea * 1.55 &&
      blob.area <= modalArea * 4.5
    ) {
      const splitCount = Math.max(2, Math.round(blob.area / modalArea));
      const pieceSide = Math.sqrt(modalArea);
      const minSeedDist = pieceSide * 0.65;

      const seeds: Array<{ x: number; y: number; dtVal: number }> = [];
      const sortedPix = [...blob.pixels].sort((a, b) => dt[b] - dt[a]);
      for (let i = 0; i < sortedPix.length; i++) {
        if (seeds.length >= splitCount) break;
        const idx = sortedPix[i];
        if (dt[idx] < pieceSide * 0.14) break;
        const px = idx % width;
        const py = (idx - px) / width;
        const candidate = { x: px, y: py, dtVal: dt[idx] };
        let farEnough = true;
        for (let s = 0; s < seeds.length; s++) {
          if (
            Math.hypot(px - seeds[s].x, py - seeds[s].y) < minSeedDist ||
            !hasValleyBetween(seeds[s], candidate)
          ) {
            farEnough = false;
            break;
          }
        }
        if (farEnough) seeds.push(candidate);
      }

      if (seeds.length >= 2) {
        const subBuckets: number[][] = Array.from({ length: seeds.length }, () => []);
        for (let i = 0; i < blob.pixels.length; i++) {
          const idx = blob.pixels[i];
          const px = idx % width;
          const py = (idx - px) / width;
          let bestS = 0;
          let bestD = Infinity;
          for (let s = 0; s < seeds.length; s++) {
            const d = Math.hypot(px - seeds[s].x, py - seeds[s].y);
            if (d < bestD) {
              bestD = d;
              bestS = s;
            }
          }
          subBuckets[bestS].push(idx);
        }

        const validSplit = subBuckets.every(
          (b) => b.length >= modalArea * 0.55 && b.length <= modalArea * 1.55
        );
        if (validSplit) {
          splitBlobCount++;
          for (const subPix of subBuckets) {
            finalBlobs.push(buildBlob(subPix, width, height, borderBand));
          }
          continue;
        }
      }
    }

    finalBlobs.push(blob);
  }

  // Sort pieces top-to-bottom, left-to-right for predictable visual indexing
  finalBlobs.sort((a, b) => {
    const rowDiff = Math.round((a.minY - b.minY) / Math.max(12, height * 0.05));
    return rowDiff !== 0 ? rowDiff : a.minX - b.minX;
  });

  // 7. Extract flat-fielded, glare-trimmed interior colors + gradient texture energy
  const detectedPieces: DetectedTablePiece[] = finalBlobs.map((blob, idx) => {
    const bw = Math.max(1, blob.maxX - blob.minX + 1);
    const bh = Math.max(1, blob.maxY - blob.minY + 1);
    const cx = (blob.minX + blob.maxX) / 2;
    const cy = (blob.minY + blob.maxY) / 2;

    // Local flat-field illumination gain from nearest background tile
    const tx = clamp(Math.floor(cx / tileW), 0, gx - 1);
    const ty = clamp(Math.floor(cy / tileH), 0, gy - 1);
    const ffGain = clamp(cleanRefBgLum / Math.max(0.015, tileLum[ty * gx + tx]), 0.65, 1.55);

    let maxDt = 0;
    for (let i = 0; i < blob.pixels.length; i++) {
      const d = dt[blob.pixels[i]];
      if (d > maxDt) maxDt = d;
    }
    const minInteriorDt = Math.max(1.5, maxDt * erosionFraction);

    const interiorSamples: RGB[] = [];
    let gradSum = 0;
    let gradCount = 0;

    for (let i = 0; i < blob.pixels.length; i++) {
      const pIdx = blob.pixels[i];
      if (dt[pIdx] < minInteriorDt) continue;
      const p4 = pIdx * 4;
      const rl = SRGB_LINEAR_LUT[data[p4]] * ffGain;
      const gl = SRGB_LINEAR_LUT[data[p4 + 1]] * ffGain;
      const bl = SRGB_LINEAR_LUT[data[p4 + 2]] * ffGain;

      interiorSamples.push({
        r: linearToSrgbByte(rl),
        g: linearToSrgbByte(gl),
        b: linearToSrgbByte(bl),
      });

      const px = pIdx % width;
      const py = (pIdx - px) / width;
      if (px > 0 && px + 1 < width && py > 0 && py + 1 < height) {
        const up4 = (pIdx - width) * 4;
        const dn4 = (pIdx + width) * 4;
        const lUp = (data[up4] * 77 + data[up4 + 1] * 150 + data[up4 + 2] * 29) >> 8;
        const lDn = (data[dn4] * 77 + data[dn4 + 1] * 150 + data[dn4 + 2] * 29) >> 8;
        gradSum += Math.abs(lDn - lUp);
        gradCount++;
      }
    }

    // Fallback to all blob pixels if piece is very tiny
    if (interiorSamples.length < 4) {
      for (let i = 0; i < blob.pixels.length; i++) {
        const p4 = blob.pixels[i] * 4;
        interiorSamples.push({
          r: linearToSrgbByte(SRGB_LINEAR_LUT[data[p4]] * ffGain),
          g: linearToSrgbByte(SRGB_LINEAR_LUT[data[p4 + 1]] * ffGain),
          b: linearToSrgbByte(SRGB_LINEAR_LUT[data[p4 + 2]] * ffGain),
        });
      }
    }

    const textureEnergy =
      gradCount > 0 ? clamp((gradSum / gradCount / 45) * 100, 0, 100) : 0;

    const colorProfile: ColorProfile = analyzeColorSamples(
      interiorSamples,
      textureEnergy
    );

    const padX = Math.max(2, Math.round(bw * cropPaddingRatio));
    const padY = Math.max(2, Math.round(bh * cropPaddingRatio));
    const cropMinX = Math.max(0, blob.minX - padX);
    const cropMinY = Math.max(0, blob.minY - padY);
    const cropMaxX = Math.min(width - 1, blob.maxX + padX);
    const cropMaxY = Math.min(height - 1, blob.maxY + padY);

    return {
      id: `det_${idx + 1}_${blob.minX}_${blob.minY}`,
      boundingBox: {
        x: blob.minX / width,
        y: blob.minY / height,
        width: bw / width,
        height: bh / height,
      },
      cropBox: {
        x: cropMinX / width,
        y: cropMinY / height,
        width: (cropMaxX - cropMinX + 1) / width,
        height: (cropMaxY - cropMinY + 1) / height,
      },
      pixelArea: blob.area,
      interiorPixelCount: interiorSamples.length,
      colorProfile,
    };
  });

  return {
    pieces: detectedPieces,
    backgroundRgb: globalBgRgb,
    backgroundHex: rgbToHex(globalBgRgb),
    thresholdUsed: distThresh,
    imageWidth: width,
    imageHeight: height,
    quarantinedBorderCount,
    splitBlobCount,
  };
}

/**
 * Decode a base64 JPEG (downscaled analysis frame) and segment all puzzle pieces.
 */
export function segmentTablePiecesFromJpegBase64(
  base64: string,
  options: TableSegmentationOptions = {}
): TableSegmentationResult {
  const bytes = Buffer.from(base64, 'base64');
  const decoded = jpeg.decode(bytes, { useTArray: true });
  return segmentTablePiecesFromRgba(decoded.data, decoded.width, decoded.height, options);
}

// Backwards-compatible aliases used by TableScanModal and tests
export const segmentTableRgba = segmentTablePiecesFromRgba;
export const segmentTableJpegBase64 = segmentTablePiecesFromJpegBase64;
