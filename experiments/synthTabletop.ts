/**
 * Prototype 1: Procedural Synthetic Tabletop Puzzle Benchmark Generator + Core Color/Metric Math
 * Grounded in the 50-brief research synthesis (R03, R04, R09, R13, R22, R26, R27, R46, R49).
 */

export interface RGB {
  r: number;
  g: number;
  b: number;
}

export interface OKLab {
  L: number;
  a: number;
  b: number;
}

export interface LabColor {
  L: number;
  a: number;
  b: number;
}

// Precomputed 256-entry sRGB -> linear float32 LUT (R49: eliminates per-pixel Math.pow)
export const SRGB_TO_LINEAR_LUT = new Float32Array(256);
for (let i = 0; i < 256; i++) {
  const c = i / 255;
  SRGB_TO_LINEAR_LUT[i] =
    c <= 0.04045 ? c / 12.92 : Math.pow((c + 0.055) / 1.055, 2.4);
}

export function linearToSrgbByte(x: number): number {
  const clamped = x <= 0 ? 0 : x >= 1 ? 1 : x;
  const s =
    clamped <= 0.0031308
      ? 12.92 * clamped
      : 1.055 * Math.pow(clamped, 1 / 2.4) - 0.055;
  return Math.max(0, Math.min(255, Math.round(s * 255)));
}

/** Ottosson's exact linear sRGB -> OKLab transform (R27). */
export function linearRgbToOklab(r: number, g: number, b: number): OKLab {
  const l = 0.4122214708 * r + 0.5363325363 * g + 0.0514459929 * b;
  const m = 0.2119034982 * r + 0.6806995451 * g + 0.1073969566 * b;
  const s = 0.0883024619 * r + 0.2817188376 * g + 0.6299787005 * b;

  const l_ = Math.cbrt(Math.max(0, l));
  const m_ = Math.cbrt(Math.max(0, m));
  const s_ = Math.cbrt(Math.max(0, s));

  return {
    L: 0.2104542553 * l_ + 0.793617785 * m_ - 0.0040720468 * s_,
    a: 1.9779984951 * l_ - 2.428592205 * m_ + 0.4505937099 * s_,
    b: 0.0259040371 * l_ + 0.7827717662 * m_ - 0.808675766 * s_,
  };
}

export function srgbToOklab(rByte: number, gByte: number, bByte: number): OKLab {
  return linearRgbToOklab(
    SRGB_TO_LINEAR_LUT[rByte & 255],
    SRGB_TO_LINEAR_LUT[gByte & 255],
    SRGB_TO_LINEAR_LUT[bByte & 255]
  );
}

export function oklabDist(c1: OKLab, c2: OKLab, chromaWeight = 1.0): number {
  const dL = c1.L - c2.L;
  const da = c1.a - c2.a;
  const db = c1.b - c2.b;
  return Math.sqrt(dL * dL + chromaWeight * (da * da + db * db));
}

export function linearRgbToLab(rl: number, gl: number, bl: number): LabColor {
  const x = (rl * 0.4124564 + gl * 0.3575761 + bl * 0.1804375) / 0.95047;
  const y = (rl * 0.2126729 + gl * 0.7151522 + bl * 0.072175) / 1.0;
  const z = (rl * 0.0193339 + gl * 0.119192 + bl * 0.9503041) / 1.08883;
  const f = (t: number) => (t > 0.008856 ? Math.cbrt(t) : 7.787 * t + 16 / 116);
  const fx = f(x);
  const fy = f(y);
  const fz = f(z);
  return { L: 116 * fy - 16, a: 500 * (fx - fy), b: 200 * (fy - fz) };
}

export function srgbToLab(rByte: number, gByte: number, bByte: number): LabColor {
  return linearRgbToLab(
    SRGB_TO_LINEAR_LUT[rByte & 255],
    SRGB_TO_LINEAR_LUT[gByte & 255],
    SRGB_TO_LINEAR_LUT[bByte & 255]
  );
}

