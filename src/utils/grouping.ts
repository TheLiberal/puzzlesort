import {
  GroupingOptions,
  OKLabColor,
  PieceGroup,
  PuzzlePiece,
  RGB,
} from '../types/puzzle';
import {
  describeColorFamily,
  oklabDistance,
  rgbToHex,
  rgbToHsl,
  rgbToOklab,
} from './colorAnalysis';

export interface GroupingResult {
  groups: PieceGroup[];
  pieces: PuzzlePiece[];
}

function makeId(prefix: string): string {
  return `${prefix}_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 8)}`;
}

function getPieceOklab(piece: PuzzlePiece): OKLabColor {
  return (
    piece.colorProfile.dominantOklab ??
    rgbToOklab(piece.colorProfile.dominantRgb)
  );
}

/**
 * Build block-balanced feature vectors combining Cartesian OKLab (chroma-weighted)
 * with normalized gradient texture energy (sqrt(w_m / d_m) scaling per Baya et al. 2017)
 * so similarly-colored sky vs. rippled water pieces cleanly separate.
 */
function buildFeatureVectors(pieces: PuzzlePiece[]): number[][] {
  const n = pieces.length;
  const oklabs = pieces.map(getPieceOklab);
  const hasTextureSignal = pieces.some(
    (p) => (p.colorProfile.textureEnergy ?? 0) > 8
  );

  if (!hasTextureSignal || n < 4) {
    return oklabs.map((c) => [c.L, c.a * 1.5, c.b * 1.5]);
  }

  const textures = pieces.map((p) => p.colorProfile.textureEnergy ?? 0);
  const meanStd = (vals: number[]) => {
    const m = vals.reduce((s, v) => s + v, 0) / vals.length;
    const variance = vals.reduce((s, v) => s + (v - m) * (v - m), 0) / vals.length;
    return [m, Math.sqrt(variance) || 1];
  };

  const [mL, sL] = meanStd(oklabs.map((c) => c.L));
  const [mA, sA] = meanStd(oklabs.map((c) => c.a));
  const [mB, sB] = meanStd(oklabs.map((c) => c.b));
  const [mT, sT] = meanStd(textures);

  // Only include texture block if there is meaningful texture spread across pieces
  if (sT < 6) {
    return oklabs.map((c) => [c.L, c.a * 1.5, c.b * 1.5]);
  }

  const wColor = Math.sqrt(0.78 / 3);
  const wTex = Math.sqrt(0.22 / 1);

  return oklabs.map((c, i) => [
    ((c.L - mL) / sL) * wColor,
    ((c.a - mA) / sA) * wColor * 1.25,
    ((c.b - mB) / sB) * wColor * 1.25,
    ((textures[i] - mT) / sT) * wTex,
  ]);
}

function vecDistSq(a: number[], b: number[]): number {
  let s = 0;
  for (let i = 0; i < a.length; i++) {
    const d = a[i] - b[i];
    s += d * d;
  }
  return s;
}

/**
 * Deterministic k-means++ clustering on arbitrary feature vectors.
 */
