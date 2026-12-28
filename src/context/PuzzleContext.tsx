import React, { createContext, useCallback, useContext, useEffect, useState } from 'react';
import {
  ColorProfile,
  GroupingOptions,
  NormalizedRect,
  PieceGroup,
  PieceShapeTag,
  PuzzlePiece,
  PuzzleProject,
  TablePhoto,
} from '../types/puzzle';
import {
  createSamplePuzzleProject,
  DEFAULT_GROUPING_OPTIONS,
  loadPuzzleProjects,
  savePuzzleProjects,
} from '../storage/puzzleStorage';
import {
  assignPiecesOnline,
  findBestGroupForPiece,
  groupPuzzlePieces,
} from '../utils/grouping';
import {
  cropAndPersistPieceFromTable,
  deletePersistedPhoto,
  extractColorProfileFromPhoto,
  persistPhotoUri,
} from '../utils/photoProcessor';

export interface TableScanPieceInput {
  boundingBox: NormalizedRect;
  cropBox: NormalizedRect;
  colorProfile: ColorProfile;
  shapeTag?: PieceShapeTag;
}

interface PuzzleContextValue {
  projects: PuzzleProject[];
  isLoading: boolean;
  createProject: (name: string, targetPieceCount?: number, coverPhotoUri?: string) => Promise<PuzzleProject>;
  deleteProject: (puzzleId: string) => void;
  addDemoProject: () => PuzzleProject;
  addPieceFromPhoto: (
    puzzleId: string,
    sourcePhotoUri: string,
    shapeTag?: PieceShapeTag
  ) => Promise<PuzzlePiece | null>;
  addPiecesFromTableScan: (
    puzzleId: string,
    sourceTablePhotoUri: string,
    originalWidth: number,
    originalHeight: number,
    detectedPieces: TableScanPieceInput[],
    options?: {
      tableLabel?: string;
      onProgress?: (completed: number, total: number) => void;
    }
  ) => Promise<{ tablePhoto: TablePhoto; pieces: PuzzlePiece[] } | null>;
  updatePiece: (
    puzzleId: string,
    pieceId: string,
    updates: Partial<Pick<PuzzlePiece, 'shapeTag' | 'groupId' | 'note' | 'pickedUp'>>
  ) => void;
  deletePiece: (puzzleId: string, pieceId: string) => void;
  runAutoGroup: (puzzleId: string, optionsOverride?: GroupingOptions) => void;
  createCustomGroup: (puzzleId: string, name: string, swatchHex: string) => PieceGroup;
  renameGroup: (puzzleId: string, groupId: string, newName: string) => void;
  togglePinGroup: (puzzleId: string, groupId: string) => void;
  deleteGroup: (puzzleId: string, groupId: string) => void;
}

const PuzzleContext = createContext<PuzzleContextValue | null>(null);

function makeId(prefix: string): string {
  return `${prefix}_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 8)}`;
}

