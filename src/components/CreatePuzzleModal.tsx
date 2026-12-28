import React, { useState } from 'react';
import {
  Image,
  Modal,
  StyleSheet,
  Text,
  TextInput,
  TouchableOpacity,
  View,
} from 'react-native';
import * as ImagePicker from 'expo-image-picker';
import { Ionicons } from '@expo/vector-icons';
import { theme } from '../theme';

interface CreatePuzzleModalProps {
  visible: boolean;
  onClose: () => void;
  onCreate: (name: string, targetCount?: number, coverUri?: string) => Promise<void>;
}

const PIECE_PRESETS = [300, 500, 1000, 2000];

export const CreatePuzzleModal: React.FC<CreatePuzzleModalProps> = ({
  visible,
  onClose,
  onCreate,
}) => {
  const [name, setName] = useState('');
  const [pieceCount, setPieceCount] = useState('1000');
  const [coverUri, setCoverUri] = useState<string | undefined>(undefined);
  const [submitting, setSubmitting] = useState(false);

  const reset = () => {
    setName('');
    setPieceCount('1000');
    setCoverUri(undefined);
    setSubmitting(false);
  };

  const handleClose = () => {
    reset();
    onClose();
  };

  const handlePickCover = async () => {
    const res = await ImagePicker.launchImageLibraryAsync({
      mediaTypes: ['images'],
      quality: 0.7,
    });
    if (!res.canceled && res.assets[0]) {
      setCoverUri(res.assets[0].uri);
    }
  };

  const handleSubmit = async () => {
    if (submitting) return;
    setSubmitting(true);
    const parsedCount = parseInt(pieceCount, 10);
    await onCreate(
      name.trim() || 'My Puzzle',
      Number.isFinite(parsedCount) && parsedCount > 0 ? parsedCount : undefined,
      coverUri
    );
    reset();
    onClose();
  };

  return (
    <Modal visible={visible} animationType="fade" transparent onRequestClose={handleClose}>
      <View style={styles.backdrop}>
        <View style={styles.card}>
          <View style={styles.header}>
            <Text style={styles.title}>New Puzzle</Text>
            <TouchableOpacity onPress={handleClose}>
              <Ionicons name="close" size={22} color={theme.colors.text} />
            </TouchableOpacity>
          </View>

          <Text style={styles.label}>Puzzle Name</Text>
          <TextInput
            style={styles.input}
            placeholder="e.g. Mountain Lake 1000pc"
            placeholderTextColor={theme.colors.textMuted}
            value={name}
            onChangeText={setName}
            autoFocus
          />

          <Text style={styles.label}>Total Pieces (optional)</Text>
          <View style={styles.presetRow}>
            {PIECE_PRESETS.map((num) => (
              <TouchableOpacity
                key={num}
                style={[
                  styles.presetChip,
                  pieceCount === String(num) && styles.presetChipActive,
                ]}
                onPress={() => setPieceCount(String(num))}
              >
                <Text
                  style={[
                    styles.presetText,
                    pieceCount === String(num) && styles.presetTextActive,
                  ]}
                >
                  {num}
                </Text>
              </TouchableOpacity>
            ))}
          </View>

          <Text style={styles.label}>Box Reference Photo (optional)</Text>
          <TouchableOpacity style={styles.coverPicker} onPress={handlePickCover}>
            {coverUri ? (
              <Image source={{ uri: coverUri }} style={styles.coverPreview} />
            ) : (
              <View style={styles.coverPlaceholder}>
                <Ionicons name="image-outline" size={24} color={theme.colors.textSecondary} />
                <Text style={styles.coverPlaceholderText}>Choose box art from gallery</Text>
              </View>
            )}
          </TouchableOpacity>

          <TouchableOpacity
            style={styles.createBtn}
            onPress={handleSubmit}
            disabled={submitting}
          >
            <Text style={styles.createBtnText}>
              {submitting ? 'Creating...' : 'Create Puzzle'}
            </Text>
          </TouchableOpacity>
        </View>
      </View>
    </Modal>
  );
};

const styles = StyleSheet.create({
  backdrop: {
    flex: 1,
    backgroundColor: 'rgba(15, 23, 42, 0.55)',
    justifyContent: 'center',
    padding: 20,
  },
  card: {
    backgroundColor: theme.colors.surface,
    borderRadius: 20,
    padding: 20,
  },
  header: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    marginBottom: 14,
  },
  title: {
    fontSize: 19,
    fontWeight: '700',
    color: theme.colors.text,
  },
  label: {
    fontSize: 13,
    fontWeight: '600',
    color: theme.colors.textSecondary,
    marginTop: 12,
    marginBottom: 6,
  },
  input: {
    backgroundColor: theme.colors.surfaceMuted,
    borderRadius: 12,
    paddingHorizontal: 14,
    paddingVertical: 12,
    fontSize: 15,
    color: theme.colors.text,
  },
  presetRow: {
    flexDirection: 'row',
    gap: 8,
  },
  presetChip: {
    flex: 1,
    paddingVertical: 9,
    borderRadius: 10,
    backgroundColor: theme.colors.surfaceMuted,
    alignItems: 'center',
  },
  presetChipActive: {
    backgroundColor: theme.colors.primary,
  },
  presetText: {
    fontSize: 13,
    fontWeight: '600',
    color: theme.colors.textSecondary,
  },
  presetTextActive: {
    color: '#FFFFFF',
  },
  coverPicker: {
    height: 92,
    borderRadius: 12,
    backgroundColor: theme.colors.surfaceMuted,
    borderWidth: 1,
    borderColor: theme.colors.border,
    borderStyle: 'dashed',
    overflow: 'hidden',
    alignItems: 'center',
    justifyContent: 'center',
  },
  coverPreview: {
    width: '100%',
    height: '100%',
    resizeMode: 'cover',
  },
  coverPlaceholder: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
  },
  coverPlaceholderText: {
    fontSize: 13,
    color: theme.colors.textSecondary,
    fontWeight: '500',
  },
  createBtn: {
    marginTop: 20,
    backgroundColor: theme.colors.primary,
    paddingVertical: 14,
    borderRadius: 14,
    alignItems: 'center',
  },
  createBtnText: {
    color: '#FFFFFF',
    fontSize: 15,
    fontWeight: '700',
  },
});