function kMeansVectors(
  vecs: number[][],
  k: number,
  maxIterations = 25
): { assignments: number[]; centroids: number[][] } {
  const n = vecs.length;
  if (n === 0) return { assignments: [], centroids: [] };

  const clampedK = Math.max(1, Math.min(k, n));
  const d = vecs[0].length;

  // Seed 0: piece farthest from corpus mean (deterministic)
  const mean = new Array<number>(d).fill(0);
  for (let i = 0; i < n; i++) {
    for (let j = 0; j < d; j++) mean[j] += vecs[i][j];
  }
  for (let j = 0; j < d; j++) mean[j] /= n;

  let firstIdx = 0;
  let bestFromMean = -1;
  for (let i = 0; i < n; i++) {
    const dist = vecDistSq(vecs[i], mean);
    if (dist > bestFromMean) {
      bestFromMean = dist;
      firstIdx = i;
    }
  }

  const centroids: number[][] = [vecs[firstIdx].slice()];
  while (centroids.length < clampedK) {
    let farthestIdx = 0;
    let farthestDist = -1;
    for (let i = 0; i < n; i++) {
      let minDist = Infinity;
      for (const c of centroids) {
        const dd = vecDistSq(vecs[i], c);
        if (dd < minDist) minDist = dd;
      }
      if (minDist > farthestDist) {
        farthestDist = minDist;
        farthestIdx = i;
      }
    }
    centroids.push(vecs[farthestIdx].slice());
  }

  const assignments = new Array<number>(n).fill(0);
  for (let iter = 0; iter < maxIterations; iter++) {
    let changed = false;
    for (let i = 0; i < n; i++) {
      let bestC = 0;
      let bestD = Infinity;
      for (let c = 0; c < clampedK; c++) {
        const dd = vecDistSq(vecs[i], centroids[c]);
        if (dd < bestD) {
          bestD = dd;
          bestC = c;
        }
      }
      if (assignments[i] !== bestC) {
        assignments[i] = bestC;
        changed = true;
      }
    }
    if (!changed && iter > 0) break;

    const sums = Array.from({ length: clampedK }, () => new Float64Array(d));
    const counts = new Int32Array(clampedK);
    for (let i = 0; i < n; i++) {
      const c = assignments[i];
      counts[c]++;
      for (let j = 0; j < d; j++) sums[c][j] += vecs[i][j];
    }
    for (let c = 0; c < clampedK; c++) {
      if (counts[c] > 0) {
        for (let j = 0; j < d; j++) centroids[c][j] = sums[c][j] / counts[c];
      }
    }
  }

  return { assignments, centroids };
}

/**
 * Mean Silhouette score for automatic K selection (Rousseeuw 1987, R34).
 */
function silhouetteScore(vecs: number[][], labels: number[]): number {
  const n = vecs.length;
  if (n <= 2) return 0;

  let total = 0;
  for (let i = 0; i < n; i++) {
    const ci = labels[i];
    let aSum = 0;
    let aCnt = 0;
    const bSums = new Map<number, { sum: number; cnt: number }>();

    for (let j = 0; j < n; j++) {
      if (i === j) continue;
      const d = Math.sqrt(vecDistSq(vecs[i], vecs[j]));
      const cj = labels[j];
      if (cj === ci) {
        aSum += d;
        aCnt++;
      } else {
        const entry = bSums.get(cj);
        if (entry) {
          entry.sum += d;
          entry.cnt++;
        } else {
          bSums.set(cj, { sum: d, cnt: 1 });
        }
      }
    }

    if (aCnt === 0 || bSums.size === 0) continue;
    const a = aSum / aCnt;
    let b = Infinity;
    for (const entry of bSums.values()) {
      b = Math.min(b, entry.sum / entry.cnt);
    }
    const denom = Math.max(a, b);
    if (denom > 0) total += (b - a) / denom;
  }

  return total / n;
}

/**
 * Deterministically estimate optimal K using Auto-K Silhouette in OKLab+Texture space.
 * Handles K = 1 separately via maximum pairwise OKLab color spread.
 */
export function estimateClusterCount(pieces: PuzzlePiece[]): number {
  const n = pieces.length;
  if (n <= 1) return Math.max(1, n);
  if (n <= 3) return Math.min(2, n);

  const oklabs = pieces.map(getPieceOklab);
  let maxDist = 0;
  for (let i = 0; i < n; i++) {
    for (let j = i + 1; j < n; j++) {
      const d = oklabDistance(oklabs[i], oklabs[j], 1.5);
      if (d > maxDist) maxDist = d;
    }
  }
  if (maxDist < 0.08) return 1;

  const vecs = buildFeatureVectors(pieces);
  const kMax = Math.min(7, n - 1);
  let bestK = 2;
  let bestSil = -2;

  for (let k = 2; k <= kMax; k++) {
    const { assignments } = kMeansVectors(vecs, k);
    const sil = silhouetteScore(vecs, assignments);
    if (sil > bestSil) {
      bestSil = sil;
      bestK = k;
    }
  }

  return bestK;
}

/**
 * K-means++ clustering in Cartesian OKLab + optional block-balanced texture space.
 */
