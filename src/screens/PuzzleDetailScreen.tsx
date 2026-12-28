import React, { useMemo, useState } from 'react';
import {
  Alert,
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
import { PieceGroup, PuzzlePiece } from '../types/puzzle';
import { theme } from '../theme';

type FilterTab = 'grouped' | 'all' | 'edges' | 'unassigned';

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
  const [cameraVisible, setCameraVisible] = useState(false);
  const [settingsVisible, setSettingsVisible] = useState(false);
  const [selectedPieceId, setSelectedPieceId] = useState<string | null>(null);
  const [collapsedGroupIds, setCollapsedGroupIds] = useState<Record<string, boolean>>({});
  const [renamingGroup, setRenamingGroup] = useState<PieceGroup | null>(null);
  const [renameText, setRenameText] = useState('');

  const selectedPiece = useMemo(
    () => project?.pieces.find((p) => p.id === selectedPieceId) ?? null,
    [project, selectedPieceId]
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
          onPress={() => setCameraVisible(true)}
        >
          <Ionicons name="camera" size={18} color="#FFFFFF" />
          <Text style={styles.cameraCtaText}>Take Photos</Text>
        </TouchableOpacity>

        <TouchableOpacity
          style={[
            styles.autoGroupBtn,
            project.pieces.length === 0 && styles.btnDisabled,
          ]}
          onPress={() => runAutoGroup(project.id)}
          disabled={project.pieces.length === 0}
        >
          <Ionicons name="sparkles" size={17} color={theme.colors.primary} />
          <Text style={styles.autoGroupText}>Auto-Group</Text>
        </TouchableOpacity>
      </View>

      {/* Filter Chips */}
      <View style={styles.tabRow}>
        {(
          [
            { key: 'grouped', label: `Groups (${project.groups.length})` },
            { key: 'all', label: `All (${project.pieces.length})` },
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
      </View>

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
              Tap &ldquo;Take Photos&rdquo; to snap your puzzle pieces or import
              photos from your Android gallery.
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
    flex: 1.3,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 8,
    backgroundColor: theme.colors.primary,
    paddingVertical: 12,
    borderRadius: 14,
  },
  cameraCtaText: {
    color: '#FFFFFF',
    fontWeight: '700',
    fontSize: 14,
  },
  autoGroupBtn: {
    flex: 1,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 6,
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
    fontSize: 14,
  },
  tabRow: {
    flexDirection: 'row',
    paddingHorizontal: 16,
    gap: 8,
    marginBottom: 10,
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