/** Exact CIEDE2000 perceptual color difference (Sharma et al. 2005, R26). */
export function ciede2000(lab1: LabColor, lab2: LabColor): number {
  const deg2rad = Math.PI / 180;
  const rad2deg = 180 / Math.PI;
  const C1 = Math.hypot(lab1.a, lab1.b);
  const C2 = Math.hypot(lab2.a, lab2.b);
  const Cbar = (C1 + C2) / 2;
  const Cbar7 = Math.pow(Cbar, 7);
  const G = 0.5 * (1 - Math.sqrt(Cbar7 / (Cbar7 + Math.pow(25, 7))));

  const a1p = (1 + G) * lab1.a;
  const a2p = (1 + G) * lab2.a;
  const C1p = Math.hypot(a1p, lab1.b);
  const C2p = Math.hypot(a2p, lab2.b);

  const h1p =
    C1p === 0 ? 0 : (Math.atan2(lab1.b, a1p) * rad2deg + 360) % 360;
  const h2p =
    C2p === 0 ? 0 : (Math.atan2(lab2.b, a2p) * rad2deg + 360) % 360;

  const dLp = lab2.L - lab1.L;
  const dCp = C2p - C1p;
  let dhp = 0;
  if (C1p * C2p !== 0) {
    const diff = h2p - h1p;
    if (Math.abs(diff) <= 180) dhp = diff;
    else if (diff > 180) dhp = diff - 360;
    else dhp = diff + 360;
  }
  const dHp = 2 * Math.sqrt(C1p * C2p) * Math.sin((dhp * deg2rad) / 2);

  const Lbarp = (lab1.L + lab2.L) / 2;
  const Cbarp = (C1p + C2p) / 2;
  let hbarp = h1p + h2p;
  if (C1p * C2p !== 0) {
    if (Math.abs(h1p - h2p) <= 180) hbarp = (h1p + h2p) / 2;
    else if (h1p + h2p < 360) hbarp = (h1p + h2p + 360) / 2;
    else hbarp = (h1p + h2p - 360) / 2;
  }

  const T =
    1 -
    0.17 * Math.cos((hbarp - 30) * deg2rad) +
    0.24 * Math.cos(2 * hbarp * deg2rad) +
    0.32 * Math.cos((3 * hbarp + 6) * deg2rad) -
    0.2 * Math.cos((4 * hbarp - 63) * deg2rad);

  const dTheta = 30 * Math.exp(-Math.pow((hbarp - 275) / 25, 2));
  const Cbarp7 = Math.pow(Cbarp, 7);
  const RC = 2 * Math.sqrt(Cbarp7 / (Cbarp7 + Math.pow(25, 7)));
  const SL =
    1 + (0.015 * Math.pow(Lbarp - 50, 2)) / Math.sqrt(20 + Math.pow(Lbarp - 50, 2));
  const SC = 1 + 0.045 * Cbarp;
  const SH = 1 + 0.015 * Cbarp * T;
  const RT = -Math.sin(2 * dTheta * deg2rad) * RC;

  return Math.sqrt(
    Math.pow(dLp / SL, 2) +
      Math.pow(dCp / SC, 2) +
      Math.pow(dHp / SH, 2) +
      RT * (dCp / SC) * (dHp / SH)
  );
}