export function kMeansLabClusters(
  pieces: PuzzlePiece[],
  k: number,
  maxIterations = 25
): { assignments: number[]; centroids: number[][] } {
  const vecs = buildFeatureVectors(pieces);
  return kMeansVectors(vecs, k, maxIterations);
}

function averageRgbOfPieces(pieces: PuzzlePiece[]): RGB {
  if (pieces.length === 0) return { r: 100, g: 116, b: 139 };
  let r = 0;
  let g = 0;
  let b = 0;
  for (const p of pieces) {
    r += p.colorProfile.dominantRgb.r;
    g += p.colorProfile.dominantRgb.g;
    b += p.colorProfile.dominantRgb.b;
  }
  return {
    r: Math.round(r / pieces.length),
    g: Math.round(g / pieces.length),
    b: Math.round(b / pieces.length),
  };
}

/**
 * Auto-group all unpinned pieces in a puzzle according to the chosen GroupingOptions.
 * Uses Cartesian OKLab + block-balanced texture fusion + Auto-K Silhouette,
 * separates edges/corners if enabled, and routes multi-color boundary pieces cleanly.
 */
export function groupPuzzlePieces(
  puzzleId: string,
  pieces: PuzzlePiece[],
  existingGroups: PieceGroup[],
  options: GroupingOptions
): GroupingResult {
  const now = Date.now();
  const pinnedGroups = existingGroups.filter((g) => g.isPinned);
  const pinnedGroupIds = new Set(pinnedGroups.map((g) => g.id));

  const pinnedPieces: PuzzlePiece[] = [];
  const toGroup: PuzzlePiece[] = [];

  for (const piece of pieces) {
    if (piece.groupId && pinnedGroupIds.has(piece.groupId)) {
      pinnedPieces.push(piece);
    } else {
      toGroup.push(piece);
    }
  }

  if (toGroup.length === 0) {
    return { groups: [...pinnedGroups], pieces: [...pinnedPieces] };
  }

  const newGroups: PieceGroup[] = [...pinnedGroups];
  const updatedPieces: PuzzlePiece[] = [...pinnedPieces];

  // Strategy 1: Pure shape grouping (Corners, Edges, Interior)
  if (options.strategy === 'shape') {
    const buckets: Record<'corner' | 'edge' | 'interior', PuzzlePiece[]> = {
      corner: [],
      edge: [],
      interior: [],
    };
    for (const piece of toGroup) {
      buckets[piece.shapeTag].push(piece);
    }

    const specs: Array<{
      key: 'corner' | 'edge' | 'interior';
      name: string;
      swatch: string;
    }> = [
      { key: 'corner', name: 'Corner Pieces', swatch: '#F59E0B' },
      { key: 'edge', name: 'Edge Pieces', swatch: '#3B82F6' },
      { key: 'interior', name: 'Interior Pieces', swatch: '#6366F1' },
    ];

    for (const spec of specs) {
      const list = buckets[spec.key];
      if (list.length === 0) continue;
      const groupId = makeId('grp');
      newGroups.push({
        id: groupId,
        puzzleId,
        name: spec.name,
        swatchHex: spec.swatch,
        isAutoGenerated: true,
        createdAt: now,
      });
      for (const p of list) {
        updatedPieces.push({ ...p, groupId });
      }
    }

    return { groups: newGroups, pieces: updatedPieces };
  }

  // Optionally separate edges & corners before color grouping
  let colorPool = toGroup;
  if (options.separateEdges) {
    const corners = toGroup.filter((p) => p.shapeTag === 'corner');
    const edges = toGroup.filter((p) => p.shapeTag === 'edge');
    colorPool = toGroup.filter((p) => p.shapeTag === 'interior');

    if (corners.length > 0) {
      const groupId = makeId('grp');
      newGroups.push({
        id: groupId,
        puzzleId,
        name: 'Corners',
        swatchHex: '#F59E0B',
        isAutoGenerated: true,
        createdAt: now,
      });
      for (const p of corners) updatedPieces.push({ ...p, groupId });
    }

    if (edges.length > 0) {
      const groupId = makeId('grp');
      newGroups.push({
        id: groupId,
        puzzleId,
        name: 'Edges & Border',
        swatchHex: '#0EA5E9',
        isAutoGenerated: true,
        createdAt: now,
      });
      for (const p of edges) updatedPieces.push({ ...p, groupId });
    }
  }

  // Separate multi-color boundary pieces into a dedicated tray when present
  const multiColorPieces = colorPool.filter((p) => p.colorProfile.isMultiColor);
  if (multiColorPieces.length > 0 && multiColorPieces.length < colorPool.length) {
    colorPool = colorPool.filter((p) => !p.colorProfile.isMultiColor);
    const groupId = makeId('grp');
    newGroups.push({
      id: groupId,
      puzzleId,
      name: 'Multi-Color Transitions',
      swatchHex: '#8B5CF6',
      isAutoGenerated: true,
      createdAt: now,
    });
    for (const p of multiColorPieces) updatedPieces.push({ ...p, groupId });
  }

  if (colorPool.length === 0) {
    return { groups: newGroups, pieces: updatedPieces };
  }

  // Strategy 2: Color-family buckets
  if (options.strategy === 'color-family') {
    const byFamily = new Map<string, PuzzlePiece[]>();
    for (const p of colorPool) {
      const family = p.colorProfile.colorFamily;
      const arr = byFamily.get(family);
      if (arr) arr.push(p);
      else byFamily.set(family, [p]);
    }

    const sortedFamilies = Array.from(byFamily.entries()).sort(
      (a, b) => b[1].length - a[1].length
    );

    for (const [familyName, list] of sortedFamilies) {
      const avgRgb = averageRgbOfPieces(list);
      const groupId = makeId('grp');
      newGroups.push({
        id: groupId,
        puzzleId,
        name: familyName,
        swatchHex: rgbToHex(avgRgb),
        isAutoGenerated: true,
        createdAt: now,
      });
      for (const p of list) {
        updatedPieces.push({ ...p, groupId });
      }
    }

    return { groups: newGroups, pieces: updatedPieces };
  }

  // Strategy 3: Smart OKLab + Texture K-means++ with Auto-K Silhouette (default)
  const k =
    options.clusterCount > 0
      ? Math.min(options.clusterCount, colorPool.length)
      : estimateClusterCount(colorPool);

  const { assignments } = kMeansLabClusters(colorPool, k);

  const clusterBuckets = new Map<number, PuzzlePiece[]>();
  for (let i = 0; i < colorPool.length; i++) {
    const clusterIdx = assignments[i];
    const bucket = clusterBuckets.get(clusterIdx);
    if (bucket) bucket.push(colorPool[i]);
    else clusterBuckets.set(clusterIdx, [colorPool[i]]);
  }

  // Sort clusters by hue/lightness so groups appear in a pleasing visual spectrum
  const clustersWithStats = Array.from(clusterBuckets.values()).map((list) => {
    const avgRgb = averageRgbOfPieces(list);
    const hsl = rgbToHsl(avgRgb);
    const avgTex =
      list.reduce((s, p) => s + (p.colorProfile.textureEnergy ?? 0), 0) /
      Math.max(1, list.length);
    return { list, avgRgb, hsl, avgTex, baseName: describeColorFamily(hsl) };
  });

  clustersWithStats.sort((a, b) => {
    if (a.hsl.s < 15 && b.hsl.s >= 15) return 1;
    if (b.hsl.s < 15 && a.hsl.s >= 15) return -1;
    if (a.hsl.s < 15 && b.hsl.s < 15) return a.hsl.l - b.hsl.l;
    return a.hsl.h - b.hsl.h;
  });

  // Deduplicate group names meaningfully (distinguishing Textured vs Smooth or Light vs Dark!)
  const nameGroups = new Map<string, typeof clustersWithStats>();
  for (const c of clustersWithStats) {
    const arr = nameGroups.get(c.baseName);
    if (arr) arr.push(c);
    else nameGroups.set(c.baseName, [c]);
  }

  for (const cluster of clustersWithStats) {
    const peers = nameGroups.get(cluster.baseName) ?? [cluster];
    let name = cluster.baseName;
    if (peers.length === 2) {
      const other = peers[0] === cluster ? peers[1] : peers[0];
      if (Math.abs(cluster.avgTex - other.avgTex) >= 12) {
        name =
          cluster.avgTex > other.avgTex
            ? `${cluster.baseName} (Patterned)`
            : `${cluster.baseName} (Smooth)`;
      } else if (Math.abs(cluster.hsl.l - other.hsl.l) >= 10) {
        name =
          cluster.hsl.l > other.hsl.l
            ? `Light ${cluster.baseName}`
            : `Dark ${cluster.baseName}`;
      } else {
        name = `${cluster.baseName} ${peers.indexOf(cluster) + 1}`;
      }
    } else if (peers.length > 2) {
      name = `${cluster.baseName} ${peers.indexOf(cluster) + 1}`;
    }

    const groupId = makeId('grp');
    newGroups.push({
      id: groupId,
      puzzleId,
      name,
      swatchHex: rgbToHex(cluster.avgRgb),
      isAutoGenerated: true,
      createdAt: now,
    });

    for (const p of cluster.list) {
      updatedPieces.push({ ...p, groupId });
    }
  }

  return { groups: newGroups, pieces: updatedPieces };
}

