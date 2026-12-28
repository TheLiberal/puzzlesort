import {
  GroupingOptions,
  LabColor,
  PieceGroup,
  PuzzlePiece,
  RGB,
} from '../types/puzzle';
import {
  describeColorFamily,
  labDistance,
  rgbToHex,
  rgbToHsl,
  rgbToLab,
} from './colorAnalysis';

export interface GroupingResult {
  groups: PieceGroup[];
  pieces: PuzzlePiece[];
}

function makeId(prefix: string): string {
  return `${prefix}_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 8)}`;
}

/**
 * Deterministically estimate a sensible cluster count K based on piece count
 * and how spread out the pieces are in CIELAB space.
 */
export function estimateClusterCount(pieces: PuzzlePiece[]): number {
  const n = pieces.length;
  if (n <= 1) return Math.max(1, n);
  if (n <= 4) return Math.min(2, n);

  // Measure pairwise color diversity
  let maxDist = 0;
  for (let i = 0; i < n; i++) {
    for (let j = i + 1; j < n; j++) {
      const d = labDistance(
        pieces[i].colorProfile.dominantLab,
        pieces[j].colorProfile.dominantLab
      );
      if (d > maxDist) maxDist = d;
    }
  }

  if (maxDist < 16) return 1;
  const baseK = Math.round(Math.sqrt(n / 1.5)) + 1;
  const diversityCap = Math.max(2, Math.round(maxDist / 18));
  return Math.max(2, Math.min(8, baseK, diversityCap, n));
}

/**
 * K-means++ clustering in CIELAB color space (deterministic initialization using
 * farthest-point seeding so repeated runs produce stable, predictable groups).
 */
export function kMeansLabClusters(
  pieces: PuzzlePiece[],
  k: number,
  maxIterations = 25
): { assignments: number[]; centroids: LabColor[] } {
  const n = pieces.length;
  if (n === 0) return { assignments: [], centroids: [] };

  const clampedK = Math.max(1, Math.min(k, n));
  const points = pieces.map((p) => p.colorProfile.dominantLab);

  // Deterministic farthest-point seeding (K-means++ style without randomness)
  const centroids: LabColor[] = [];
  // Seed 0: piece with highest chroma (or first piece)
  let firstIdx = 0;
  let bestChroma = -1;
  for (let i = 0; i < n; i++) {
    const chroma = Math.hypot(points[i].a, points[i].b);
    if (chroma > bestChroma) {
      bestChroma = chroma;
      firstIdx = i;
    }
  }
  centroids.push({ ...points[firstIdx] });

  while (centroids.length < clampedK) {
    let farthestIdx = 0;
    let farthestDist = -1;
    for (let i = 0; i < n; i++) {
      let minDist = Infinity;
      for (const c of centroids) {
        const d = labDistance(points[i], c);
        if (d < minDist) minDist = d;
      }
      if (minDist > farthestDist) {
        farthestDist = minDist;
        farthestIdx = i;
      }
    }
    centroids.push({ ...points[farthestIdx] });
  }

  const assignments = new Array<number>(n).fill(0);

  for (let iter = 0; iter < maxIterations; iter++) {
    let changed = false;

    // Assignment step
    for (let i = 0; i < n; i++) {
      let bestCluster = 0;
      let bestDist = Infinity;
      for (let c = 0; c < clampedK; c++) {
        const d = labDistance(points[i], centroids[c]);
        if (d < bestDist) {
          bestDist = d;
          bestCluster = c;
        }
      }
      if (assignments[i] !== bestCluster) {
        assignments[i] = bestCluster;
        changed = true;
      }
    }

    if (!changed && iter > 0) break;

    // Update step
    const sums = Array.from({ length: clampedK }, () => ({
      L: 0,
      a: 0,
      b: 0,
      count: 0,
    }));

    for (let i = 0; i < n; i++) {
      const cluster = assignments[i];
      sums[cluster].L += points[i].L;
      sums[cluster].a += points[i].a;
      sums[cluster].b += points[i].b;
      sums[cluster].count++;
    }

    for (let c = 0; c < clampedK; c++) {
      if (sums[c].count > 0) {
        centroids[c] = {
          L: sums[c].L / sums[c].count,
          a: sums[c].a / sums[c].count,
          b: sums[c].b / sums[c].count,
        };
      }
    }
  }

  return { assignments, centroids };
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
 * Auto-group all pieces in a puzzle according to the chosen GroupingOptions.
 * Preserves any user-pinned manual groups and their pieces if desired, or regroups
 * all unpinned pieces cleanly.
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

  // Strategy 3: Smart CIELAB K-means++ clustering (default)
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
    return { list, avgRgb, hsl, baseName: describeColorFamily(hsl) };
  });

  clustersWithStats.sort((a, b) => {
    if (a.hsl.s < 15 && b.hsl.s >= 15) return 1;
    if (b.hsl.s < 15 && a.hsl.s >= 15) return -1;
    if (a.hsl.s < 15 && b.hsl.s < 15) return a.hsl.l - b.hsl.l;
    return a.hsl.h - b.hsl.h;
  });

  // Deduplicate group names if two clusters share the same base color family
  const nameCounts = new Map<string, number>();
  for (const c of clustersWithStats) {
    nameCounts.set(c.baseName, (nameCounts.get(c.baseName) || 0) + 1);
  }
  const seenCounts = new Map<string, number>();

  for (const cluster of clustersWithStats) {
    const total = nameCounts.get(cluster.baseName) || 1;
    let name = cluster.baseName;
    if (total > 1) {
      const idx = (seenCounts.get(cluster.baseName) || 0) + 1;
      seenCounts.set(cluster.baseName, idx);
      name = `${cluster.baseName} ${idx}`;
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
 * Find the closest existing group for a newly photographed piece (for instant
 * live assignment when taking photos, without reshuffling existing groups).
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

  // Compare against each group's average color (from its pieces or swatch)
  let bestGroupId: string | null = null;
  let bestDist = Infinity;

  for (const g of groups) {
    if (separateEdges && /corner|edge|border/i.test(g.name) && piece.shapeTag === 'interior') {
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

    const dist = labDistance(piece.colorProfile.dominantLab, rgbToLab(refRgb));
    if (dist < bestDist) {
      bestDist = dist;
      bestGroupId = g.id;
    }
  }

  // Only auto-assign if reasonably close; otherwise let user re-run Auto-Group
  return bestDist <= 32 ? bestGroupId : null;
}
