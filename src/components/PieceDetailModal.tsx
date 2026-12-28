import React, { useEffect, useMemo, useState } from 'react';
import {
  Alert,
  Image,
  LayoutChangeEvent,
  Modal,
  ScrollView,
  StyleSheet,
  Text,
  TextInput,
  TouchableOpacity,
  View,
} from 'react-native';
import { Ionicons } from '@expo/vector-icons';
import { PieceGroup, PieceShapeTag, PuzzlePiece } from '../types/puzzle';
import { theme } from '../theme';

interface PieceDetailModalProps {
  piece: PuzzlePiece | null;
  groups: PieceGroup[];
  onClose: () => void;
  onUpdate: (
    pieceId: string,
    updates: Partial<Pick<PuzzlePiece, 'shapeTag' | 'groupId' | 'note'>>
  ) => void;
  onDelete: (pieceId: string) => void;
}

const SHAPE_TAGS: Array<{ value: PieceShapeTag; label: string }> = [
  { value: 'interior', label: 'Interior' },
  { value: 'edge', label: 'Edge' },
  { value: 'corner', label: 'Corner' },
];

export const PieceDetailModal: React.FC<PieceDetailModalProps> = ({
  piece,
  groups,
  onClose,
  onUpdate,
  onDelete,
}) => {
  const [note, setNote] = useState('');
  const [mapContainerWidth, setMapContainerWidth] = useState(0);

  useEffect(() => {
    setNote(piece?.note ?? '');
  }, [piece]);

  const tableMapSize = useMemo(() => {
    if (!piece?.tableLocation || mapContainerWidth <= 0) {
      return { width: 0, height: 0 };
    }
    const aspect =
      piece.tableLocation.tableWidth / Math.max(1, piece.tableLocation.tableHeight);
    const maxHeight = 220;
    const rawHeight = mapContainerWidth / aspect;
    if (rawHeight > maxHeight) {
      return { width: maxHeight * aspect, height: maxHeight };
    }
    return { width: mapContainerWidth, height: rawHeight };
  }, [piece?.tableLocation, mapContainerWidth]);

  if (!piece) return null;

  const handleMapLayout = (e: LayoutChangeEvent) => {
    setMapContainerWidth(e.nativeEvent.layout.width);
  };

  const handleSaveNote = () => {
    onUpdate(piece.id, { note: note.trim() || undefined });
  };

  const handleDelete = () => {
    Alert.alert(
      'Delete Piece?',
      'This removes the photo from your puzzle.',
      [
        { text: 'Cancel', style: 'cancel' },
        {
          text: 'Delete',
          style: 'destructive',
          onPress: () => {
            onDelete(piece.id);
            onClose();
          },
        },
      ]
    );
  };

  return (
    <Modal visible={!!piece} animationType="slide" transparent onRequestClose={onClose}>
      <View style={styles.backdrop}>
        <View style={styles.sheet}>
          <View style={styles.header}>
            <Text style={styles.title}>Piece Details</Text>
            <TouchableOpacity onPress={onClose} style={styles.closeBtn}>
              <Ionicons name="close" size={22} color={theme.colors.text} />
            </TouchableOpacity>
          </View>

          <ScrollView contentContainerStyle={styles.content} showsVerticalScrollIndicator={false}>
            <View style={styles.previewRow}>
              <Image source={{ uri: piece.photoUri }} style={styles.previewImage} />
              <View style={styles.colorStats}>
                <Text style={styles.familyTitle}>{piece.colorProfile.colorFamily}</Text>
                <View style={styles.swatchRow}>
                  <View style={styles.swatchItem}>
                    <View
                      style={[
                        styles.swatchBox,
                        { backgroundColor: piece.colorProfile.dominantHex },
                      ]}
                    />
                    <Text style={styles.swatchLabel}>
                      Main {piece.colorProfile.dominantHex}
                    </Text>
                  </View>
                  <View style={styles.swatchItem}>
                    <View
                      style={[
                        styles.swatchBox,
                        { backgroundColor: piece.colorProfile.secondaryHex },
                      ]}
                    />
                    <Text style={styles.swatchLabel}>
                      Accent {piece.colorProfile.secondaryHex}
                    </Text>
                  </View>
                </View>

                <Text style={styles.statText}>
                  Brightness: {piece.colorProfile.averageBrightness}%  •  Pattern:{' '}
                  {piece.colorProfile.colorVariance > 40 ? 'Detailed' : 'Smooth'}
                </Text>
              </View>
            </View>

            {piece.tableLocation && (
              <View style={styles.tableLocationCard}>
                <View style={styles.tableLocationHeader}>
                  <Ionicons name="location" size={16} color={theme.colors.primary} />
                  <Text style={styles.tableLocationTitle}>
                    Location on Table
                    {piece.tableLocation.tableLabel
                      ? ` • ${piece.tableLocation.tableLabel}`
                      : ''}
                  </Text>
                </View>

                <View style={styles.tableMapOuter} onLayout={handleMapLayout}>
                  {tableMapSize.width > 0 && tableMapSize.height > 0 && (
                    <View
                      style={[
                        styles.tableMapStage,
                        { width: tableMapSize.width, height: tableMapSize.height },
                      ]}
                    >
                      <Image
                        source={{ uri: piece.tableLocation.tablePhotoUri }}
                        style={styles.tableMapImg}
                        resizeMode="stretch"
                      />
                      <View
                        style={[
                          styles.tableHighlightBox,
                          {
                            left:
                              piece.tableLocation.boundingBox.x * tableMapSize.width - 3,
                            top:
                              piece.tableLocation.boundingBox.y * tableMapSize.height - 3,
                            width: Math.max(
                              16,
                              piece.tableLocation.boundingBox.width * tableMapSize.width + 6
                            ),
                            height: Math.max(
                              16,
                              piece.tableLocation.boundingBox.height * tableMapSize.height + 6
                            ),
                          },
                        ]}
                      />
                    </View>
                  )}
                </View>
              </View>
            )}

            <Text style={styles.sectionLabel}>Piece Type</Text>
            <View style={styles.pillRow}>
              {SHAPE_TAGS.map((tag) => {
                const active = piece.shapeTag === tag.value;
                return (
                  <TouchableOpacity
                    key={tag.value}
                    style={[styles.pill, active && styles.pillActive]}
                    onPress={() => onUpdate(piece.id, { shapeTag: tag.value })}
                  >
                    <Text style={[styles.pillText, active && styles.pillTextActive]}>
                      {tag.label}
                    </Text>
                  </TouchableOpacity>
                );
              })}
            </View>

            <Text style={styles.sectionLabel}>Assigned Group</Text>
            <View style={styles.groupList}>
              <TouchableOpacity
                style={[
                  styles.groupOption,
                  piece.groupId === null && styles.groupOptionActive,
                ]}
                onPress={() => onUpdate(piece.id, { groupId: null })}
              >
                <View style={[styles.groupDot, { backgroundColor: '#CBD5E1' }]} />
                <Text style={styles.groupOptionText}>Unassigned</Text>
                {piece.groupId === null && (
                  <Ionicons name="checkmark" size={18} color={theme.colors.primary} />
                )}
              </TouchableOpacity>

              {groups.map((grp) => {
                const active = piece.groupId === grp.id;
                return (
                  <TouchableOpacity
                    key={grp.id}
                    style={[styles.groupOption, active && styles.groupOptionActive]}
                    onPress={() => onUpdate(piece.id, { groupId: grp.id })}
                  >
                    <View style={[styles.groupDot, { backgroundColor: grp.swatchHex }]} />
                    <Text style={styles.groupOptionText}>{grp.name}</Text>
                    {active && (
                      <Ionicons name="checkmark" size={18} color={theme.colors.primary} />
                    )}
                  </TouchableOpacity>
                );
              })}
            </View>

            <Text style={styles.sectionLabel}>Note</Text>
            <TextInput
              style={styles.noteInput}
              placeholder="e.g. Top-left cloud edge, matches red roof..."
              placeholderTextColor={theme.colors.textMuted}
              value={note}
              onChangeText={setNote}
              onBlur={handleSaveNote}
              onSubmitEditing={handleSaveNote}
              returnKeyType="done"
            />

            <TouchableOpacity style={styles.deleteBtn} onPress={handleDelete}>
              <Ionicons name="trash-outline" size={18} color={theme.colors.danger} />
              <Text style={styles.deleteBtnText}>Delete Piece</Text>
            </TouchableOpacity>
          </ScrollView>
        </View>
      </View>
    </Modal>
  );
};