export const PuzzleProvider: React.FC<{ children: React.ReactNode }> = ({ children }) => {
  const [projects, setProjects] = useState<PuzzleProject[]>([]);
  const [isLoading, setIsLoading] = useState(true);

  useEffect(() => {
    let mounted = true;
    loadPuzzleProjects().then((loaded) => {
      if (mounted) {
        setProjects(loaded);
        setIsLoading(false);
      }
    });
    return () => {
      mounted = false;
    };
  }, []);

  const commitProjects = useCallback(
    (updater: (prev: PuzzleProject[]) => PuzzleProject[]) => {
      setProjects((prev) => {
        const next = updater(prev);
        void savePuzzleProjects(next);
        return next;
      });
    },
    []
  );

  const createProject = useCallback(
    async (
      name: string,
      targetPieceCount?: number,
      coverPhotoUri?: string
    ): Promise<PuzzleProject> => {
      const persistedCover = coverPhotoUri
        ? await persistPhotoUri(coverPhotoUri)
        : undefined;
      const now = Date.now();
      const project: PuzzleProject = {
        id: makeId('puz'),
        name: name.trim() || 'Untitled Puzzle',
        targetPieceCount,
        coverPhotoUri: persistedCover,
        createdAt: now,
        updatedAt: now,
        groupingOptions: { ...DEFAULT_GROUPING_OPTIONS },
        pieces: [],
        groups: [],
      };
      commitProjects((prev) => [project, ...prev]);
      return project;
    },
    [commitProjects]
  );

  const deleteProject = useCallback(
    (puzzleId: string) => {
      commitProjects((prev) => {
        const target = prev.find((p) => p.id === puzzleId);
        if (target) {
          if (target.coverPhotoUri) deletePersistedPhoto(target.coverPhotoUri);
          target.pieces.forEach((piece) => deletePersistedPhoto(piece.photoUri));
          target.tablePhotos?.forEach((tp) => deletePersistedPhoto(tp.photoUri));
        }
        return prev.filter((p) => p.id !== puzzleId);
      });
    },
    [commitProjects]
  );

  const addDemoProject = useCallback((): PuzzleProject => {
    const demo = createSamplePuzzleProject();
    commitProjects((prev) => [demo, ...prev]);
    return demo;
  }, [commitProjects]);

  const addPieceFromPhoto = useCallback(
    async (
      puzzleId: string,
      sourcePhotoUri: string,
      shapeTag: PieceShapeTag = 'interior'
    ): Promise<PuzzlePiece | null> => {
      const persistedUri = await persistPhotoUri(sourcePhotoUri);
      const colorProfile = await extractColorProfileFromPhoto(persistedUri);

      let createdPiece: PuzzlePiece | null = null;
      const now = Date.now();

      commitProjects((prev) =>
        prev.map((project) => {
          if (project.id !== puzzleId) return project;

          const basePiece: PuzzlePiece = {
            id: makeId('pc'),
            puzzleId,
            photoUri: persistedUri,
            createdAt: now,
            shapeTag,
            colorProfile,
            groupId: null,
          };

          const bestGroupId = findBestGroupForPiece(
            basePiece,
            project.groups,
            project.pieces,
            project.groupingOptions.separateEdges
          );

          const pieceWithGroup: PuzzlePiece = {
            ...basePiece,
            groupId: bestGroupId,
          };
          createdPiece = pieceWithGroup;

          const nextPieces = [pieceWithGroup, ...project.pieces];

          // If there are no groups yet and we just reached 3+ pieces, auto-group automatically!
          if (project.groups.length === 0 && nextPieces.length >= 3) {
            const grouped = groupPuzzlePieces(
              puzzleId,
              nextPieces,
              project.groups,
              project.groupingOptions
            );
            return {
              ...project,
              pieces: grouped.pieces,
              groups: grouped.groups,
              updatedAt: now,
            };
          }

          return {
            ...project,
            pieces: nextPieces,
            updatedAt: now,
          };
        })
      );

      return createdPiece;
    },
    [commitProjects]
  );

  const addPiecesFromTableScan = useCallback(
    async (
      puzzleId: string,
      sourceTablePhotoUri: string,
      originalWidth: number,
      originalHeight: number,
      detectedPieces: TableScanPieceInput[],
      options?: {
        tableLabel?: string;
        onProgress?: (completed: number, total: number) => void;
      }
    ): Promise<{ tablePhoto: TablePhoto; pieces: PuzzlePiece[] } | null> => {
      if (detectedPieces.length === 0) return null;

      const persistedTableUri = await persistPhotoUri(sourceTablePhotoUri, 'table');
      const tablePhotoId = makeId('tbl');
      const now = Date.now();

      const croppedUris: string[] = [];
      for (let i = 0; i < detectedPieces.length; i++) {
        const uri = await cropAndPersistPieceFromTable(
          persistedTableUri,
          originalWidth,
          originalHeight,
          detectedPieces[i].cropBox
        );
        croppedUris.push(uri);
        options?.onProgress?.(i + 1, detectedPieces.length);
      }

      let createdResult: { tablePhoto: TablePhoto; pieces: PuzzlePiece[] } | null = null;

      commitProjects((prev) =>
        prev.map((project) => {
          if (project.id !== puzzleId) return project;

          const existingTables = project.tablePhotos ?? [];
          const label =
            options?.tableLabel?.trim() ||
            `Table Photo ${existingTables.length + 1}`;

          const tablePhoto: TablePhoto = {
            id: tablePhotoId,
            puzzleId,
            photoUri: persistedTableUri,
            label,
            width: originalWidth,
            height: originalHeight,
            createdAt: now,
            detectedPieceCount: detectedPieces.length,
          };

          const newPieces: PuzzlePiece[] = detectedPieces.map((item, idx) => ({
            id: makeId('pc'),
            puzzleId,
            photoUri: croppedUris[idx],
            createdAt: now + idx,
            shapeTag: item.shapeTag ?? 'interior',
            colorProfile: item.colorProfile,
            groupId: null,
            tableLocation: {
              tablePhotoId,
              tablePhotoUri: persistedTableUri,
              boundingBox: item.boundingBox,
              tableWidth: originalWidth,
              tableHeight: originalHeight,
              tableLabel: label,
            },
          }));

          createdResult = { tablePhoto, pieces: newPieces };

          // Stable online incremental assignment (R47): if groups already exist,
          // anchor them so scanning a second section of the table doesn't reshuffle trays!
          if (project.groups.length > 0) {
            const assignedNew = assignPiecesOnline(
              newPieces,
              project.groups,
              project.pieces,
              project.groupingOptions.separateEdges
            );
            return {
              ...project,
              tablePhotos: [tablePhoto, ...existingTables],
              pieces: [...assignedNew, ...project.pieces],
              updatedAt: now,
            };
          }

          const accumulatedPieces = [...newPieces, ...project.pieces];
          const grouped = groupPuzzlePieces(
            puzzleId,
            accumulatedPieces,
            project.groups,
            project.groupingOptions
          );

          return {
            ...project,
            tablePhotos: [tablePhoto, ...existingTables],
            pieces: grouped.pieces,
            groups: grouped.groups,
            updatedAt: now,
          };
        })
      );

      return createdResult;
    },
    [commitProjects]
  );

  const updatePiece = useCallback(
    (
      puzzleId: string,
      pieceId: string,
      updates: Partial<Pick<PuzzlePiece, 'shapeTag' | 'groupId' | 'note' | 'pickedUp'>>
    ) => {
      commitProjects((prev) =>
        prev.map((project) => {
          if (project.id !== puzzleId) return project;
          return {
            ...project,
            updatedAt: Date.now(),
            pieces: project.pieces.map((p) =>
              p.id === pieceId ? { ...p, ...updates } : p
            ),
          };
        })
      );
    },
    [commitProjects]
  );

  const deletePiece = useCallback(
    (puzzleId: string, pieceId: string) => {
      commitProjects((prev) =>
        prev.map((project) => {
          if (project.id !== puzzleId) return project;
          const target = project.pieces.find((p) => p.id === pieceId);
          if (target) deletePersistedPhoto(target.photoUri);
          return {
            ...project,
            updatedAt: Date.now(),
            pieces: project.pieces.filter((p) => p.id !== pieceId),
          };
        })
      );
    },
    [commitProjects]
  );

  const runAutoGroup = useCallback(
    (puzzleId: string, optionsOverride?: GroupingOptions) => {
      commitProjects((prev) =>
        prev.map((project) => {
          if (project.id !== puzzleId) return project;
          const nextOptions = optionsOverride ?? project.groupingOptions;
          const grouped = groupPuzzlePieces(
            puzzleId,
            project.pieces,
            project.groups,
            nextOptions
          );
          return {
            ...project,
            groupingOptions: nextOptions,
            groups: grouped.groups,
            pieces: grouped.pieces,
            updatedAt: Date.now(),
          };
        })
      );
    },
    [commitProjects]
  );

  const createCustomGroup = useCallback(
    (puzzleId: string, name: string, swatchHex: string): PieceGroup => {
      const group: PieceGroup = {
        id: makeId('grp'),
        puzzleId,
        name: name.trim() || 'Custom Group',
        swatchHex,
        isAutoGenerated: false,
        isPinned: true,
        createdAt: Date.now(),
      };
      commitProjects((prev) =>
        prev.map((project) =>
          project.id === puzzleId
            ? {
                ...project,
                groups: [group, ...project.groups],
                updatedAt: Date.now(),
              }
            : project
        )
      );
      return group;
    },
    [commitProjects]
  );

  const renameGroup = useCallback(
    (puzzleId: string, groupId: string, newName: string) => {
      const trimmed = newName.trim();
      if (!trimmed) return;
      commitProjects((prev) =>
        prev.map((project) =>
          project.id === puzzleId
            ? {
                ...project,
                updatedAt: Date.now(),
                groups: project.groups.map((g) =>
                  g.id === groupId ? { ...g, name: trimmed, isAutoGenerated: false } : g
                ),
              }
            : project
        )
      );
    },
    [commitProjects]
  );

  const togglePinGroup = useCallback(
    (puzzleId: string, groupId: string) => {
      commitProjects((prev) =>
        prev.map((project) =>
          project.id === puzzleId
            ? {
                ...project,
                updatedAt: Date.now(),
                groups: project.groups.map((g) =>
                  g.id === groupId ? { ...g, isPinned: !g.isPinned } : g
                ),
              }
            : project
        )
      );
    },
    [commitProjects]
  );

  const deleteGroup = useCallback(
    (puzzleId: string, groupId: string) => {
      commitProjects((prev) =>
        prev.map((project) =>
          project.id === puzzleId
            ? {
                ...project,
                updatedAt: Date.now(),
                groups: project.groups.filter((g) => g.id !== groupId),
                pieces: project.pieces.map((p) =>
                  p.groupId === groupId ? { ...p, groupId: null } : p
                ),
              }
            : project
        )
      );
    },
    [commitProjects]
  );

  return (
    <PuzzleContext.Provider
      value={{
        projects,
        isLoading,
        createProject,
        deleteProject,
        addDemoProject,
        addPieceFromPhoto,
        addPiecesFromTableScan,
        updatePiece,
        deletePiece,
        runAutoGroup,
        createCustomGroup,
        renameGroup,
        togglePinGroup,
        deleteGroup,
      }}
    >
      {children}
    </PuzzleContext.Provider>
  );
};

export function usePuzzles(): PuzzleContextValue {
  const ctx = useContext(PuzzleContext);
  if (!ctx) {
    throw new Error('usePuzzles must be used within a PuzzleProvider');
  }
  return ctx;
}
