import React, { useMemo, useState } from 'react';
import {
  Image,
  Modal,
  ScrollView,
  StyleSheet,
  Text,
  TouchableOpacity,
  View,
} from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import { Ionicons } from '@expo/vector-icons';
import { PieceGroup, PuzzlePiece } from '../types/puzzle';
import { theme } from '../theme';

interface TableMapSpotlightModalProps {
  visible: boolean;
  group: PieceGroup | null;
  pieces: PuzzlePiece[];
  onClose: () => void;
  onTogglePickedUp: (pieceId: string) => void;
}

/**
 * One-tray Table-Map Spotlight Pickup UX (R42 & R50):
 * Shows ONLY the selected group's pieces overlaid on their source table photo(s)
 * with high-contrast numbered rings and a non-sequential tap-to-check pickup list.
 */
export const TableMapSpotlightModal: React.FC<TableMapSpotlightModalProps> = ({
  visible,
  group,
  pieces,
  onClose,
  onTogglePickedUp,
}) => {
  const [activeTableIdx, setActiveTableIdx] = useState(0);

  const locatedPieces = useMemo(
    () => pieces.filter((p) => !!p.tableLocation),
    [pieces]
  );

  // Group located pieces by their source table photo
  const tableBuckets = useMemo(() => {
    const map = new Map<
      string,
      {
        tablePhotoId: string;
        tablePhotoUri: string;
        label: string;
        aspectRatio: number;
        items: Array<{ piece: PuzzlePiece; indexLabel: string }>;
      }
    >();

    locatedPieces.forEach((piece, idx) => {
      const loc = piece.tableLocation!;
      const existing = map.get(loc.tablePhotoId);
      const indexLabel = String(idx + 1);
      if (existing) {
        existing.items.push({ piece, indexLabel });
      } else {
        const aspect =
          loc.tableWidth > 0 && loc.tableHeight > 0
            ? loc.tableWidth / loc.tableHeight
            : 4 / 3;
        map.set(loc.tablePhotoId, {
          tablePhotoId: loc.tablePhotoId,
          tablePhotoUri: loc.tablePhotoUri,
          label: loc.tableLabel || 'Table Photo',
          aspectRatio: aspect,
          items: [{ piece, indexLabel }],
        });
      }
    });

    return Array.from(map.values());
  }, [locatedPieces]);

  if (!group) return null;

  const currentBucket = tableBuckets[Math.min(activeTableIdx, Math.max(0, tableBuckets.length - 1))];
  const pickedCount = locatedPieces.filter((p) => p.pickedUp).length;

  return (
    <Modal visible={visible} animationType="slide" onRequestClose={onClose}>
      <SafeAreaView style={styles.container} edges={['top', 'bottom']}>
        <View style={styles.topBar}>
          <TouchableOpacity onPress={onClose} style={styles.closeBtn}>
            <Ionicons name="close" size={24} color="#FFFFFF" />
          </TouchableOpacity>
          <View style={styles.headerCenter}>
            <View style={styles.titleRow}>
              <View style={[styles.swatchDot, { backgroundColor: group.swatchHex }]} />
              <Text style={styles.title} numberOfLines={1}>
                {group.name}
              </Text>
            </View>
            <Text style={styles.counterText}>
              {pickedCount} / {locatedPieces.length} picked up
            </Text>
          </View>
          <View style={{ width: 40 }} />
        </View>

        {tableBuckets.length > 1 && (
          <ScrollView
            horizontal
            showsHorizontalScrollIndicator={false}
            contentContainerStyle={styles.tableTabs}
            style={styles.tableTabsWrap}
          >
            {tableBuckets.map((bucket, idx) => {
              const active = idx === Math.min(activeTableIdx, tableBuckets.length - 1);
              return (
                <TouchableOpacity
                  key={bucket.tablePhotoId}
                  style={[styles.tableChip, active && styles.tableChipActive]}
                  onPress={() => setActiveTableIdx(idx)}
                >
                  <Text
                    style={[
                      styles.tableChipText,
                      active && styles.tableChipTextActive,
                    ]}
                  >
                    {bucket.label} ({bucket.items.length})
                  </Text>
                </TouchableOpacity>
              );
            })}
          </ScrollView>
        )}

        <ScrollView contentContainerStyle={styles.scrollContent}>
          {currentBucket ? (
            <>
              <View
                style={[
                  styles.mapFrame,
                  { aspectRatio: currentBucket.aspectRatio },
                ]}
              >
                <Image
                  source={{ uri: currentBucket.tablePhotoUri }}
                  style={styles.tableImage}
                  resizeMode="contain"
                />
                {/* Subtle dark scrim so spotlighted rings pop clearly */}
                <View style={styles.dimScrim} pointerEvents="none" />

                {currentBucket.items.map(({ piece, indexLabel }) => {
                  const box = piece.tableLocation!.boundingBox;
                  const picked = !!piece.pickedUp;
                  return (
                    <TouchableOpacity
                      key={piece.id}
                      onPress={() => onTogglePickedUp(piece.id)}
                      activeOpacity={0.8}
                      style={[
                        styles.spotlightBox,
                        {
                          left: `${box.x * 100}%`,
                          top: `${box.y * 100}%`,
                          width: `${Math.max(4, box.width * 100)}%`,
                          height: `${Math.max(4, box.height * 100)}%`,
                          borderColor: picked ? '#22C55E' : '#FFFFFF',
                          backgroundColor: picked
                            ? 'rgba(34, 197, 94, 0.28)'
                            : 'rgba(255, 255, 255, 0.14)',
                        },
                      ]}
                    >
                      <View
                        style={[
                          styles.badgePill,
                          {
                            backgroundColor: picked ? '#16A34A' : group.swatchHex,
                          },
                        ]}
                      >
                        <Text style={styles.badgeText}>
                          {picked ? '✓' : indexLabel}
                        </Text>
                      </View>
                    </TouchableOpacity>
                  );
                })}
              </View>

              <Text style={styles.hintText}>
                Tap any numbered ring on the table (or below) to check off pieces as you pick them up.
              </Text>

              <View style={styles.checklist}>
                {currentBucket.items.map(({ piece, indexLabel }) => {
                  const picked = !!piece.pickedUp;
                  return (
                    <TouchableOpacity
                      key={piece.id}
                      style={[styles.checkRow, picked && styles.checkRowDone]}
                      onPress={() => onTogglePickedUp(piece.id)}
                    >
                      <View
                        style={[
                          styles.rowNumber,
                          { backgroundColor: picked ? '#16A34A' : group.swatchHex },
                        ]}
                      >
                        <Text style={styles.rowNumberText}>
                          {picked ? '✓' : `#${indexLabel}`}
                        </Text>
                      </View>
                      <Image source={{ uri: piece.photoUri }} style={styles.rowThumb} />
                      <View style={{ flex: 1 }}>
                        <Text
                          style={[
                            styles.rowTitle,
                            picked && styles.rowTitleDone,
                          ]}
                        >
                          {piece.colorProfile.colorFamily}
                          {piece.colorProfile.isMultiColor ? ' • Multi-Color' : ''}
                        </Text>
                        <Text style={styles.rowSub}>
                          {picked ? 'Picked up' : 'On table — tap to check off'}
                        </Text>
                      </View>
                      <Ionicons
                        name={picked ? 'checkmark-circle' : 'ellipse-outline'}
                        size={24}
                        color={picked ? '#22C55E' : '#64748B'}
                      />
                    </TouchableOpacity>
                  );
                })}
              </View>
            </>
          ) : (
            <View style={styles.emptyWrap}>
              <Ionicons name="map-outline" size={44} color="#64748B" />
              <Text style={styles.emptyTitle}>No Table Locations Yet</Text>
              <Text style={styles.emptyBody}>
                Pieces added via &ldquo;Scan Table&rdquo; store their exact position so
                you can spotlight and scoop them up here.
              </Text>
            </View>
          )}
        </ScrollView>
      </SafeAreaView>
    </Modal>
  );
};

