import React, { useMemo, useState } from 'react';
import {
  Alert,
  Image,
  Modal,
  ScrollView,
  StyleSheet,
  Text,
  TextInput,
  TouchableOpacity,
  View,
} from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import { Ionicons } from '@expo/vector-icons';
import { usePuzzles } from '../context/PuzzleContext';
import { CameraCaptureModal } from '../components/CameraCaptureModal';
import { GroupSettingsModal } from '../components/GroupSettingsModal';
import { PieceCard } from '../components/PieceCard';
import { PieceDetailModal } from '../components/PieceDetailModal';
import { TableMapSpotlightModal } from '../components/TableMapSpotlightModal';
import { TableScanModal } from '../components/TableScanModal';
import { PieceGroup, PuzzlePiece } from '../types/puzzle';
import { theme } from '../theme';

type FilterTab = 'grouped' | 'all' | 'tables' | 'edges' | 'unassigned';

interface PuzzleDetailScreenProps {
  puzzleId: string;
  onBack: () => void;
}

export const PuzzleDetailScreen: React.FC<PuzzleDetailScreenProps> = ({
  puzzleId,
  onBack,
}) => {
  const {
    projects,
    addPieceFromPhoto,
    addPiecesFromTableScan,
    updatePiece,
    deletePiece,
    runAutoGroup,
    createCustomGroup,
    renameGroup,
    togglePinGroup,
    deleteGroup,
  } = usePuzzles();

  const project = projects.find((p) => p.id === puzzleId);

  const [activeTab, setActiveTab] = useState<FilterTab>('grouped');
  const [tableScanVisible, setTableScanVisible] = useState(false);
  const [cameraVisible, setCameraVisible] = useState(false);
  const [settingsVisible, setSettingsVisible] = useState(false);
  const [selectedPieceId, setSelectedPieceId] = useState<string | null>(null);
  const [spotlightGroupId, setSpotlightGroupId] = useState<string | null>(null);
  const [collapsedGroupIds, setCollapsedGroupIds] = useState<Record<string, boolean>>({});
  const [renamingGroup, setRenamingGroup] = useState<PieceGroup | null>(null);
  const [renameText, setRenameText] = useState('');

  const selectedPiece = useMemo(
    () => project?.pieces.find((p) => p.id === selectedPieceId) ?? null,
    [project, selectedPieceId]
  );

  const spotlightGroup = useMemo(
    () => project?.groups.find((g) => g.id === spotlightGroupId) ?? null,
    [project, spotlightGroupId]
  );

  if (!project) {
    return (
      <SafeAreaView style={styles.container}>
        <View style={styles.centered}>
          <Text style={styles.emptyTitle}>Puzzle not found</Text>
          <TouchableOpacity style={styles.backFallbackBtn} onPress={onBack}>
            <Text style={styles.backFallbackText}>Go Back</Text>
          </TouchableOpacity>
        </View>
      </SafeAreaView>
    );
  }

  const tablePhotos = project.tablePhotos ?? [];
  const unassignedPieces = project.pieces.filter((p) => !p.groupId);
  const edgeAndCornerPieces = project.pieces.filter(
    (p) => p.shapeTag === 'edge' || p.shapeTag === 'corner'
  );

  const toggleCollapse = (groupId: string) => {
    setCollapsedGroupIds((prev) => ({ ...prev, [groupId]: !prev[groupId] }));
  };

  const openRenameModal = (group: PieceGroup) => {
    setRenamingGroup(group);
    setRenameText(group.name);
  };

  const confirmRename = () => {
    if (renamingGroup && renameText.trim()) {
      renameGroup(project.id, renamingGroup.id, renameText.trim());
    }
    setRenamingGroup(null);
  };

  const confirmDeleteGroup = (group: PieceGroup) => {
    Alert.alert(
      `Delete group "${group.name}"?`,
      'Pieces in this group will become unassigned (photos are kept).',
      [
        { text: 'Cancel', style: 'cancel' },
        {
          text: 'Delete Group',
          style: 'destructive',
          onPress: () => deleteGroup(project.id, group.id),
        },
      ]
    );
  };

  const renderPieceGrid = (pieces: PuzzlePiece[]) => (
    <View style={styles.grid}>
      {pieces.map((piece) => (
        <PieceCard
          key={piece.id}
          piece={piece}
          size={92}
          onPress={(p) => setSelectedPieceId(p.id)}
        />
      ))}
    </View>
  );

  return (
    <SafeAreaView style={styles.container} edges={['top', 'bottom']}>
      {/* Top Bar */}
      <View style={styles.topBar}>
        <TouchableOpacity onPress={onBack} style={styles.navBtn}>
          <Ionicons name="arrow-back" size={22} color={theme.colors.text} />
        </TouchableOpacity>
        <View style={styles.titleWrap}>
          <Text style={styles.title} numberOfLines={1}>
            {project.name}
          </Text>
          <Text style={styles.subtitle}>
            {project.pieces.length} pieces • {project.groups.length} groups
            {tablePhotos.length > 0 ? ` • ${tablePhotos.length} tables` : ''}
          </Text>
        </View>
        <TouchableOpacity
          onPress={() => setSettingsVisible(true)}
          style={styles.navBtn}
        >
          <Ionicons name="options-outline" size={22} color={theme.colors.text} />
        </TouchableOpacity>
      </View>

      {/* Primary Action Strip */}
      <View style={styles.actionRow}>
        <TouchableOpacity
          style={styles.cameraCta}
          onPress={() => setTableScanVisible(true)}
        >
          <Ionicons name="scan-outline" size={18} color="#FFFFFF" />
          <Text style={styles.cameraCtaText}>Scan Table</Text>
        </TouchableOpacity>

        <TouchableOpacity
          style={styles.singlePieceBtn}
          onPress={() => setCameraVisible(true)}
        >
          <Ionicons name="camera-outline" size={17} color={theme.colors.text} />
          <Text style={styles.singlePieceText}>1 Piece</Text>
        </TouchableOpacity>

        <TouchableOpacity
          style={[
            styles.autoGroupBtn,
            project.pieces.length === 0 && styles.btnDisabled,
          ]}
          onPress={() => runAutoGroup(project.id)}
          disabled={project.pieces.length === 0}
        >
          <Ionicons name="sparkles" size={16} color={theme.colors.primary} />
          <Text style={styles.autoGroupText}>Group</Text>
        </TouchableOpacity>
      </View>

      {/* Filter Chips */}
      <ScrollView
        horizontal
        showsHorizontalScrollIndicator={false}
        contentContainerStyle={styles.tabRow}
        style={styles.tabScroll}
      >
        {(
          [
            { key: 'grouped', label: `Groups (${project.groups.length})` },
            { key: 'all', label: `All (${project.pieces.length})` },
            { key: 'tables', label: `Tables (${tablePhotos.length})` },
            { key: 'edges', label: `Edges (${edgeAndCornerPieces.length})` },
            { key: 'unassigned', label: `Unsorted (${unassignedPieces.length})` },
          ] as Array<{ key: FilterTab; label: string }>
        ).map((tab) => {
          const active = activeTab === tab.key;
          return (
            <TouchableOpacity
              key={tab.key}
              style={[styles.tabChip, active && styles.tabChipActive]}
              onPress={() => setActiveTab(tab.key)}
            >
              <Text style={[styles.tabText, active && styles.tabTextActive]}>
                {tab.label}
              </Text>
            </TouchableOpacity>
          );
        })}
      </ScrollView>

      {/* Main Content */}
      <ScrollView
        contentContainerStyle={styles.scrollContent}
        showsVerticalScrollIndicator={false}
      >
        {project.pieces.length === 0 ? (
          <View style={styles.emptyBox}>
            <Ionicons name="camera-outline" size={44} color={theme.colors.textMuted} />
            <Text style={styles.emptyTitle}>No pieces photographed yet</Text>
            <Text style={styles.emptyBody}>
              Tap &ldquo;Scan Table&rdquo; to photograph multiple pieces across your
              table at once, or &ldquo;1 Piece&rdquo; for individual close-up shots.
            </Text>
          </View>
        ) : activeTab === 'grouped' ? (
          <>
            {project.groups.length === 0 && (
              <View style={styles.hintBanner}>
                <Text style={styles.hintText}>
                  Tap &ldquo;Auto-Group&rdquo; to sort your {project.pieces.length}{' '}
                  pieces by color and shape.
                </Text>
              </View>
            )}

            {project.groups.map((group) => {
              const members = project.pieces.filter((p) => p.groupId === group.id);
              const hasTableLocations = members.some((p) => !!p.tableLocation);
              const collapsed = !!collapsedGroupIds[group.id];
              return (
                <View key={group.id} style={styles.groupCard}>
                  <TouchableOpacity
                    style={styles.groupHeader}
                    onPress={() => toggleCollapse(group.id)}
                    activeOpacity={0.75}
                  >
                    <View
                      style={[
                        styles.groupSwatch,
                        { backgroundColor: group.swatchHex },
                      ]}
                    />
                    <View style={styles.groupTitleWrap}>
                      <Text style={styles.groupName} numberOfLines={1}>
                        {group.name}
                      </Text>
                      <Text style={styles.groupCount}>
                        {members.length} {members.length === 1 ? 'piece' : 'pieces'}
                        {group.isPinned ? ' • Pinned' : ''}
                      </Text>
                    </View>

                    {hasTableLocations && (
                      <TouchableOpacity
                        style={styles.groupIconBtn}
                        onPress={() => setSpotlightGroupId(group.id)}
                      >
                        <Ionicons
                          name="map-outline"
                          size={18}
                          color={theme.colors.primary}
                        />
                      </TouchableOpacity>
                    )}

                    <TouchableOpacity
                      style={styles.groupIconBtn}
                      onPress={() => togglePinGroup(project.id, group.id)}
                    >
                      <Ionicons
                        name={group.isPinned ? 'pin' : 'pin-outline'}
                        size={17}
                        color={
                          group.isPinned
                            ? theme.colors.primary
                            : theme.colors.textMuted
                        }
                      />
                    </TouchableOpacity>
                    <TouchableOpacity
                      style={styles.groupIconBtn}
                      onPress={() => openRenameModal(group)}
                    >
                      <Ionicons
                        name="pencil-outline"
                        size={17}
                        color={theme.colors.textMuted}
                      />
                    </TouchableOpacity>
                    <TouchableOpacity
                      style={styles.groupIconBtn}
                      onPress={() => confirmDeleteGroup(group)}
                    >
                      <Ionicons
                        name="trash-outline"
                        size={17}
                        color={theme.colors.textMuted}
                      />
                    </TouchableOpacity>
                    <Ionicons
                      name={collapsed ? 'chevron-down' : 'chevron-up'}
                      size={18}
                      color={theme.colors.textSecondary}
                    />
                  </TouchableOpacity>

                  {!collapsed &&
                    (members.length > 0 ? (
                      renderPieceGrid(members)
                    ) : (
                      <Text style={styles.emptyGroupText}>
                        No pieces in this group yet. Tap any piece to move it here.
                      </Text>
                    ))}
                </View>
              );
            })}

            {unassignedPieces.length > 0 && (
              <View style={styles.groupCard}>
                <View style={styles.groupHeader}>
                  <View
                    style={[styles.groupSwatch, { backgroundColor: '#CBD5E1' }]}
                  />
                  <View style={styles.groupTitleWrap}>
                    <Text style={styles.groupName}>Unsorted Pieces</Text>
                    <Text style={styles.groupCount}>
                      {unassignedPieces.length} pieces
                    </Text>
                  </View>
                </View>
                {renderPieceGrid(unassignedPieces)}
              </View>
            )}
          </>
        ) : activeTab === 'all' ? (
          renderPieceGrid(project.pieces)
        ) : activeTab === 'tables' ? (
          tablePhotos.length > 0 ? (
            tablePhotos.map((tp) => {
              const tablePieces = project.pieces.filter(
                (p) => p.tableLocation?.tablePhotoId === tp.id
              );
              return (
                <View key={tp.id} style={styles.groupCard}>
                  <View style={styles.groupHeader}>
                    <Ionicons
                      name="grid-outline"
                      size={20}
                      color={theme.colors.primary}
                    />
                    <View style={styles.groupTitleWrap}>
                      <Text style={styles.groupName}>{tp.label}</Text>
                      <Text style={styles.groupCount}>
                        {tablePieces.length}{' '}
                        {tablePieces.length === 1 ? 'piece' : 'pieces'} extracted
                      </Text>
                    </View>
                  </View>
                  <Image
                    source={{ uri: tp.photoUri }}
                    style={styles.tablePhotoThumb}
                    resizeMode="cover"
                  />
                  {tablePieces.length > 0 && renderPieceGrid(tablePieces)}
                </View>
              );
            })
          ) : (
            <View style={styles.emptyBox}>
              <Ionicons name="scan-outline" size={40} color={theme.colors.textMuted} />
              <Text style={styles.emptyTitle}>No table photos yet</Text>
              <Text style={styles.emptyBody}>
                Use &ldquo;Scan Table&rdquo; to capture wide shots of your puzzle
                table and auto-detect all pieces at once.
              </Text>
            </View>
          )
        ) : activeTab === 'edges' ? (
          edgeAndCornerPieces.length > 0 ? (
            renderPieceGrid(edgeAndCornerPieces)
          ) : (
            <View style={styles.emptyBox}>
              <Text style={styles.emptyTitle}>No edges or corners tagged</Text>
              <Text style={styles.emptyBody}>
                Select &ldquo;Edge&rdquo; or &ldquo;Corner&rdquo; in the camera or
                tap any piece to tag it.
              </Text>
            </View>
          )
        ) : unassignedPieces.length > 0 ? (
          renderPieceGrid(unassignedPieces)
        ) : (
          <View style={styles.emptyBox}>
            <Text style={styles.emptyTitle}>All pieces are grouped!</Text>
          </View>
        )}
      </ScrollView>

      {/* Modals */}
      <TableScanModal
        visible={tableScanVisible}
        existingTableCount={tablePhotos.length}
        onClose={() => setTableScanVisible(false)}
        onSaveTableScan={(uri, w, h, pieces, opts) =>
          addPiecesFromTableScan(project.id, uri, w, h, pieces, opts)
        }
      />

      <CameraCaptureModal
        visible={cameraVisible}
        onClose={() => setCameraVisible(false)}
        onCapturePhoto={(uri, shapeTag) =>
          addPieceFromPhoto(project.id, uri, shapeTag)
        }
      />

      <PieceDetailModal
        piece={selectedPiece}
        groups={project.groups}
        onClose={() => setSelectedPieceId(null)}
        onUpdate={(pieceId, updates) => updatePiece(project.id, pieceId, updates)}
        onDelete={(pieceId) => deletePiece(project.id, pieceId)}
      />

      <TableMapSpotlightModal
        visible={!!spotlightGroup}
        group={spotlightGroup}
        pieces={
          spotlightGroup
            ? project.pieces.filter((p) => p.groupId === spotlightGroup.id)
            : []
        }
        onClose={() => setSpotlightGroupId(null)}
        onTogglePickedUp={(pieceId) => {
          const target = project.pieces.find((p) => p.id === pieceId);
          if (target) {
            updatePiece(project.id, pieceId, { pickedUp: !target.pickedUp });
          }
        }}
      />

      <GroupSettingsModal
        visible={settingsVisible}
        options={project.groupingOptions}
        onClose={() => setSettingsVisible(false)}
        onApplyGrouping={(opts) => runAutoGroup(project.id, opts)}
        onCreateCustomGroup={(name, swatch) =>
          createCustomGroup(project.id, name, swatch)
        }
      />

      {/* Rename Group Modal */}
      <Modal
        visible={!!renamingGroup}
        transparent
        animationType="fade"
        onRequestClose={() => setRenamingGroup(null)}
      >
        <View style={styles.renameBackdrop}>
          <View style={styles.renameCard}>
            <Text style={styles.renameTitle}>Rename Group</Text>
            <TextInput
              style={styles.renameInput}
              value={renameText}
              onChangeText={setRenameText}
              autoFocus
              onSubmitEditing={confirmRename}
            />
            <View style={styles.renameActions}>
              <TouchableOpacity
                style={styles.renameCancelBtn}
                onPress={() => setRenamingGroup(null)}
              >
                <Text style={styles.renameCancelText}>Cancel</Text>
              </TouchableOpacity>
              <TouchableOpacity
                style={styles.renameSaveBtn}
                onPress={confirmRename}
              >
                <Text style={styles.renameSaveText}>Save</Text>
              </TouchableOpacity>
            </View>
          </View>
        </View>
      </Modal>
    </SafeAreaView>
  );
};

