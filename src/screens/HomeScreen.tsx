import React, { useState } from 'react';
import {
  ActivityIndicator,
  Alert,
  FlatList,
  Image,
  StyleSheet,
  Text,
  TouchableOpacity,
  View,
} from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import { Ionicons } from '@expo/vector-icons';
import { usePuzzles } from '../context/PuzzleContext';
import { CreatePuzzleModal } from '../components/CreatePuzzleModal';
import { PuzzleProject } from '../types/puzzle';
import { theme } from '../theme';

interface HomeScreenProps {
  onOpenPuzzle: (puzzleId: string) => void;
}

export const HomeScreen: React.FC<HomeScreenProps> = ({ onOpenPuzzle }) => {
  const { projects, isLoading, createProject, deleteProject, addDemoProject } =
    usePuzzles();
  const [createVisible, setCreateVisible] = useState(false);

  const handleCreate = async (
    name: string,
    targetPieceCount?: number,
    coverUri?: string
  ) => {
    const created = await createProject(name, targetPieceCount, coverUri);
    onOpenPuzzle(created.id);
  };

  const handleDelete = (project: PuzzleProject) => {
    Alert.alert(
      `Delete "${project.name}"?`,
      'This will delete all photographed pieces and groups in this puzzle.',
      [
        { text: 'Cancel', style: 'cancel' },
        {
          text: 'Delete',
          style: 'destructive',
          onPress: () => deleteProject(project.id),
        },
      ]
    );
  };

  const handleTryDemo = () => {
    const demo = addDemoProject();
    onOpenPuzzle(demo.id);
  };

  const renderProject = ({ item }: { item: PuzzleProject }) => {
    const swatchColors = item.groups.slice(0, 6).map((g) => g.swatchHex);

    return (
      <TouchableOpacity
        style={styles.card}
        onPress={() => onOpenPuzzle(item.id)}
        activeOpacity={0.82}
      >
        <View style={styles.cardThumb}>
          {item.coverPhotoUri ? (
            <Image source={{ uri: item.coverPhotoUri }} style={styles.thumbImg} />
          ) : item.pieces[0] ? (
            <Image source={{ uri: item.pieces[0].photoUri }} style={styles.thumbImg} />
          ) : (
            <Ionicons
              name="extension-puzzle"
              size={30}
              color={theme.colors.primary}
            />
          )}
        </View>

        <View style={styles.cardBody}>
          <Text style={styles.cardTitle} numberOfLines={1}>
            {item.name}
          </Text>
          <Text style={styles.cardMeta}>
            {item.pieces.length}
            {item.targetPieceCount ? ` / ${item.targetPieceCount}` : ''} pieces  •{' '}
            {item.groups.length} {item.groups.length === 1 ? 'group' : 'groups'}
          </Text>

          {swatchColors.length > 0 && (
            <View style={styles.swatchBar}>
              {swatchColors.map((hex, idx) => (
                <View
                  key={`${item.id}_sw_${idx}`}
                  style={[styles.swatchDot, { backgroundColor: hex }]}
                />
              ))}
            </View>
          )}
        </View>

        <TouchableOpacity
          style={styles.deleteIconBtn}
          onPress={() => handleDelete(item)}
          hitSlop={{ top: 10, bottom: 10, left: 10, right: 10 }}
        >
          <Ionicons name="trash-outline" size={19} color={theme.colors.textMuted} />
        </TouchableOpacity>
      </TouchableOpacity>
    );
  };

  return (
    <SafeAreaView style={styles.container} edges={['top', 'bottom']}>
      <View style={styles.header}>
        <View>
          <Text style={styles.appName}>PuzzleSort</Text>
          <Text style={styles.subtitle}>Photograph & group your puzzle pieces</Text>
        </View>
        <TouchableOpacity style={styles.demoChip} onPress={handleTryDemo}>
          <Ionicons name="sparkles-outline" size={16} color={theme.colors.primary} />
          <Text style={styles.demoChipText}>Demo</Text>
        </TouchableOpacity>
      </View>

      {isLoading ? (
        <View style={styles.centered}>
          <ActivityIndicator size="large" color={theme.colors.primary} />
        </View>
      ) : projects.length === 0 ? (
        <View style={styles.emptyState}>
          <View style={styles.emptyIconCircle}>
            <Ionicons name="camera" size={40} color={theme.colors.primary} />
          </View>
          <Text style={styles.emptyTitle}>No Puzzles Yet</Text>
          <Text style={styles.emptyBody}>
            Start a puzzle, snap photos of your pieces with your Android camera,
            and PuzzleSort will automatically group them by color and edge type.
          </Text>
          <TouchableOpacity
            style={styles.emptyPrimaryBtn}
            onPress={() => setCreateVisible(true)}
          >
            <Ionicons name="add" size={20} color="#FFFFFF" />
            <Text style={styles.emptyPrimaryBtnText}>Create Your First Puzzle</Text>
          </TouchableOpacity>

          <TouchableOpacity style={styles.emptySecondaryBtn} onPress={handleTryDemo}>
            <Text style={styles.emptySecondaryBtnText}>
              Or load a sample puzzle to try grouping
            </Text>
          </TouchableOpacity>
        </View>
      ) : (
        <FlatList
          data={projects}
          keyExtractor={(item) => item.id}
          renderItem={renderProject}
          contentContainerStyle={styles.listContent}
          showsVerticalScrollIndicator={false}
        />
      )}

      {projects.length > 0 && (
        <TouchableOpacity
          style={styles.fab}
          onPress={() => setCreateVisible(true)}
          activeOpacity={0.85}
        >
          <Ionicons name="add" size={26} color="#FFFFFF" />
          <Text style={styles.fabText}>New Puzzle</Text>
        </TouchableOpacity>
      )}

      <CreatePuzzleModal
        visible={createVisible}
        onClose={() => setCreateVisible(false)}
        onCreate={handleCreate}
      />
    </SafeAreaView>
  );
};