/** Deterministic PRNG (Mulberry32) for repeatable benchmarks. */
export function createRng(seed: number): () => number {
  let a = seed >>> 0;
  return () => {
    a |= 0;
    a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

export type TabletopKind = 'matte-gray' | 'wood-grain' | 'dark-walnut' | 'white-cloth';

export interface GroundTruthPiece {
  id: number;
  cx: number;
  cy: number;
  radius: number;
  trueRgb: RGB;
  secondaryRgb?: RGB;
  isBoundary: boolean;
  isTexturedWater: boolean;
  isClippedBorder: boolean;
  isTouchingPair: boolean;
  trueGroupLabel: string;
  maskArea: number;
}

export interface SyntheticScene {
  name: string;
  tabletop: TabletopKind;
  width: number;
  height: number;
  rgba: Uint8Array;
  gtInstanceMap: Int32Array; // 0 = bg, 1..N = piece id
  pieces: GroundTruthPiece[];
  hasGlare: boolean;
  hasShadow: boolean;
  hasVignette: boolean;
  colorTempTint: [number, number, number];
}

export interface SceneConfig {
  name: string;
  seed: number;
  width: number;
  height: number;
  tabletop: TabletopKind;
  pieceCount: number;
  touchingPairs: number;
  borderClippedCount: number;
  hasShadow: boolean;
  hasGlare: boolean;
  hasVignette: boolean;
  has420Subsampling: boolean;
  colorTempTint: [number, number, number]; // linear RGB illuminant multipliers
}

const PUZZLE_PALETTE: Array<{ label: string; rgb: RGB; textured?: boolean }> = [
  { label: 'Sky Blue', rgb: { r: 62, g: 152, b: 236 } },
  { label: 'Rippled Water', rgb: { r: 58, g: 146, b: 228 }, textured: true },
  { label: 'Forest Green', rgb: { r: 44, g: 138, b: 72 } },
  { label: 'Sunset Red', rgb: { r: 214, g: 58, b: 48 } },
  { label: 'Warm Gold', rgb: { r: 236, g: 188, b: 52 } },
  { label: 'Deep Indigo', rgb: { r: 48, g: 52, b: 118 } },
];

/**
 * Render a realistic procedural tabletop scene with jigsaw-like lobed silhouettes,
 * 11% beveled cardboard rims, directional cast shadows, glossy glare hotspots,
 * radial vignetting, wood grain/cloth texture, and optional 4:2:0 chroma subsampling.
 */
export function generateSyntheticTabletop(cfg: SceneConfig): SyntheticScene {
  const rng = createRng(cfg.seed);
  const { width, height } = cfg;
  const linR = new Float32Array(width * height);
  const linG = new Float32Array(width * height);
  const linB = new Float32Array(width * height);
  const gtInstanceMap = new Int32Array(width * height);

  // 1. Render tabletop background in linear RGB
  for (let y = 0; y < height; y++) {
    for (let x = 0; x < width; x++) {
      const idx = y * width + x;
      let r = 0.22;
      let g = 0.23;
      let b = 0.24;

      if (cfg.tabletop === 'matte-gray') {
        const n = (rng() - 0.5) * 0.012;
        r = 0.19 + n;
        g = 0.20 + n;
        b = 0.21 + n;
      } else if (cfg.tabletop === 'wood-grain') {
        const grain =
          Math.sin(y * 0.22 + Math.sin(x * 0.015) * 3.5) * 0.045 +
          Math.sin(y * 0.71) * 0.015;
        r = 0.31 + grain;
        g = 0.17 + grain * 0.65;
        b = 0.08 + grain * 0.35;
      } else if (cfg.tabletop === 'dark-walnut') {
        const grain = Math.sin(y * 0.28 + Math.sin(x * 0.02) * 2.2) * 0.018;
        r = 0.065 + grain;
        g = 0.042 + grain * 0.7;
        b = 0.028 + grain * 0.5;
      } else if (cfg.tabletop === 'white-cloth') {
        const weave = ((x & 2) === 0 ? 0.012 : -0.012) + ((y & 2) === 0 ? 0.012 : -0.012);
        r = 0.78 + weave;
        g = 0.77 + weave;
        b = 0.75 + weave;
      }

      linR[idx] = Math.max(0.01, r);
      linG[idx] = Math.max(0.01, g);
      linB[idx] = Math.max(0.01, b);
    }
  }

  // 2. Place non-overlapping puzzle pieces (plus controlled touching pairs & border-clipped pieces)
  const pieces: GroundTruthPiece[] = [];
  const baseRadius = Math.round(Math.min(width, height) * 0.044); // ~26px radius (~52px piece at 800x600)
  const placed: Array<{ cx: number; cy: number; r: number }> = [];

  const canPlace = (cx: number, cy: number, r: number, minGap: number) => {
    for (const p of placed) {
      if (Math.hypot(cx - p.cx, cy - p.cy) < r + p.r + minGap) return false;
    }
    return true;
  };

  let nextId = 1;

  // Place touching pairs first
  for (let t = 0; t < cfg.touchingPairs; t++) {
    for (let attempt = 0; attempt < 200; attempt++) {
      const cx1 = Math.round(baseRadius * 2.5 + rng() * (width - baseRadius * 6));
      const cy1 = Math.round(baseRadius * 2.5 + rng() * (height - baseRadius * 5));
      const cx2 = cx1 + Math.round(baseRadius * 1.92);
      const cy2 = cy1 + Math.round((rng() - 0.5) * 6);
      if (canPlace(cx1, cy1, baseRadius, 12) && canPlace(cx2, cy2, baseRadius, 12)) {
        for (const [cx, cy] of [
          [cx1, cy1],
          [cx2, cy2],
        ]) {
          const pal = PUZZLE_PALETTE[(nextId - 1) % PUZZLE_PALETTE.length];
          placed.push({ cx, cy, r: baseRadius });
          pieces.push({
            id: nextId++,
            cx,
            cy,
            radius: baseRadius,
            trueRgb: pal.rgb,
            isBoundary: false,
            isTexturedWater: !!pal.textured,
            isClippedBorder: false,
            isTouchingPair: true,
            trueGroupLabel: pal.label,
            maskArea: 0,
          });
        }
        break;
      }
    }
  }

  // Place normal isolated pieces (including 15% multi-color boundary pieces)
  const isolatedTarget = Math.max(0, cfg.pieceCount - pieces.length - cfg.borderClippedCount);
  for (let i = 0; i < isolatedTarget; i++) {
    for (let attempt = 0; attempt < 250; attempt++) {
      const r = Math.round(baseRadius * (0.9 + rng() * 0.2));
      const cx = Math.round(r * 1.9 + rng() * (width - r * 3.8));
      const cy = Math.round(r * 1.9 + rng() * (height - r * 3.8));
      if (canPlace(cx, cy, r, 10)) {
        const pal = PUZZLE_PALETTE[(nextId - 1) % PUZZLE_PALETTE.length];
        const isBoundary = i % 7 === 0;
        const secPal = PUZZLE_PALETTE[(nextId + 1) % PUZZLE_PALETTE.length];
        placed.push({ cx, cy, r });
        pieces.push({
          id: nextId++,
          cx,
          cy,
          radius: r,
          trueRgb: pal.rgb,
          secondaryRgb: isBoundary ? secPal.rgb : undefined,
          isBoundary,
          isTexturedWater: !isBoundary && !!pal.textured,
          isClippedBorder: false,
          isTouchingPair: false,
          trueGroupLabel: isBoundary ? 'Multi-Color' : pal.label,
          maskArea: 0,
        });
        break;
      }
    }
  }

  // Place border-clipped pieces (touching image frame edges)
  for (let b = 0; b < cfg.borderClippedCount; b++) {
    const side = b % 4;
    const cx =
      side === 0
        ? 4
        : side === 1
          ? width - 5
          : Math.round(width * (0.2 + 0.6 * rng()));
    const cy =
      side === 2
        ? 4
        : side === 3
          ? height - 5
          : Math.round(height * (0.2 + 0.6 * rng()));
    const pal = PUZZLE_PALETTE[b % PUZZLE_PALETTE.length];
    pieces.push({
      id: nextId++,
      cx,
      cy,
      radius: baseRadius,
      trueRgb: pal.rgb,
      isBoundary: false,
      isTexturedWater: false,
      isClippedBorder: true,
      isTouchingPair: false,
      trueGroupLabel: pal.label,
      maskArea: 0,
    });
  }

  // 3. Draw cast shadows first (directional offset +5px, +5px, alpha = 0.52)
  if (cfg.hasShadow) {
    for (const piece of pieces) {
      const r = piece.radius;
      const sx = piece.cx + 5;
      const sy = piece.cy + 5;
      for (let y = Math.max(0, sy - r - 6); y < Math.min(height, sy + r + 6); y++) {
        for (let x = Math.max(0, sx - r - 6); x < Math.min(width, sx + r + 6); x++) {
          if (isInsideJigsawShape(x - sx, y - sy, r)) {
            const idx = y * width + x;
            linR[idx] *= 0.52;
            linG[idx] *= 0.52;
            linB[idx] *= 0.52;
          }
        }
      }
    }
  }

  // 4. Draw puzzle pieces with 11% cardboard bevel rim + optional texture/boundary + glare
  for (const piece of pieces) {
    const r = piece.radius;
    const pr = SRGB_TO_LINEAR_LUT[piece.trueRgb.r];
    const pg = SRGB_TO_LINEAR_LUT[piece.trueRgb.g];
    const pb = SRGB_TO_LINEAR_LUT[piece.trueRgb.b];
    const sr = piece.secondaryRgb ? SRGB_TO_LINEAR_LUT[piece.secondaryRgb.r] : pr;
    const sg = piece.secondaryRgb ? SRGB_TO_LINEAR_LUT[piece.secondaryRgb.g] : pg;
    const sb = piece.secondaryRgb ? SRGB_TO_LINEAR_LUT[piece.secondaryRgb.b] : pb;

    const glareCx = piece.cx - r * 0.25;
    const glareCy = piece.cy - r * 0.25;
    const glareR = r * 0.34;

    for (let y = Math.max(0, piece.cy - r - 8); y < Math.min(height, piece.cy + r + 8); y++) {
      for (let x = Math.max(0, piece.cx - r - 8); x < Math.min(width, piece.cx + r + 8); x++) {
        const dx = x - piece.cx;
        const dy = y - piece.cy;
        const inside = isInsideJigsawShape(dx, dy, r);
        if (!inside) continue;

        const idx = y * width + x;
        gtInstanceMap[idx] = piece.id;
        piece.maskArea++;

        // Bevel rim (outer ~11% of piece width has darker cardboard edge tint, R13)
        const isRim = !isInsideJigsawShape(dx, dy, r * 0.87);

        let cr = pr;
        let cg = pg;
        let cb = pb;
        if (piece.isBoundary && dx > 0) {
          cr = sr;
          cg = sg;
          cb = sb;
        }
        if (piece.isTexturedWater) {
          const ripple = Math.sin(dy * 0.95) * 0.08 + Math.cos(dx * 0.35) * 0.025;
          cr = Math.max(0.01, cr + ripple);
          cg = Math.max(0.01, cg + ripple);
          cb = Math.max(0.01, cb + ripple);
        }

        if (isRim) {
          // Cardboard bevel mixes dark warm gray cardboard edge
          cr = cr * 0.55 + 0.08;
          cg = cg * 0.55 + 0.075;
          cb = cb * 0.55 + 0.065;
        }

        // Specular glare hotspot on ~40% of pieces when enabled
        if (cfg.hasGlare && piece.id % 5 < 2) {
          const gd = Math.hypot(x - glareCx, y - glareCy);
          if (gd < glareR) {
            const gStrength = Math.pow(1 - gd / glareR, 1.5) * 1.1;
            cr += gStrength;
            cg += gStrength;
            cb += gStrength;
          }
        }

        linR[idx] = cr;
        linG[idx] = cg;
        linB[idx] = cb;
      }
    }
  }

  // 5. Apply radial vignetting + directional light gradient + illuminant color temp tint
  const [tr, tg, tb] = cfg.colorTempTint;
  const cxFrame = width / 2;
  const cyFrame = height / 2;
  const maxR2 = cxFrame * cxFrame + cyFrame * cyFrame;
  const rgba = new Uint8Array(width * height * 4);

  for (let y = 0; y < height; y++) {
    const gradXFactor = cfg.hasVignette ? 1.15 - 0.3 * (y / height) : 1.0;
    for (let x = 0; x < width; x++) {
      const idx = y * width + x;
      let illum = gradXFactor;
      if (cfg.hasVignette) {
        const dx = x - cxFrame;
        const dy = y - cyFrame;
        const r2 = (dx * dx + dy * dy) / maxR2;
        illum *= 1 - 0.28 * r2;
      }
      const p4 = idx * 4;
      rgba[p4] = linearToSrgbByte(linR[idx] * illum * tr);
      rgba[p4 + 1] = linearToSrgbByte(linG[idx] * illum * tg);
      rgba[p4 + 2] = linearToSrgbByte(linB[idx] * illum * tb);
      rgba[p4 + 3] = 255;
    }
  }

  // 6. Simulate JPEG 4:2:0 chroma subsampling (2x2 Cb/Cr box average, R22)
  if (cfg.has420Subsampling) {
    for (let y = 0; y + 1 < height; y += 2) {
      for (let x = 0; x + 1 < width; x += 2) {
        let cbSum = 0;
        let crSum = 0;
        const ys = [0, 0, 0, 0];
        const coords = [
          (y * width + x) * 4,
          (y * width + x + 1) * 4,
          ((y + 1) * width + x) * 4,
          ((y + 1) * width + x + 1) * 4,
        ];
        for (let k = 0; k < 4; k++) {
          const p = coords[k];
          const r = rgba[p];
          const g = rgba[p + 1];
          const b = rgba[p + 2];
          ys[k] = 0.299 * r + 0.587 * g + 0.114 * b;
          cbSum += -0.168736 * r - 0.331264 * g + 0.5 * b;
          crSum += 0.5 * r - 0.418688 * g - 0.081312 * b;
        }
        const cb = cbSum / 4;
        const cr = crSum / 4;
        for (let k = 0; k < 4; k++) {
          const p = coords[k];
          const Y = ys[k];
          rgba[p] = Math.max(0, Math.min(255, Math.round(Y + 1.402 * cr)));
          rgba[p + 1] = Math.max(
            0,
            Math.min(255, Math.round(Y - 0.344136 * cb - 0.714136 * cr))
          );
          rgba[p + 2] = Math.max(0, Math.min(255, Math.round(Y + 1.772 * cb)));
        }
      }
    }
  }

  return {
    name: cfg.name,
    tabletop: cfg.tabletop,
    width,
    height,
    rgba,
    gtInstanceMap,
    pieces,
    hasGlare: cfg.hasGlare,
    hasShadow: cfg.hasShadow,
    hasVignette: cfg.hasVignette,
    colorTempTint: cfg.colorTempTint,
  };
}

/**
 * Procedural jigsaw-piece silhouette: square body + 1 right tab + 1 top tab + 1 left blank.
 */
function isInsideJigsawShape(dx: number, dy: number, r: number): boolean {
  const half = r * 0.76;
  const inBody = Math.abs(dx) <= half && Math.abs(dy) <= half;
  const tabR = r * 0.29;
  const inRightTab = Math.hypot(dx - (half + tabR * 0.55), dy) <= tabR;
  const inTopTab = Math.hypot(dx, dy + (half + tabR * 0.55)) <= tabR;
  const inLeftBlank = Math.hypot(dx + (half - tabR * 0.45), dy) <= tabR * 0.92;
  return (inBody || inRightTab || inTopTab) && !inLeftBlank;
}

/** Adjusted Rand Index (ARI) for clustering evaluation (R46). */
export function computeARI(trueLabels: string[], predLabels: number[]): number {
  const n = trueLabels.length;
  if (n <= 1) return 1;
  const trueMap = new Map<string, number>();
  const tIds = trueLabels.map((l) => {
    if (!trueMap.has(l)) trueMap.set(l, trueMap.size);
    return trueMap.get(l)!;
  });
  const predMap = new Map<number, number>();
  const pIds = predLabels.map((l) => {
    if (!predMap.has(l)) predMap.set(l, predMap.size);
    return predMap.get(l)!;
  });

  const R = trueMap.size;
  const C = predMap.size;
  const table = new Int32Array(R * C);
  const rowSums = new Int32Array(R);
  const colSums = new Int32Array(C);

  for (let i = 0; i < n; i++) {
    table[tIds[i] * C + pIds[i]]++;
    rowSums[tIds[i]]++;
    colSums[pIds[i]]++;
  }

  const comb2 = (k: number) => (k * (k - 1)) / 2;
  let sumComb = 0;
  for (let i = 0; i < table.length; i++) sumComb += comb2(table[i]);
  let sumRow = 0;
  for (let i = 0; i < R; i++) sumRow += comb2(rowSums[i]);
  let sumCol = 0;
  for (let i = 0; i < C; i++) sumCol += comb2(colSums[i]);

  const totalComb = comb2(n);
  const expected = (sumRow * sumCol) / totalComb;
  const maxIndex = 0.5 * (sumRow + sumCol);
  if (maxIndex === expected) return 1;
  return (sumComb - expected) / (maxIndex - expected);
}
