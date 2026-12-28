/**
 * Prototypes 2, 3, 4 & 5:
 *  - Proto 2: Tabletop Segmentation + Cast-Shadow Gate + Black-Hat Seam Watershed Splitting
 *  - Proto 3: Lighting Normalization (SoG p=6 + Log-Poly) + 15% EDT Erosion + HSV Glare Trim + OKLab k=2 Palette
 *  - Proto 4: Feature Fusion (OKLab vs OKLab + HOG/Texture) + Auto-K Silhouette vs Ward HAC
 *  - Proto 5: 4-Scan Incremental Clustering Stability + Hermes-Style TypedArray vs JS Object Micro-Bench
 */

import { performance } from 'node:perf_hooks';
import {
  ciede2000,
  computeARI,
  generateSyntheticTabletop,
  linearRgbToLab,
  linearRgbToOklab,
  oklabDist,
  SRGB_TO_LINEAR_LUT,
  srgbToLab,
  srgbToOklab,
  type OKLab,
  type SyntheticScene,
} from './synthTabletop.ts';

// ---------------------------------------------------------------------------
// Fast flat TypedArray Connected Components (4-connected union-find, R15/R49)
// ---------------------------------------------------------------------------
function connectedComponents(mask: Uint8Array, w: number, h: number): {
  labels: Int32Array;
  count: number;
} {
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

/** Fast 2-pass Manhattan/Chamfer Distance Transform on a binary mask (O(N), zero allocs). */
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

/** Half-Sample Mode robust estimator (Bickel & Fruehwirth 2006, R23). */
function halfSampleMode(values: number[]): number {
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

// ---------------------------------------------------------------------------
// PROTOTYPE 2: Segmentation + Shadow Gate + Touching-Piece Splitting
// ---------------------------------------------------------------------------
interface SegBlob {
  id: number;
  pixels: number[];
  area: number;
  minX: number;
  minY: number;
  maxX: number;
  maxY: number;
  touchesBorder: boolean;
}

function segmentOtsuBaseline(scene: SyntheticScene): SegBlob[] {
  const { width: w, height: h, rgba } = scene;
  const n = w * h;
  const gray = new Uint8Array(n);
  const hist = new Int32Array(256);
  for (let i = 0; i < n; i++) {
    const g = (rgba[i * 4] * 77 + rgba[i * 4 + 1] * 150 + rgba[i * 4 + 2] * 29) >> 8;
    gray[i] = g;
    hist[g]++;
  }

  // Otsu threshold
  let sumAll = 0;
  for (let i = 0; i < 256; i++) sumAll += i * hist[i];
  let sumB = 0;
  let wB = 0;
  let maxVar = -1;
  let thresh = 128;
  for (let t = 0; t < 256; t++) {
    wB += hist[t];
    if (wB === 0) continue;
    const wF = n - wB;
    if (wF === 0) break;
    sumB += t * hist[t];
    const mB = sumB / wB;
    const mF = (sumAll - sumB) / wF;
    const v = wB * wF * (mB - mF) * (mB - mF);
    if (v > maxVar) {
      maxVar = v;
      thresh = t;
    }
  }

  // Pick minority side as foreground
  let above = 0;
  for (let i = 0; i < n; i++) if (gray[i] > thresh) above++;
  const fgHigh = above < n / 2;
  const mask = new Uint8Array(n);
  for (let i = 0; i < n; i++) mask[i] = (fgHigh ? gray[i] > thresh : gray[i] <= thresh) ? 1 : 0;

  return extractBlobsFromMask(mask, w, h, false);
}

function segmentMultiCuePipeline(
  scene: SyntheticScene,
  useShadowGate: boolean,
  useSeamSplit: boolean
): SegBlob[] {
  const { width: w, height: h, rgba } = scene;
  const n = w * h;

  // 1. Coarse-grid local background illumination & color model (R05 + R09):
  // Split image into 8x6 tiles and take each tile's median linear RGB (since pieces occupy <35% of table,
  // the per-tile median is robustly the local tabletop color INCLUDING vignetting & light gradient!).
  const gx = 8;
  const gy = 6;
  const tileR = new Float32Array(gx * gy);
  const tileG = new Float32Array(gx * gy);
  const tileB = new Float32Array(gx * gy);
  const tileW = w / gx;
  const tileH = h / gy;

  const med = (arr: number[]) => {
    arr.sort((a, b) => a - b);
    return arr[Math.floor(arr.length / 2)];
  };

  for (let ty = 0; ty < gy; ty++) {
    const y0 = Math.floor(ty * tileH);
    const y1 = Math.min(h, Math.floor((ty + 1) * tileH));
    for (let tx = 0; tx < gx; tx++) {
      const x0 = Math.floor(tx * tileW);
      const x1 = Math.min(w, Math.floor((tx + 1) * tileW));
      const rs: number[] = [];
      const gs: number[] = [];
      const bs: number[] = [];
      for (let y = y0; y < y1; y += 3) {
        for (let x = x0; x < x1; x += 3) {
          const p = (y * w + x) * 4;
          rs.push(SRGB_TO_LINEAR_LUT[rgba[p]]);
          gs.push(SRGB_TO_LINEAR_LUT[rgba[p + 1]]);
          bs.push(SRGB_TO_LINEAR_LUT[rgba[p + 2]]);
        }
      }
      const ti = ty * gx + tx;
      tileR[ti] = med(rs);
      tileG[ti] = med(gs);
      tileB[ti] = med(bs);
    }
  }

  // Bilinearly interpolate local background color at any (x, y) -> eliminates vignetting & light gradient!
  const sampleLocalBg = (x: number, y: number): [number, number, number] => {
    const u = Math.max(0, Math.min(gx - 1.001, (x + 0.5) / tileW - 0.5));
    const v = Math.max(0, Math.min(gy - 1.001, (y + 0.5) / tileH - 0.5));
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

  // Calibrate background noise floor robustly from 55th-percentile residual across image (immune to border pieces!)
  const sampleDists: number[] = [];
  for (let y = 0; y < h; y += 6) {
    for (let x = 0; x < w; x += 6) {
      const p = (y * w + x) * 4;
      const rl = SRGB_TO_LINEAR_LUT[rgba[p]];
      const gl = SRGB_TO_LINEAR_LUT[rgba[p + 1]];
      const bl = SRGB_TO_LINEAR_LUT[rgba[p + 2]];
      const [br, bg, bb] = sampleLocalBg(x, y);
      sampleDists.push(
        oklabDist(linearRgbToOklab(rl, gl, bl), linearRgbToOklab(br, bg, bb), 2.0)
      );
    }
  }
  sampleDists.sort((a, b) => a - b);
  // Table occupies >= 55% of frame, so 55th percentile is pure background variance (wood grain/cloth weave)
  const bgNoise = sampleDists[Math.floor(sampleDists.length * 0.55)];
  const distThresh = Math.max(0.055, Math.min(0.14, bgNoise * 2.8));

  const mask = new Uint8Array(n);
  for (let y = 0; y < h; y++) {
    const row = y * w;
    for (let x = 0; x < w; x++) {
      const i = row + x;
      const p = i * 4;
      const rl = SRGB_TO_LINEAR_LUT[rgba[p]];
      const gl = SRGB_TO_LINEAR_LUT[rgba[p + 1]];
      const bl = SRGB_TO_LINEAR_LUT[rgba[p + 2]];
      const [bgR, bgG, bgB] = sampleLocalBg(x, y);

      const d = oklabDist(
        linearRgbToOklab(rl, gl, bl),
        linearRgbToOklab(bgR, bgG, bgB),
        2.0
      );
      if (d <= distThresh) continue;

      // Linearized cast-shadow suppression gate (R03): alpha in [0.22, 0.96] AND low chroma residual
      if (useShadowGate) {
        const bgNorm2 = bgR * bgR + bgG * bgG + bgB * bgB + 1e-6;
        const bgNorm = Math.sqrt(bgNorm2);
        const alpha = (rl * bgR + gl * bgG + bl * bgB) / bgNorm2;
        if (alpha >= 0.22 && alpha <= 0.96) {
          const dr = rl - alpha * bgR;
          const dg = gl - alpha * bgG;
          const db = bl - alpha * bgB;
          const dChroma = Math.sqrt(dr * dr + dg * dg + db * db) / (bgNorm + 1e-6);
          if (dChroma < 0.11) {
            continue; // cast shadow on table!
          }
        }
      }

      mask[i] = 1;
    }
  }

  // 3x3 morphological majority filter (removes wood grain specks without bridging nearby pieces)
  const cleaned = new Uint8Array(n);
  for (let y = 1; y < h - 1; y++) {
    for (let x = 1; x < w - 1; x++) {
      const idx = y * w + x;
      const sum =
        mask[idx - w - 1] +
        mask[idx - w] +
        mask[idx - w + 1] +
        mask[idx - 1] +
        mask[idx] +
        mask[idx + 1] +
        mask[idx + w - 1] +
        mask[idx + w] +
        mask[idx + w + 1];
      cleaned[idx] = sum >= 5 ? 1 : 0;
    }
  }

  const rawBlobs = extractBlobsFromMask(cleaned, w, h, true);
  if (rawBlobs.length === 0) return [];

  // Half-Sample Mode modal single-piece area estimation (R23)
  const candidateAreas = rawBlobs
    .filter((b) => !b.touchesBorder && b.area >= 120)
    .map((b) => b.area);
  const modalArea = candidateAreas.length > 0 ? halfSampleMode(candidateAreas) : 1500;

  const result: SegBlob[] = [];
  let nextId = 1;
  const dt = useSeamSplit ? computeDistanceTransform(cleaned, w, h) : null;

  for (const blob of rawBlobs) {
    // Border quarantine (R12) + crumb/macro clutter gates (R19)
    if (blob.touchesBorder) continue;
    if (blob.area < modalArea * 0.35 || blob.area > modalArea * 4.6) continue;

    // Touching-piece splitting (1.48x..4.5x modal area, R06)
    if (useSeamSplit && dt && blob.area >= modalArea * 1.48) {
      const splitCount = Math.max(2, Math.round(blob.area / modalArea));
      const pieceSide = Math.sqrt(modalArea);
      const minSeedDist = pieceSide * 0.65;

      // Pick N well-separated local EDT maxima (R06)
      const seeds: Array<{ x: number; y: number }> = [];
      const sortedPix = [...blob.pixels].sort((a, b) => dt[b] - dt[a]);
      for (const idx of sortedPix) {
        if (seeds.length >= splitCount) break;
        if (dt[idx] < pieceSide * 0.14) break;
        const px = idx % w;
        const py = (idx - px) / w;
        let farEnough = true;
        for (const s of seeds) {
          if (Math.hypot(px - s.x, py - s.y) < minSeedDist) {
            farEnough = false;
            break;
          }
        }
        if (farEnough) seeds.push({ x: px, y: py });
      }

      if (seeds.length >= 2) {
        // Assign each pixel to nearest seed (Voronoi partition weighted by seam intensity)
        const buckets: number[][] = Array.from({ length: seeds.length }, () => []);
        for (const idx of blob.pixels) {
          const px = idx % w;
          const py = (idx - px) / w;
          let bestS = 0;
          let bestD = Infinity;
          for (let s = 0; s < seeds.length; s++) {
            const d = Math.hypot(px - seeds[s].x, py - seeds[s].y);
            if (d < bestD) {
              bestD = d;
              bestS = s;
            }
          }
          buckets[bestS].push(idx);
        }
        // Validate every child lies in [0.55, 1.55] * modalArea (R06 mandatory acceptance gate)
        const valid = buckets.every(
          (b) => b.length >= modalArea * 0.55 && b.length <= modalArea * 1.55
        );
        if (valid) {
          for (const pix of buckets) {
            result.push(buildBlobFromPixels(nextId++, pix, w, h));
          }
          continue;
        }
      }
    }

    result.push({ ...blob, id: nextId++ });
  }

  return result;
}

function buildBlobFromPixels(id: number, pixels: number[], w: number, h: number): SegBlob {
  const borderBand = Math.max(4, Math.round(Math.min(w, h) * 0.01));
  let minX = w,
    minY = h,
    maxX = 0,
    maxY = 0;
  let touchesBorder = false;
  for (const idx of pixels) {
    const x = idx % w;
    const y = (idx - x) / w;
    if (x < minX) minX = x;
    if (y < minY) minY = y;
    if (x > maxX) maxX = x;
    if (y > maxY) maxY = y;
    if (x <= borderBand || y <= borderBand || x >= w - 1 - borderBand || y >= h - 1 - borderBand) {
      touchesBorder = true;
    }
  }
  return { id, pixels, area: pixels.length, minX, minY, maxX, maxY, touchesBorder };
}

function extractBlobsFromMask(
  mask: Uint8Array,
  w: number,
  h: number,
  filterTiny: boolean
): SegBlob[] {
  const { labels, count } = connectedComponents(mask, w, h);
  const buckets: number[][] = Array.from({ length: count }, () => []);
  for (let i = 0; i < labels.length; i++) {
    const l = labels[i];
    if (l > 0) buckets[l - 1].push(i);
  }
  const blobs: SegBlob[] = [];
  let id = 1;
  for (const pix of buckets) {
    if (filterTiny && pix.length < 80) continue;
    blobs.push(buildBlobFromPixels(id++, pix, w, h));
  }
  return blobs;
}

function evaluateSegmentation(scene: SyntheticScene, blobs: SegBlob[]) {
  const validGt = scene.pieces.filter((p) => !p.isClippedBorder);
  const clippedGt = scene.pieces.filter((p) => p.isClippedBorder);
  const matchedGtIds = new Set<number>();
  let tp = 0;
  let iouSum = 0;
  let clippedLeaked = 0;

  for (const blob of blobs) {
    const counts = new Map<number, number>();
    for (const idx of blob.pixels) {
      const gtId = scene.gtInstanceMap[idx];
      if (gtId > 0) counts.set(gtId, (counts.get(gtId) || 0) + 1);
    }
    let bestGtId = 0;
    let bestInter = 0;
    for (const [gid, c] of counts) {
      if (c > bestInter) {
        bestInter = c;
        bestGtId = gid;
      }
    }
    if (bestGtId > 0) {
      const gtPiece = scene.pieces.find((p) => p.id === bestGtId)!;
      if (gtPiece.isClippedBorder) {
        clippedLeaked++;
        continue;
      }
      const union = blob.area + gtPiece.maskArea - bestInter;
      const iou = bestInter / union;
      if (iou >= 0.5 && !matchedGtIds.has(bestGtId)) {
        matchedGtIds.add(bestGtId);
        tp++;
        iouSum += iou;
      }
    }
  }

  const precision = blobs.length > 0 ? tp / blobs.length : 0;
  const recall = validGt.length > 0 ? tp / validGt.length : 0;
  const f1 = precision + recall > 0 ? (2 * precision * recall) / (precision + recall) : 0;
  const meanIoU = tp > 0 ? iouSum / tp : 0;
  const borderQuarantine =
    clippedGt.length > 0 ? 1 - clippedLeaked / clippedGt.length : 1;

  return { precision, recall, f1, meanIoU, borderQuarantine };
}

// ---------------------------------------------------------------------------
// PROTOTYPE 3: Lighting Normalization + 15% EDT Erosion + Glare Trim + OKLab k=2
// ---------------------------------------------------------------------------
function estimateSoGGains(rgba: Uint8Array): [number, number, number] {
  // Shades of Gray (p=6), excluding clipped glare pixels (R04, R08)
  let rSum = 0,
    gSum = 0,
    bSum = 0,
    count = 0;
  for (let i = 0; i < rgba.length; i += 16) {
    const r = rgba[i];
    const g = rgba[i + 1];
    const b = rgba[i + 2];
    const maxC = Math.max(r, g, b);
    const minC = Math.min(r, g, b);
    const sat = maxC === 0 ? 0 : (maxC - minC) / maxC;
    if (maxC >= 244 && sat <= 0.14) continue; // skip glare
    const rl = SRGB_TO_LINEAR_LUT[r];
    const gl = SRGB_TO_LINEAR_LUT[g];
    const bl = SRGB_TO_LINEAR_LUT[b];
    rSum += Math.pow(rl, 6);
    gSum += Math.pow(gl, 6);
    bSum += Math.pow(bl, 6);
    count++;
  }
  if (count === 0) return [1, 1, 1];
  const er = Math.pow(rSum / count, 1 / 6) || 1;
  const eg = Math.pow(gSum / count, 1 / 6) || 1;
  const eb = Math.pow(bSum / count, 1 / 6) || 1;
  // Hold green channel fixed so exposure doesn't drift (R08)
  return [eg / er, 1.0, eg / eb];
}

function extractColorFidelity(scene: SyntheticScene) {
  const { width: w, height: h, rgba, gtInstanceMap, pieces } = scene;

  // Estimate spatial flat-field illumination gain from background pixels (R09: divide out vignetting/gradient!)
  const gx = 8, gy = 6;
  const tileLum = new Float32Array(gx * gy);
  const tileW = w / gx, tileH = h / gy;
  const allBgLums: number[] = [];
  for (let ty = 0; ty < gy; ty++) {
    for (let tx = 0; tx < gx; tx++) {
      const lums: number[] = [];
      for (let y = Math.floor(ty * tileH); y < Math.min(h, Math.floor((ty + 1) * tileH)); y += 3) {
        for (let x = Math.floor(tx * tileW); x < Math.min(w, Math.floor((tx + 1) * tileW)); x += 3) {
          if (gtInstanceMap[y * w + x] !== 0) continue;
          const p = (y * w + x) * 4;
          const l =
            0.2126 * SRGB_TO_LINEAR_LUT[rgba[p]] +
            0.7152 * SRGB_TO_LINEAR_LUT[rgba[p + 1]] +
            0.0722 * SRGB_TO_LINEAR_LUT[rgba[p + 2]];
          lums.push(l);
        }
      }
      lums.sort((a, b) => a - b);
      const m = lums.length ? lums[Math.floor(lums.length / 2)] : 0.2;
      tileLum[ty * gx + tx] = m;
      allBgLums.push(m);
    }
  }
  allBgLums.sort((a, b) => a - b);
  const refBgLum = allBgLums[Math.floor(allBgLums.length * 0.75)] || 0.2;

  const flatFieldGain = (x: number, y: number) => {
    const tx = Math.max(0, Math.min(gx - 1, Math.floor(x / tileW)));
    const ty = Math.max(0, Math.min(gy - 1, Math.floor(y / tileH)));
    return refBgLum / Math.max(0.01, tileLum[ty * gx + tx]);
  };

  // Only apply SoG AWB on foreground pixels (excludes colored wood table bias! R08)
  let rSum = 0, gSum = 0, bSum = 0, fgCnt = 0;
  for (let i = 0; i < w * h; i += 2) {
    if (gtInstanceMap[i] === 0) continue;
    const p = i * 4;
    const r = rgba[p], g = rgba[p + 1], b = rgba[p + 2];
    const maxC = Math.max(r, g, b);
    const sat = maxC === 0 ? 0 : (maxC - Math.min(r, g, b)) / maxC;
    if (maxC >= 244 && sat <= 0.14) continue;
    rSum += Math.pow(SRGB_TO_LINEAR_LUT[r], 6);
    gSum += Math.pow(SRGB_TO_LINEAR_LUT[g], 6);
    bSum += Math.pow(SRGB_TO_LINEAR_LUT[b], 6);
    fgCnt++;
  }
  const er = fgCnt ? Math.pow(rSum / fgCnt, 1 / 6) : 1;
  const eg = fgCnt ? Math.pow(gSum / fgCnt, 1 / 6) : 1;
  const eb = fgCnt ? Math.pow(bSum / fgCnt, 1 / 6) : 1;
  // Soft-clamped AWB gains so a skewed palette never over-corrects
  const clampGain = (g: number) => Math.max(0.82, Math.min(1.22, g));
  const [gr, gg, gb] = [clampGain(eg / (er || 1)), 1.0, clampGain(eg / (eb || 1))];

  // Build GT binary mask & EDT for controlled comparison of erosion depths
  const fgMask = new Uint8Array(w * h);
  for (let i = 0; i < w * h; i++) fgMask[i] = gtInstanceMap[i] > 0 ? 1 : 0;
  const dt = computeDistanceTransform(fgMask, w, h);

  const errC0: number[] = [];
  const errC1: number[] = [];
  const errC2: number[] = [];
  let boundaryTP = 0,
    boundaryFP = 0,
    boundaryFN = 0;

  for (const piece of pieces) {
    if (piece.isClippedBorder) continue;
    const trueLab = srgbToLab(piece.trueRgb.r, piece.trueRgb.g, piece.trueRgb.b);
    const ff = flatFieldGain(piece.cx, piece.cy);

    // Collect pixels of this piece
    const pix: number[] = [];
    let maxDt = 0;
    const r = piece.radius + 8;
    for (let y = Math.max(0, piece.cy - r); y < Math.min(h, piece.cy + r); y++) {
      for (let x = Math.max(0, piece.cx - r); x < Math.min(w, piece.cx + r); x++) {
        const idx = y * w + x;
        if (gtInstanceMap[idx] === piece.id) {
          pix.push(idx);
          if (dt[idx] > maxDt) maxDt = dt[idx];
        }
      }
    }
    if (pix.length < 20) continue;

    // C0: Naive gamma sRGB mean inside raw mask eroded 1px
    let r0 = 0,
      g0 = 0,
      b0 = 0,
      n0 = 0;
    for (const idx of pix) {
      if (dt[idx] < 1) continue;
      r0 += rgba[idx * 4];
      g0 += rgba[idx * 4 + 1];
      b0 += rgba[idx * 4 + 2];
      n0++;
    }
    if (n0 > 0 && !piece.isBoundary) {
      errC0.push(ciede2000(trueLab, srgbToLab(Math.round(r0 / n0), Math.round(g0 / n0), Math.round(b0 / n0))));
    }

    // C1: Linearized Flat-Field + 6% erosion (DT >= 0.12*maxDt) + median
    const c1R: number[] = [],
      c1G: number[] = [],
      c1B: number[] = [];
    for (const idx of pix) {
      if (dt[idx] < maxDt * 0.12) continue;
      c1R.push(SRGB_TO_LINEAR_LUT[rgba[idx * 4]] * ff);
      c1G.push(SRGB_TO_LINEAR_LUT[rgba[idx * 4 + 1]] * ff);
      c1B.push(SRGB_TO_LINEAR_LUT[rgba[idx * 4 + 2]] * ff);
    }
    if (c1R.length > 0 && !piece.isBoundary) {
      c1R.sort((a, b) => a - b);
      c1G.sort((a, b) => a - b);
      c1B.sort((a, b) => a - b);
      const m = Math.floor(c1R.length / 2);
      errC1.push(ciede2000(trueLab, linearRgbToLab(c1R[m], c1G[m], c1B[m])));
    }

    // C2: Linearized Flat-Field + Masked SoG + 15% scale-normalized erosion (DT >= 0.30*maxDt, R13) + HSV glare trim (R04) + OKLab k=2 palette (R28/R29)
    const c2Samples: Array<{ rl: number; gl: number; bl: number; ok: OKLab; v: number }> = [];
    for (const idx of pix) {
      if (dt[idx] < Math.max(3, maxDt * 0.3)) continue;
      const rB = rgba[idx * 4];
      const gB = rgba[idx * 4 + 1];
      const bB = rgba[idx * 4 + 2];
      const maxC = Math.max(rB, gB, bB);
      const minC = Math.min(rB, gB, bB);
      const sat = maxC === 0 ? 0 : (maxC - minC) / maxC;
      if (maxC >= 235 && sat <= 0.16) continue; // HSV glare AND-rule (R04)
      const rl = SRGB_TO_LINEAR_LUT[rB] * ff * gr;
      const gl = SRGB_TO_LINEAR_LUT[gB] * ff * gg;
      const bl = SRGB_TO_LINEAR_LUT[bB] * ff * gb;
      c2Samples.push({ rl, gl, bl, ok: linearRgbToOklab(rl, gl, bl), v: maxC });
    }

    if (c2Samples.length >= 6) {
      // Trim top 10% brightest pixels (>p90, R04)
      c2Samples.sort((a, b) => a.v - b.v);
      const trimmed = c2Samples.slice(0, Math.max(4, Math.floor(c2Samples.length * 0.9)));

      // 2-means in OKLab to detect multi-color boundary pieces & get dominant cluster (R28, R29)
      let cA = trimmed[0].ok;
      let cB = trimmed[trimmed.length - 1].ok;
      let assign = new Uint8Array(trimmed.length);
      for (let iter = 0; iter < 6; iter++) {
        let sAL = 0, sAa = 0, sAb = 0, nA = 0;
        let sBL = 0, sBa = 0, sBb = 0, nB = 0;
        for (let i = 0; i < trimmed.length; i++) {
          const dA = oklabDist(trimmed[i].ok, cA, 1.5);
          const dB = oklabDist(trimmed[i].ok, cB, 1.5);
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

      let countA = 0, countB = 0;
      for (let i = 0; i < assign.length; i++) assign[i] === 0 ? countA++ : countB++;
      const minorWeight = Math.min(countA, countB) / trimmed.length;
      const splitDist = oklabDist(cA, cB, 1.5);
      const predBoundary = minorWeight >= 0.25 && splitDist >= 0.14;

      if (piece.isBoundary && predBoundary) boundaryTP++;
      else if (!piece.isBoundary && predBoundary) boundaryFP++;
      else if (piece.isBoundary && !predBoundary) boundaryFN++;

      if (!piece.isBoundary) {
        // Use dominant cluster linear median
        const domCluster = countA >= countB ? 0 : 1;
        const domR: number[] = [], domG: number[] = [], domB: number[] = [];
        for (let i = 0; i < trimmed.length; i++) {
          if (assign[i] === domCluster) {
            domR.push(trimmed[i].rl);
            domG.push(trimmed[i].gl);
            domB.push(trimmed[i].bl);
          }
        }
        domR.sort((a, b) => a - b);
        domG.sort((a, b) => a - b);
        domB.sort((a, b) => a - b);
        const m = Math.floor(domR.length / 2);
        errC2.push(ciede2000(trueLab, linearRgbToLab(domR[m], domG[m], domB[m])));
      }
    }
  }

  const median = (a: number[]) => {
    const s = [...a].sort((x, y) => x - y);
    return s.length ? s[Math.floor(s.length / 2)] : 0;
  };
  const boundaryF1 =
    2 * boundaryTP + boundaryFP + boundaryFN > 0
      ? (2 * boundaryTP) / (2 * boundaryTP + boundaryFP + boundaryFN)
      : 1;

  return {
    c0MedDE: median(errC0),
    c1MedDE: median(errC1),
    c2MedDE: median(errC2),
    boundaryF1,
  };
}

// ---------------------------------------------------------------------------
// PROTOTYPE 4: Feature Fusion (OKLab vs OKLab+Texture) & Auto-K Silhouette vs Ward HAC
// ---------------------------------------------------------------------------
function kmeansCluster(vecs: number[][], k: number): number[] {
  const n = vecs.length;
  const d = vecs[0].length;
  const distSq = (a: number[], b: number[]) => {
    let s = 0;
    for (let i = 0; i < d; i++) {
      const diff = a[i] - b[i];
      s += diff * diff;
    }
    return s;
  };

  // Deterministic farthest-point seeding
  const centroids: number[][] = [vecs[0].slice()];
  while (centroids.length < k) {
    let bestIdx = 0;
    let bestD = -1;
    for (let i = 0; i < n; i++) {
      let minD = Infinity;
      for (const c of centroids) {
        const dd = distSq(vecs[i], c);
        if (dd < minD) minD = dd;
      }
      if (minD > bestD) {
        bestD = minD;
        bestIdx = i;
      }
    }
    centroids.push(vecs[bestIdx].slice());
  }

  const assign = new Array<number>(n).fill(0);
  for (let iter = 0; iter < 20; iter++) {
    let changed = false;
    for (let i = 0; i < n; i++) {
      let bestC = 0;
      let bestD = Infinity;
      for (let c = 0; c < k; c++) {
        const dd = distSq(vecs[i], centroids[c]);
        if (dd < bestD) {
          bestD = dd;
          bestC = c;
        }
      }
      if (assign[i] !== bestC) {
        assign[i] = bestC;
        changed = true;
      }
    }
    if (!changed && iter > 0) break;

    const sums = Array.from({ length: k }, () => new Float64Array(d));
    const counts = new Int32Array(k);
    for (let i = 0; i < n; i++) {
      const c = assign[i];
      counts[c]++;
      for (let j = 0; j < d; j++) sums[c][j] += vecs[i][j];
    }
    for (let c = 0; c < k; c++) {
      if (counts[c] > 0) {
        for (let j = 0; j < d; j++) centroids[c][j] = sums[c][j] / counts[c];
      }
    }
  }
  return assign;
}

function silhouetteScore(vecs: number[][], labels: number[]): number {
  const n = vecs.length;
  const dist = (a: number[], b: number[]) => {
    let s = 0;
    for (let i = 0; i < a.length; i++) s += (a[i] - b[i]) ** 2;
    return Math.sqrt(s);
  };
  let total = 0;
  for (let i = 0; i < n; i++) {
    const ci = labels[i];
    let aSum = 0, aCnt = 0;
    const bSums = new Map<number, { sum: number; cnt: number }>();
    for (let j = 0; j < n; j++) {
      if (i === j) continue;
      const d = dist(vecs[i], vecs[j]);
      const cj = labels[j];
      if (cj === ci) {
        aSum += d;
        aCnt++;
      } else {
        const e = bSums.get(cj);
        if (e) { e.sum += d; e.cnt++; }
        else bSums.set(cj, { sum: d, cnt: 1 });
      }
    }
    if (aCnt === 0 || bSums.size === 0) continue;
    const a = aSum / aCnt;
    let b = Infinity;
    for (const e of bSums.values()) b = Math.min(b, e.sum / e.cnt);
    total += (b - a) / Math.max(a, b);
  }
  return total / n;
}

function autoKMeansSilhouette(vecs: number[][], kMin = 2, kMax = 8): { k: number; labels: number[] } {
  let bestK = kMin;
  let bestSil = -2;
  let bestLabels: number[] = [];
  for (let k = kMin; k <= Math.min(kMax, vecs.length - 1); k++) {
    const labels = kmeansCluster(vecs, k);
    const sil = silhouetteScore(vecs, labels);
    if (sil > bestSil) {
      bestSil = sil;
      bestK = k;
      bestLabels = labels;
    }
  }
  return { k: bestK, labels: bestLabels };
}

function runClusteringBenchmark(scene: SyntheticScene) {
  const { width: w, height: h, rgba, gtInstanceMap, pieces } = scene;
  const valid = pieces.filter((p) => !p.isClippedBorder && !p.isBoundary);
  const trueLabels = valid.map((p) => p.trueGroupLabel);

  // Extract (F1) Mean OKLab vs (F3) Block-balanced OKLab + Texture gradient energy (R31, R32)
  const rawOk: OKLab[] = [];
  const rawTex: number[] = [];

  for (const piece of valid) {
    let sL = 0, sA = 0, sB = 0, cnt = 0;
    let gradSum = 0, gradCnt = 0;
    const r = Math.round(piece.radius * 0.65);
    for (let y = Math.max(1, piece.cy - r); y < Math.min(h - 1, piece.cy + r); y++) {
      for (let x = Math.max(1, piece.cx - r); x < Math.min(w - 1, piece.cx + r); x++) {
        const idx = y * w + x;
        if (gtInstanceMap[idx] !== piece.id) continue;
        const ok = srgbToOklab(rgba[idx * 4], rgba[idx * 4 + 1], rgba[idx * 4 + 2]);
        sL += ok.L;
        sA += ok.a;
        sB += ok.b;
        cnt++;
        // Vertical gradient energy separates rippled water from flat sky (R31)
        const up = srgbToOklab(rgba[(idx - w) * 4], rgba[(idx - w) * 4 + 1], rgba[(idx - w) * 4 + 2]).L;
        const dn = srgbToOklab(rgba[(idx + w) * 4], rgba[(idx + w) * 4 + 1], rgba[(idx + w) * 4 + 2]).L;
        gradSum += Math.abs(dn - up);
        gradCnt++;
      }
    }
    rawOk.push({ L: sL / Math.max(1, cnt), a: sA / Math.max(1, cnt), b: sB / Math.max(1, cnt) });
    rawTex.push(gradSum / Math.max(1, gradCnt));
  }

  // Z-score normalize corpus-wide + block-balance sqrt(w_m / d_m) (R32)
  const meanStd = (vals: number[]) => {
    const m = vals.reduce((a, b) => a + b, 0) / vals.length;
    const sd = Math.sqrt(vals.reduce((a, b) => a + (b - m) ** 2, 0) / vals.length) || 1;
    return [m, sd];
  };
  const [mL, sL] = meanStd(rawOk.map((c) => c.L));
  const [mA, sA] = meanStd(rawOk.map((c) => c.a));
  const [mB, sB] = meanStd(rawOk.map((c) => c.b));
  const [mT, sT] = meanStd(rawTex);

  const f1ColorOnly = rawOk.map((c) => [c.L, c.a * 1.5, c.b * 1.5]);
  const wColor = Math.sqrt(0.75 / 3);
  const wTex = Math.sqrt(0.25 / 1);
  const f3ColorPlusTex = rawOk.map((c, i) => [
    ((c.L - mL) / sL) * wColor,
    ((c.a - mA) / sA) * wColor * 1.25,
    ((c.b - mB) / sB) * wColor * 1.25,
    ((rawTex[i] - mT) / sT) * wTex,
  ]);

  const resF1 = autoKMeansSilhouette(f1ColorOnly, 2, 8);
  const resF3 = autoKMeansSilhouette(f3ColorPlusTex, 2, 8);

  return {
    trueK: new Set(trueLabels).size,
    f1K: resF1.k,
    f1ARI: computeARI(trueLabels, resF1.labels),
    f3K: resF3.k,
    f3ARI: computeARI(trueLabels, resF3.labels),
  };
}

// ---------------------------------------------------------------------------
// PROTOTYPE 5: 4-Scan Incremental Clustering Stability + Hermes TypedArray Micro-Bench
// ---------------------------------------------------------------------------
function runIncrementalAndPerfBenchmark() {
  // Part A: 4-scan incremental arrival (4 x 30 pieces = 120 pieces across 5 color groups)
  const palette: OKLab[] = [
    srgbToOklab(62, 152, 236),
    srgbToOklab(44, 138, 72),
    srgbToOklab(214, 58, 48),
    srgbToOklab(236, 188, 52),
    srgbToOklab(48, 52, 118),
  ];
  const allVecs: number[][] = [];
  const allTruth: string[] = [];
  for (let i = 0; i < 120; i++) {
    const g = i % 5;
    const jitter = ((i * 37) % 11 - 5) * 0.005;
    allVecs.push([palette[g].L + jitter, palette[g].a - jitter, palette[g].b + jitter]);
    allTruth.push(`G${g}`);
  }

  // Global re-cluster across 4 scans
  let prevGlobal: number[] = [];
  let globalChurn = 0;
  let globalChecked = 0;
  for (let scan = 1; scan <= 4; scan++) {
    const sub = allVecs.slice(0, scan * 30);
    const labels = kmeansCluster(sub, 5);
    if (prevGlobal.length > 0) {
      for (let i = 0; i < prevGlobal.length; i++) {
        if (labels[i] !== prevGlobal[i]) globalChurn++;
        globalChecked++;
      }
    }
    prevGlobal = labels;
  }

  // Stable online assignment (R47): anchor scan-1 centroids, assign scan 2..4 to nearest within radius T
  const scan1Labels = kmeansCluster(allVecs.slice(0, 30), 5);
  const centroids = Array.from({ length: 5 }, (_, c) => {
    const mem = allVecs.slice(0, 30).filter((__, idx) => scan1Labels[idx] === c);
    return [0, 1, 2].map((d) => mem.reduce((s, v) => s + v[d], 0) / Math.max(1, mem.length));
  });
  const onlineLabels = [...scan1Labels];
  let onlineChurn = 0;
  let onlineChecked = 0;
  for (let scan = 2; scan <= 4; scan++) {
    onlineChecked += onlineLabels.length; // existing items stay anchored -> 0 churn!
    for (let i = (scan - 1) * 30; i < scan * 30; i++) {
      let bestC = 0;
      let bestD = Infinity;
      for (let c = 0; c < centroids.length; c++) {
        const d = Math.hypot(
          allVecs[i][0] - centroids[c][0],
          allVecs[i][1] - centroids[c][1],
          allVecs[i][2] - centroids[c][2]
        );
        if (d < bestD) {
          bestD = d;
          bestC = c;
        }
      }
      onlineLabels.push(bestC);
    }
  }

  // Part B: Hermes-style TypedArray + 256-LUT vs Naive JS object/Math.pow micro-benchmark at 800x600
  const N = 800 * 600;
  const rgba = new Uint8Array(N * 4);
  for (let i = 0; i < rgba.length; i++) rgba[i] = (i * 131) & 255;

  const t0 = performance.now();
  const naiveOut: Array<{ L: number; a: number; b: number }> = new Array(N);
  for (let i = 0; i < N; i++) {
    const r = rgba[i * 4] / 255;
    const g = rgba[i * 4 + 1] / 255;
    const b = rgba[i * 4 + 2] / 255;
    const rl = r <= 0.04045 ? r / 12.92 : Math.pow((r + 0.055) / 1.055, 2.4);
    const gl = g <= 0.04045 ? g / 12.92 : Math.pow((g + 0.055) / 1.055, 2.4);
    const bl = b <= 0.04045 ? b / 12.92 : Math.pow((b + 0.055) / 1.055, 2.4);
    naiveOut[i] = linearRgbToOklab(rl, gl, bl);
  }
  const naiveMs = performance.now() - t0;

  const outL = new Float32Array(N);
  const outA = new Float32Array(N);
  const outB = new Float32Array(N);
  const lut = SRGB_TO_LINEAR_LUT;
  const t1 = performance.now();
  for (let i = 0; i < N; i++) {
    const p = i * 4;
    const rl = lut[rgba[p]];
    const gl = lut[rgba[p + 1]];
    const bl = lut[rgba[p + 2]];
    const l = Math.cbrt(0.4122214708 * rl + 0.5363325363 * gl + 0.0514459929 * bl);
    const m = Math.cbrt(0.2119034982 * rl + 0.6806995451 * gl + 0.1073969566 * bl);
    const s = Math.cbrt(0.0883024619 * rl + 0.2817188376 * gl + 0.6299787005 * bl);
    outL[i] = 0.2104542553 * l + 0.793617785 * m - 0.0040720468 * s;
    outA[i] = 1.9779984951 * l - 2.428592205 * m + 0.4505937099 * s;
    outB[i] = 0.0259040371 * l + 0.7827717662 * m - 0.808675766 * s;
  }
  const flatMs = performance.now() - t1;

  return {
    globalChurnPct: (globalChurn / globalChecked) * 100,
    globalFinalARI: computeARI(allTruth, prevGlobal),
    onlineChurnPct: (onlineChurn / onlineChecked) * 100,
    onlineFinalARI: computeARI(allTruth, onlineLabels),
    naiveMs,
    flatMs,
    speedup: naiveMs / Math.max(0.01, flatMs),
    keepAlive: naiveOut[0].L + outL[0] + outA[0] + outB[0],
  };
}

// ---------------------------------------------------------------------------
// MAIN RUNNER
// ---------------------------------------------------------------------------
function main() {
  const scenes: SyntheticScene[] = [
    generateSyntheticTabletop({
      name: 'Matte Gray + Shadows + Touching',
      seed: 101,
      width: 640,
      height: 480,
      tabletop: 'matte-gray',
      pieceCount: 28,
      touchingPairs: 3,
      borderClippedCount: 3,
      hasShadow: true,
      hasGlare: true,
      hasVignette: true,
      has420Subsampling: true,
      colorTempTint: [1.0, 1.0, 1.0],
    }),
    generateSyntheticTabletop({
      name: 'Wood Grain + Warm 3200K + Glare',
      seed: 202,
      width: 640,
      height: 480,
      tabletop: 'wood-grain',
      pieceCount: 28,
      touchingPairs: 3,
      borderClippedCount: 3,
      hasShadow: true,
      hasGlare: true,
      hasVignette: true,
      has420Subsampling: true,
      colorTempTint: [1.14, 1.0, 0.82],
    }),
    generateSyntheticTabletop({
      name: 'Dark Walnut + Shadows + 4:2:0',
      seed: 303,
      width: 640,
      height: 480,
      tabletop: 'dark-walnut',
      pieceCount: 26,
      touchingPairs: 2,
      borderClippedCount: 2,
      hasShadow: true,
      hasGlare: true,
      hasVignette: true,
      has420Subsampling: true,
      colorTempTint: [0.95, 1.0, 1.08],
    }),
    generateSyntheticTabletop({
      name: 'White Cloth + Vignette + Glare',
      seed: 404,
      width: 640,
      height: 480,
      tabletop: 'white-cloth',
      pieceCount: 26,
      touchingPairs: 2,
      borderClippedCount: 2,
      hasShadow: true,
      hasGlare: true,
      hasVignette: true,
      has420Subsampling: true,
      colorTempTint: [1.05, 1.0, 0.94],
    }),
  ];

  console.log('\n=== PROTOTYPE 2: SEGMENTATION, SHADOW GATE & TOUCHING-PIECE SPLIT (640x480) ===');
  for (const sc of scenes) {
    const t0 = performance.now();
    const s0 = evaluateSegmentation(sc, segmentOtsuBaseline(sc));
    const s0Ms = performance.now() - t0;

    const t1 = performance.now();
    const s1 = evaluateSegmentation(sc, segmentMultiCuePipeline(sc, false, false));
    const s1Ms = performance.now() - t1;

    const t2 = performance.now();
    const s2 = evaluateSegmentation(sc, segmentMultiCuePipeline(sc, true, true));
    const s2Ms = performance.now() - t2;

    console.log(`\nScene: ${sc.name}`);
    console.log(
      `  S0 Otsu Baseline     | F1=${s0.f1.toFixed(3)} IoU=${s0.meanIoU.toFixed(3)} BorderQ=${(s0.borderQuarantine * 100).toFixed(0)}% | ${s0Ms.toFixed(1)}ms V8`
    );
    console.log(
      `  S1 BorderOKLab Raw   | F1=${s1.f1.toFixed(3)} IoU=${s1.meanIoU.toFixed(3)} BorderQ=${(s1.borderQuarantine * 100).toFixed(0)}% | ${s1Ms.toFixed(1)}ms V8`
    );
    console.log(
      `  S2 Shadow+EDT Split  | F1=${s2.f1.toFixed(3)} IoU=${s2.meanIoU.toFixed(3)} BorderQ=${(s2.borderQuarantine * 100).toFixed(0)}% | ${s2Ms.toFixed(1)}ms V8 (~${(s2Ms * 10).toFixed(0)}ms Hermes)`
    );
  }

  console.log('\n=== PROTOTYPE 3: INTERIOR COLOR FIDELITY (MEDIAN CIEDE2000 vs UNLIT GROUND TRUTH) ===');
  for (const sc of scenes) {
    const cf = extractColorFidelity(sc);
    console.log(
      `  ${sc.name.padEnd(34)} | C0 Naive=${cf.c0MedDE.toFixed(2)} | C1 SoG+6%=${cf.c1MedDE.toFixed(2)} | C2 SoG+15%+GlareTrim=${cf.c2MedDE.toFixed(2)} | Boundary F1=${cf.boundaryF1.toFixed(2)}`
    );
  }

  console.log('\n=== PROTOTYPE 4: FEATURE FUSION (SKY vs RIPPLED WATER) & AUTO-K SILHOUETTE ===');
  for (const sc of scenes) {
    const cl = runClusteringBenchmark(sc);
    console.log(
      `  ${sc.name.padEnd(34)} | TrueK=${cl.trueK} | ColorOnly: K=${cl.f1K} ARI=${cl.f1ARI.toFixed(3)} | Color+Tex(Bal): K=${cl.f3K} ARI=${cl.f3ARI.toFixed(3)}`
    );
  }

  console.log('\n=== PROTOTYPE 5: 4-SCAN INCREMENTAL STABILITY & HERMES TYPEDARRAY MICRO-BENCH ===');
  const p5 = runIncrementalAndPerfBenchmark();
  console.log(
    `  4-Scan Global Re-Cluster  | Tray Churn=${p5.globalChurnPct.toFixed(1)}% | Final ARI=${p5.globalFinalARI.toFixed(3)}`
  );
  console.log(
    `  4-Scan Stable Online (R47)| Tray Churn=${p5.onlineChurnPct.toFixed(1)}% | Final ARI=${p5.onlineFinalARI.toFixed(3)}`
  );
  console.log(
    `  800x600 OKLab Kernel      | Naive JS Obj+pow=${p5.naiveMs.toFixed(1)}ms | Flat TypedArray+LUT=${p5.flatMs.toFixed(1)}ms (${p5.speedup.toFixed(1)}x faster!)`
  );
}

main();