/**
 * Find the closest existing group for a newly photographed piece in OKLab space
 * (for instant live assignment without reshuffling existing groups).
 */
export function findBestGroupForPiece(
  piece: PuzzlePiece,
  groups: PieceGroup[],
  existingPieces: PuzzlePiece[],
  separateEdges: boolean
): string | null {
  if (groups.length === 0) return null;

  if (separateEdges) {
    if (piece.shapeTag === 'corner') {
      const cornerGrp = groups.find((g) => /corner/i.test(g.name));
      if (cornerGrp) return cornerGrp.id;
    }
    if (piece.shapeTag === 'edge') {
      const edgeGrp = groups.find((g) => /edge|border/i.test(g.name));
      if (edgeGrp) return edgeGrp.id;
    }
  }

  if (piece.colorProfile.isMultiColor) {
    const multiGrp = groups.find((g) => /multi-color/i.test(g.name));
    if (multiGrp) return multiGrp.id;
  }

  const pieceOk = getPieceOklab(piece);
  let bestGroupId: string | null = null;
  let bestDist = Infinity;

  for (const g of groups) {
    if (
      separateEdges &&
      /corner|edge|border/i.test(g.name) &&
      piece.shapeTag === 'interior'
    ) {
      continue;
    }
    if (/multi-color/i.test(g.name) && !piece.colorProfile.isMultiColor) {
      continue;
    }

    const members = existingPieces.filter((p) => p.groupId === g.id);
    const refRgb =
      members.length > 0
        ? averageRgbOfPieces(members)
        : {
            r: parseInt(g.swatchHex.slice(1, 3), 16) || 128,
            g: parseInt(g.swatchHex.slice(3, 5), 16) || 128,
            b: parseInt(g.swatchHex.slice(5, 7), 16) || 128,
          };

    const dist = oklabDistance(pieceOk, rgbToOklab(refRgb), 1.5);
    if (dist < bestDist) {
      bestDist = dist;
      bestGroupId = g.id;
    }
  }

  // Conservative OKLab acceptance radius (~0.18 in chroma-weighted OKLab)
  return bestDist <= 0.18 ? bestGroupId : null;
}

/**
 * Stable online incremental assignment for multi-table scans (R47):
 * Anchors all existing groups and pieces (0% tray churn) and assigns newly scanned
 * pieces into the closest matching existing group within radius T, leaving novel
 * outliers cleanly in Unsorted until the user explicitly taps "Group".
 */
export function assignPiecesOnline(
  newPieces: PuzzlePiece[],
  existingGroups: PieceGroup[],
  existingPieces: PuzzlePiece[],
  separateEdges: boolean
): PuzzlePiece[] {
  return newPieces.map((piece) => ({
    ...piece,
    groupId: findBestGroupForPiece(
      piece,
      existingGroups,
      existingPieces,
      separateEdges
    ),
  }));
}
