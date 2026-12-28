import React from 'react';
import { Image, StyleSheet, Text, TouchableOpacity, View } from 'react-native';
import { PuzzlePiece } from '../types/puzzle';
import { theme } from '../theme';

interface PieceCardProps {
  piece: PuzzlePiece;
  size?: number;
  onPress: (piece: PuzzlePiece) => void;
}

export const PieceCard: React.FC<PieceCardProps> = ({
  piece,
  size = 96,
  onPress,
}) => {
  return (
    <TouchableOpacity
      style={[styles.card, { width: size, height: size }]}
      onPress={() => onPress(piece)}
      activeOpacity={0.8}
    >
      <Image source={{ uri: piece.photoUri }} style={styles.image} />

      <View style={styles.swatchBadge}>
        <View
          style={[
            styles.swatchDot,
            { backgroundColor: piece.colorProfile.dominantHex },
          ]}
        />
      </View>

      {piece.shapeTag !== 'interior' && (
        <View
          style={[
            styles.tagBadge,
            piece.shapeTag === 'corner' ? styles.cornerBadge : styles.edgeBadge,
          ]}
        >
          <Text style={styles.tagText}>
            {piece.shapeTag === 'corner' ? 'CORNER' : 'EDGE'}
          </Text>
        </View>
      )}
    </TouchableOpacity>
  );
};

const styles = StyleSheet.create({
  card: {
    borderRadius: 12,
    overflow: 'hidden',
    backgroundColor: theme.colors.surfaceMuted,
    borderWidth: 1,
    borderColor: theme.colors.border,
    position: 'relative',
  },
  image: {
    width: '100%',
    height: '100%',
    resizeMode: 'cover',
  },
  swatchBadge: {
    position: 'absolute',
    top: 6,
    right: 6,
    backgroundColor: 'rgba(255,255,255,0.92)',
    padding: 3,
    borderRadius: 99,
  },
  swatchDot: {
    width: 12,
    height: 12,
    borderRadius: 6,
    borderWidth: 1,
    borderColor: 'rgba(0,0,0,0.12)',
  },
  tagBadge: {
    position: 'absolute',
    bottom: 6,
    left: 6,
    paddingHorizontal: 6,
    paddingVertical: 2,
    borderRadius: 6,
  },
  cornerBadge: {
    backgroundColor: 'rgba(217, 119, 6, 0.92)',
  },
  edgeBadge: {
    backgroundColor: 'rgba(14, 165, 233, 0.92)',
  },
  tagText: {
    color: '#FFFFFF',
    fontSize: 9,
    fontWeight: '800',
    letterSpacing: 0.4,
  },
});