const styles = StyleSheet.create({
  container: {
    flex: 1,
    backgroundColor: theme.colors.bg,
  },
  centered: {
    flex: 1,
    alignItems: 'center',
    justifyContent: 'center',
    gap: 12,
  },
  backFallbackBtn: {
    backgroundColor: theme.colors.primary,
    paddingHorizontal: 20,
    paddingVertical: 10,
    borderRadius: 99,
  },
  backFallbackText: {
    color: '#FFFFFF',
    fontWeight: '700',
  },
  topBar: {
    flexDirection: 'row',
    alignItems: 'center',
    paddingHorizontal: 14,
    paddingVertical: 10,
    gap: 10,
  },
  navBtn: {
    width: 40,
    height: 40,
    borderRadius: 20,
    backgroundColor: theme.colors.surface,
    borderWidth: 1,
    borderColor: theme.colors.border,
    alignItems: 'center',
    justifyContent: 'center',
  },
  titleWrap: {
    flex: 1,
  },
  title: {
    fontSize: 18,
    fontWeight: '800',
    color: theme.colors.text,
  },
  subtitle: {
    fontSize: 12,
    color: theme.colors.textSecondary,
    marginTop: 1,
  },
  actionRow: {
    flexDirection: 'row',
    paddingHorizontal: 16,
    gap: 10,
    marginBottom: 12,
  },
  cameraCta: {
    flex: 1.4,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 7,
    backgroundColor: theme.colors.primary,
    paddingVertical: 12,
    borderRadius: 14,
  },
  cameraCtaText: {
    color: '#FFFFFF',
    fontWeight: '700',
    fontSize: 14,
  },
  singlePieceBtn: {
    flex: 1,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 6,
    backgroundColor: theme.colors.surface,
    borderWidth: 1,
    borderColor: theme.colors.border,
    paddingVertical: 12,
    borderRadius: 14,
  },
  singlePieceText: {
    color: theme.colors.text,
    fontWeight: '700',
    fontSize: 13,
  },
  autoGroupBtn: {
    flex: 0.9,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 5,
    backgroundColor: theme.colors.primarySoft,
    borderWidth: 1,
    borderColor: '#BFDBFE',
    paddingVertical: 12,
    borderRadius: 14,
  },
  btnDisabled: {
    opacity: 0.45,
  },
  autoGroupText: {
    color: theme.colors.primary,
    fontWeight: '700',
    fontSize: 13,
  },
  tabScroll: {
    flexGrow: 0,
    marginBottom: 10,
  },
  tabRow: {
    flexDirection: 'row',
    paddingHorizontal: 16,
    gap: 8,
  },
  tablePhotoThumb: {
    width: '100%',
    height: 150,
    borderRadius: 12,
    backgroundColor: theme.colors.surfaceMuted,
  },
  tabChip: {
    paddingHorizontal: 12,
    paddingVertical: 7,
    borderRadius: theme.radius.pill,
    backgroundColor: theme.colors.surfaceMuted,
  },
  tabChipActive: {
    backgroundColor: '#0F172A',
  },
  tabText: {
    fontSize: 12,
    fontWeight: '700',
    color: theme.colors.textSecondary,
  },
  tabTextActive: {
    color: '#FFFFFF',
  },
  scrollContent: {
    paddingHorizontal: 16,
    paddingBottom: 32,
    gap: 12,
  },
  hintBanner: {
    backgroundColor: theme.colors.primarySoft,
    padding: 12,
    borderRadius: 12,
  },
  hintText: {
    color: theme.colors.primaryDark,
    fontSize: 13,
    fontWeight: '600',
  },
  groupCard: {
    backgroundColor: theme.colors.surface,
    borderRadius: 18,
    padding: 14,
    borderWidth: 1,
    borderColor: theme.colors.border,
    gap: 12,
  },
  groupHeader: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 10,
  },
  groupSwatch: {
    width: 24,
    height: 24,
    borderRadius: 12,
    borderWidth: 1,
    borderColor: 'rgba(0,0,0,0.1)',
  },
  groupTitleWrap: {
    flex: 1,
  },
  groupName: {
    fontSize: 15,
    fontWeight: '700',
    color: theme.colors.text,
  },
  groupCount: {
    fontSize: 12,
    color: theme.colors.textSecondary,
  },
  groupIconBtn: {
    padding: 6,
  },
  grid: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    gap: 10,
  },
  emptyGroupText: {
    fontSize: 13,
    color: theme.colors.textMuted,
    fontStyle: 'italic',
  },
  emptyBox: {
    alignItems: 'center',
    paddingVertical: 56,
    paddingHorizontal: 24,
    gap: 8,
  },
  emptyTitle: {
    fontSize: 17,
    fontWeight: '700',
    color: theme.colors.text,
  },
  emptyBody: {
    fontSize: 13,
    color: theme.colors.textSecondary,
    textAlign: 'center',
    lineHeight: 20,
  },
  renameBackdrop: {
    flex: 1,
    backgroundColor: 'rgba(15, 23, 42, 0.55)',
    justifyContent: 'center',
    padding: 24,
  },
  renameCard: {
    backgroundColor: theme.colors.surface,
    borderRadius: 18,
    padding: 20,
    gap: 14,
  },
  renameTitle: {
    fontSize: 17,
    fontWeight: '700',
    color: theme.colors.text,
  },
  renameInput: {
    backgroundColor: theme.colors.surfaceMuted,
    borderRadius: 12,
    paddingHorizontal: 14,
    paddingVertical: 12,
    fontSize: 15,
    color: theme.colors.text,
  },
  renameActions: {
    flexDirection: 'row',
    justifyContent: 'flex-end',
    gap: 10,
  },
  renameCancelBtn: {
    paddingHorizontal: 16,
    paddingVertical: 10,
  },
  renameCancelText: {
    color: theme.colors.textSecondary,
    fontWeight: '600',
  },
  renameSaveBtn: {
    backgroundColor: theme.colors.primary,
    paddingHorizontal: 20,
    paddingVertical: 10,
    borderRadius: 10,
  },
  renameSaveText: {
    color: '#FFFFFF',
    fontWeight: '700',
  },
});