const styles = StyleSheet.create({
  container: {
    flex: 1,
    backgroundColor: theme.colors.bg,
  },
  header: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    paddingHorizontal: 20,
    paddingTop: 14,
    paddingBottom: 14,
  },
  appName: {
    fontSize: 26,
    fontWeight: '800',
    color: theme.colors.text,
    letterSpacing: -0.4,
  },
  subtitle: {
    fontSize: 13,
    color: theme.colors.textSecondary,
    marginTop: 2,
  },
  demoChip: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 5,
    backgroundColor: theme.colors.primarySoft,
    paddingHorizontal: 12,
    paddingVertical: 8,
    borderRadius: theme.radius.pill,
  },
  demoChipText: {
    color: theme.colors.primary,
    fontWeight: '700',
    fontSize: 13,
  },
  centered: {
    flex: 1,
    alignItems: 'center',
    justifyContent: 'center',
  },
  listContent: {
    paddingHorizontal: 16,
    paddingBottom: 96,
    gap: 12,
  },
  card: {
    flexDirection: 'row',
    alignItems: 'center',
    backgroundColor: theme.colors.surface,
    borderRadius: 18,
    padding: 12,
    borderWidth: 1,
    borderColor: theme.colors.border,
    gap: 12,
    elevation: 2,
    shadowColor: '#0F172A',
    shadowOpacity: 0.05,
    shadowRadius: 8,
    shadowOffset: { width: 0, height: 2 },
  },
  cardThumb: {
    width: 64,
    height: 64,
    borderRadius: 14,
    backgroundColor: theme.colors.primarySoft,
    alignItems: 'center',
    justifyContent: 'center',
    overflow: 'hidden',
  },
  thumbImg: {
    width: '100%',
    height: '100%',
    resizeMode: 'cover',
  },
  cardBody: {
    flex: 1,
    gap: 4,
  },
  cardTitle: {
    fontSize: 16,
    fontWeight: '700',
    color: theme.colors.text,
  },
  cardMeta: {
    fontSize: 13,
    color: theme.colors.textSecondary,
  },
  swatchBar: {
    flexDirection: 'row',
    gap: 5,
    marginTop: 4,
  },
  swatchDot: {
    width: 14,
    height: 14,
    borderRadius: 7,
    borderWidth: 1,
    borderColor: 'rgba(0,0,0,0.1)',
  },
  deleteIconBtn: {
    padding: 6,
  },
  emptyState: {
    flex: 1,
    alignItems: 'center',
    justifyContent: 'center',
    paddingHorizontal: 32,
  },
  emptyIconCircle: {
    width: 84,
    height: 84,
    borderRadius: 42,
    backgroundColor: theme.colors.primarySoft,
    alignItems: 'center',
    justifyContent: 'center',
    marginBottom: 18,
  },
  emptyTitle: {
    fontSize: 22,
    fontWeight: '800',
    color: theme.colors.text,
  },
  emptyBody: {
    fontSize: 14,
    color: theme.colors.textSecondary,
    textAlign: 'center',
    lineHeight: 21,
    marginTop: 8,
  },
  emptyPrimaryBtn: {
    marginTop: 24,
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
    backgroundColor: theme.colors.primary,
    paddingHorizontal: 22,
    paddingVertical: 14,
    borderRadius: theme.radius.pill,
  },
  emptyPrimaryBtnText: {
    color: '#FFFFFF',
    fontSize: 15,
    fontWeight: '700',
  },
  emptySecondaryBtn: {
    marginTop: 14,
    paddingVertical: 8,
  },
  emptySecondaryBtnText: {
    color: theme.colors.primary,
    fontSize: 14,
    fontWeight: '600',
  },
  fab: {
    position: 'absolute',
    right: 20,
    bottom: 24,
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
    backgroundColor: theme.colors.primary,
    paddingHorizontal: 20,
    paddingVertical: 14,
    borderRadius: theme.radius.pill,
    elevation: 5,
    shadowColor: theme.colors.primary,
    shadowOpacity: 0.35,
    shadowRadius: 10,
    shadowOffset: { width: 0, height: 4 },
  },
  fabText: {
    color: '#FFFFFF',
    fontWeight: '700',
    fontSize: 15,
  },
});