const styles = StyleSheet.create({
  container: {
    flex: 1,
    backgroundColor: '#0F172A',
  },
  topBar: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    paddingHorizontal: 16,
    paddingVertical: 10,
  },
  closeBtn: {
    width: 40,
    height: 40,
    borderRadius: 20,
    backgroundColor: 'rgba(255,255,255,0.12)',
    alignItems: 'center',
    justifyContent: 'center',
  },
  headerCenter: {
    flex: 1,
    alignItems: 'center',
    paddingHorizontal: 8,
  },
  titleRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
  },
  swatchDot: {
    width: 14,
    height: 14,
    borderRadius: 7,
    borderWidth: 1.5,
    borderColor: '#FFFFFF',
  },
  title: {
    color: '#FFFFFF',
    fontSize: 17,
    fontWeight: '700',
  },
  counterText: {
    color: '#93C5FD',
    fontSize: 12,
    fontWeight: '600',
    marginTop: 2,
  },
  tableTabsWrap: {
    maxHeight: 44,
    marginBottom: 8,
  },
  tableTabs: {
    paddingHorizontal: 16,
    gap: 8,
    alignItems: 'center',
  },
  tableChip: {
    paddingHorizontal: 14,
    paddingVertical: 7,
    borderRadius: 999,
    backgroundColor: 'rgba(255,255,255,0.1)',
  },
  tableChipActive: {
    backgroundColor: theme.colors.primary,
  },
  tableChipText: {
    color: '#CBD5E1',
    fontSize: 12,
    fontWeight: '700',
  },
  tableChipTextActive: {
    color: '#FFFFFF',
  },
  scrollContent: {
    padding: 16,
    gap: 14,
  },
  mapFrame: {
    width: '100%',
    borderRadius: 16,
    overflow: 'hidden',
    backgroundColor: '#000',
    position: 'relative',
  },
  tableImage: {
    width: '100%',
    height: '100%',
  },
  dimScrim: {
    ...StyleSheet.absoluteFill,
    backgroundColor: 'rgba(15, 23, 42, 0.34)',
  },
  spotlightBox: {
    position: 'absolute',
    borderWidth: 2.5,
    borderRadius: 8,
    alignItems: 'center',
    justifyContent: 'center',
  },
  badgePill: {
    minWidth: 22,
    height: 22,
    borderRadius: 11,
    paddingHorizontal: 5,
    alignItems: 'center',
    justifyContent: 'center',
    borderWidth: 1.5,
    borderColor: '#FFFFFF',
  },
  badgeText: {
    color: '#FFFFFF',
    fontSize: 11,
    fontWeight: '800',
  },
  hintText: {
    color: '#94A3B8',
    fontSize: 12,
    textAlign: 'center',
  },
  checklist: {
    gap: 8,
  },
  checkRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 12,
    backgroundColor: 'rgba(255,255,255,0.07)',
    borderRadius: 14,
    padding: 10,
  },
  checkRowDone: {
    opacity: 0.6,
  },
  rowNumber: {
    minWidth: 32,
    height: 32,
    borderRadius: 16,
    alignItems: 'center',
    justifyContent: 'center',
    paddingHorizontal: 6,
  },
  rowNumberText: {
    color: '#FFFFFF',
    fontWeight: '800',
    fontSize: 12,
  },
  rowThumb: {
    width: 44,
    height: 44,
    borderRadius: 8,
    backgroundColor: '#1E293B',
  },
  rowTitle: {
    color: '#F8FAFC',
    fontSize: 14,
    fontWeight: '700',
  },
  rowTitleDone: {
    textDecorationLine: 'line-through',
    color: '#94A3B8',
  },
  rowSub: {
    color: '#94A3B8',
    fontSize: 12,
    marginTop: 2,
  },
  emptyWrap: {
    alignItems: 'center',
    paddingVertical: 64,
    gap: 10,
  },
  emptyTitle: {
    color: '#FFFFFF',
    fontSize: 17,
    fontWeight: '700',
  },
  emptyBody: {
    color: '#94A3B8',
    fontSize: 13,
    textAlign: 'center',
    lineHeight: 20,
    paddingHorizontal: 20,
  },
});