const styles = StyleSheet.create({
  backdrop: {
    flex: 1,
    backgroundColor: 'rgba(15, 23, 42, 0.55)',
    justifyContent: 'flex-end',
  },
  sheet: {
    backgroundColor: theme.colors.surface,
    borderTopLeftRadius: 24,
    borderTopRightRadius: 24,
    maxHeight: '88%',
    paddingBottom: 24,
  },
  header: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    paddingHorizontal: 20,
    paddingTop: 18,
    paddingBottom: 12,
    borderBottomWidth: 1,
    borderBottomColor: theme.colors.border,
  },
  title: {
    fontSize: 18,
    fontWeight: '700',
    color: theme.colors.text,
  },
  closeBtn: {
    padding: 4,
  },
  content: {
    padding: 20,
    gap: 12,
  },
  previewRow: {
    flexDirection: 'row',
    gap: 14,
    alignItems: 'center',
  },
  previewImage: {
    width: 108,
    height: 108,
    borderRadius: 16,
    backgroundColor: theme.colors.surfaceMuted,
  },
  colorStats: {
    flex: 1,
    gap: 8,
  },
  familyTitle: {
    fontSize: 16,
    fontWeight: '700',
    color: theme.colors.text,
  },
  swatchRow: {
    gap: 6,
  },
  swatchItem: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
  },
  swatchBox: {
    width: 18,
    height: 18,
    borderRadius: 6,
    borderWidth: 1,
    borderColor: 'rgba(0,0,0,0.12)',
  },
  swatchLabel: {
    fontSize: 12,
    color: theme.colors.textSecondary,
    fontWeight: '500',
  },
  statText: {
    fontSize: 12,
    color: theme.colors.textMuted,
  },
  tableLocationCard: {
    backgroundColor: theme.colors.surfaceMuted,
    borderRadius: 14,
    padding: 12,
    gap: 8,
  },
  tableLocationHeader: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
  },
  tableLocationTitle: {
    fontSize: 13,
    fontWeight: '700',
    color: theme.colors.text,
  },
  tableMapOuter: {
    width: '100%',
    alignItems: 'center',
    justifyContent: 'center',
    backgroundColor: '#0F172A',
    borderRadius: 10,
    overflow: 'hidden',
  },
  tableMapStage: {
    position: 'relative',
  },
  tableMapImg: {
    width: '100%',
    height: '100%',
  },
  tableHighlightBox: {
    position: 'absolute',
    borderWidth: 2.5,
    borderColor: '#FACC15',
    backgroundColor: 'rgba(250, 204, 21, 0.22)',
    borderRadius: 6,
    shadowColor: '#000',
    shadowOpacity: 0.6,
    shadowRadius: 4,
  },
  sectionLabel: {
    fontSize: 13,
    fontWeight: '700',
    color: theme.colors.textSecondary,
    marginTop: 6,
  },
  pillRow: {
    flexDirection: 'row',
    gap: 10,
  },
  pill: {
    flex: 1,
    paddingVertical: 10,
    borderRadius: 12,
    backgroundColor: theme.colors.surfaceMuted,
    alignItems: 'center',
  },
  pillActive: {
    backgroundColor: theme.colors.primary,
  },
  pillText: {
    fontSize: 13,
    fontWeight: '600',
    color: theme.colors.textSecondary,
  },
  pillTextActive: {
    color: '#FFFFFF',
  },
  groupList: {
    gap: 8,
  },
  groupOption: {
    flexDirection: 'row',
    alignItems: 'center',
    paddingHorizontal: 14,
    paddingVertical: 12,
    borderRadius: 12,
    backgroundColor: theme.colors.surfaceMuted,
    gap: 10,
  },
  groupOptionActive: {
    backgroundColor: theme.colors.primarySoft,
    borderWidth: 1,
    borderColor: theme.colors.primary,
  },
  groupDot: {
    width: 16,
    height: 16,
    borderRadius: 8,
  },
  groupOptionText: {
    flex: 1,
    fontSize: 14,
    fontWeight: '600',
    color: theme.colors.text,
  },
  noteInput: {
    backgroundColor: theme.colors.surfaceMuted,
    borderRadius: 12,
    paddingHorizontal: 14,
    paddingVertical: 12,
    fontSize: 14,
    color: theme.colors.text,
  },
  deleteBtn: {
    marginTop: 10,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 8,
    paddingVertical: 13,
    borderRadius: 12,
    backgroundColor: theme.colors.dangerSoft,
  },
  deleteBtnText: {
    color: theme.colors.danger,
    fontWeight: '700',
    fontSize: 14,
  },
});
