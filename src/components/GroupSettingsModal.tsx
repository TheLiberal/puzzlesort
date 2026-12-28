import React, { useEffect, useState } from 'react';
import {
  Modal,
  ScrollView,
  StyleSheet,
  Switch,
  Text,
  TextInput,
  TouchableOpacity,
  View,
} from 'react-native';
import { Ionicons } from '@expo/vector-icons';
import { GroupingOptions, GroupingStrategy } from '../types/puzzle';
import { GROUP_SWATCH_PRESETS, theme } from '../theme';

interface GroupSettingsModalProps {
  visible: boolean;
  options: GroupingOptions;
  onClose: () => void;
  onApplyGrouping: (options: GroupingOptions) => void;
  onCreateCustomGroup: (name: string, swatchHex: string) => void;
}

const STRATEGIES: Array<{
  value: GroupingStrategy;
  title: string;
  subtitle: string;
}> = [
  {
    value: 'smart-clusters',
    title: 'Smart Color Clusters',
    subtitle: 'Perceptual CIELAB k-means clustering adapts to your puzzle palette',
  },
  {
    value: 'color-family',
    title: 'Color Families',
    subtitle: 'Sorts into named buckets (Sky Blue, Forest Green, Gold, etc.)',
  },
  {
    value: 'shape',
    title: 'Piece Shape Only',
    subtitle: 'Groups strictly into Corners, Edges, and Interior pieces',
  },
];

const CLUSTER_COUNTS = [0, 3, 4, 5, 6, 8];

export const GroupSettingsModal: React.FC<GroupSettingsModalProps> = ({
  visible,
  options,
  onClose,
  onApplyGrouping,
  onCreateCustomGroup,
}) => {
  const [strategy, setStrategy] = useState<GroupingStrategy>(options.strategy);
  const [clusterCount, setClusterCount] = useState<number>(options.clusterCount);
  const [separateEdges, setSeparateEdges] = useState<boolean>(options.separateEdges);
  const [customName, setCustomName] = useState('');
  const [customSwatch, setCustomSwatch] = useState(GROUP_SWATCH_PRESETS[0]);

  useEffect(() => {
    setStrategy(options.strategy);
    setClusterCount(options.clusterCount);
    setSeparateEdges(options.separateEdges);
  }, [options, visible]);

  const handleApply = () => {
    onApplyGrouping({ strategy, clusterCount, separateEdges });
    onClose();
  };

  const handleAddCustom = () => {
    if (!customName.trim()) return;
    onCreateCustomGroup(customName.trim(), customSwatch);
    setCustomName('');
    onClose();
  };

  return (
    <Modal visible={visible} animationType="slide" transparent onRequestClose={onClose}>
      <View style={styles.backdrop}>
        <View style={styles.sheet}>
          <View style={styles.header}>
            <Text style={styles.title}>Grouping Options</Text>
            <TouchableOpacity onPress={onClose}>
              <Ionicons name="close" size={22} color={theme.colors.text} />
            </TouchableOpacity>
          </View>

          <ScrollView contentContainerStyle={styles.content}>
            <Text style={styles.sectionLabel}>Auto-Grouping Mode</Text>
            {STRATEGIES.map((item) => {
              const active = strategy === item.value;
              return (
                <TouchableOpacity
                  key={item.value}
                  style={[styles.strategyCard, active && styles.strategyCardActive]}
                  onPress={() => setStrategy(item.value)}
                >
                  <View style={styles.strategyText}>
                    <Text style={styles.strategyTitle}>{item.title}</Text>
                    <Text style={styles.strategySubtitle}>{item.subtitle}</Text>
                  </View>
                  <Ionicons
                    name={active ? 'radio-button-on' : 'radio-button-off'}
                    size={22}
                    color={active ? theme.colors.primary : theme.colors.textMuted}
                  />
                </TouchableOpacity>
              );
            })}

            {strategy === 'smart-clusters' && (
              <>
                <Text style={styles.sectionLabel}>Number of Color Groups</Text>
                <View style={styles.countRow}>
                  {CLUSTER_COUNTS.map((n) => {
                    const active = clusterCount === n;
                    return (
                      <TouchableOpacity
                        key={n}
                        style={[styles.countChip, active && styles.countChipActive]}
                        onPress={() => setClusterCount(n)}
                      >
                        <Text
                          style={[
                            styles.countChipText,
                            active && styles.countChipTextActive,
                          ]}
                        >
                          {n === 0 ? 'Auto' : String(n)}
                        </Text>
                      </TouchableOpacity>
                    );
                  })}
                </View>
              </>
            )}

            {strategy !== 'shape' && (
              <View style={styles.switchRow}>
                <View style={{ flex: 1 }}>
                  <Text style={styles.switchTitle}>Separate Edges & Corners</Text>
                  <Text style={styles.switchSub}>
                    Keep border pieces in their own groups before color-sorting
                  </Text>
                </View>
                <Switch
                  value={separateEdges}
                  onValueChange={setSeparateEdges}
                  trackColor={{ true: theme.colors.primary }}
                />
              </View>
            )}

            <TouchableOpacity style={styles.applyBtn} onPress={handleApply}>
              <Ionicons name="sparkles" size={18} color="#FFFFFF" />
              <Text style={styles.applyBtnText}>Run Auto-Group Now</Text>
            </TouchableOpacity>

            <View style={styles.divider} />

            <Text style={styles.sectionLabel}>Create Custom Manual Group</Text>
            <TextInput
              style={styles.input}
              placeholder="e.g. Red Roof, Windows, Lighthouse..."
              placeholderTextColor={theme.colors.textMuted}
              value={customName}
              onChangeText={setCustomName}
            />
            <View style={styles.swatchRow}>
              {GROUP_SWATCH_PRESETS.map((hex) => (
                <TouchableOpacity
                  key={hex}
                  onPress={() => setCustomSwatch(hex)}
                  style={[
                    styles.swatchCircle,
                    { backgroundColor: hex },
                    customSwatch === hex && styles.swatchCircleActive,
                  ]}
                />
              ))}
            </View>
            <TouchableOpacity
              style={[
                styles.customBtn,
                !customName.trim() && styles.customBtnDisabled,
              ]}
              onPress={handleAddCustom}
              disabled={!customName.trim()}
            >
              <Text style={styles.customBtnText}>Add Pinned Group</Text>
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
    paddingVertical: 16,
    borderBottomWidth: 1,
    borderBottomColor: theme.colors.border,
  },
  title: {
    fontSize: 18,
    fontWeight: '700',
    color: theme.colors.text,
  },
  content: {
    padding: 20,
    gap: 10,
  },
  sectionLabel: {
    fontSize: 13,
    fontWeight: '700',
    color: theme.colors.textSecondary,
    marginTop: 4,
  },
  strategyCard: {
    flexDirection: 'row',
    alignItems: 'center',
    padding: 14,
    borderRadius: 14,
    backgroundColor: theme.colors.surfaceMuted,
    borderWidth: 1.5,
    borderColor: 'transparent',
    gap: 12,
  },
  strategyCardActive: {
    backgroundColor: theme.colors.primarySoft,
    borderColor: theme.colors.primary,
  },
  strategyText: {
    flex: 1,
  },
  strategyTitle: {
    fontSize: 15,
    fontWeight: '700',
    color: theme.colors.text,
  },
  strategySubtitle: {
    fontSize: 12,
    color: theme.colors.textSecondary,
    marginTop: 2,
  },
  countRow: {
    flexDirection: 'row',
    gap: 8,
  },
  countChip: {
    flex: 1,
    paddingVertical: 10,
    borderRadius: 10,
    backgroundColor: theme.colors.surfaceMuted,
    alignItems: 'center',
  },
  countChipActive: {
    backgroundColor: theme.colors.primary,
  },
  countChipText: {
    fontSize: 13,
    fontWeight: '700',
    color: theme.colors.textSecondary,
  },
  countChipTextActive: {
    color: '#FFFFFF',
  },
  switchRow: {
    flexDirection: 'row',
    alignItems: 'center',
    backgroundColor: theme.colors.surfaceMuted,
    padding: 14,
    borderRadius: 14,
    marginTop: 4,
    gap: 12,
  },
  switchTitle: {
    fontSize: 14,
    fontWeight: '700',
    color: theme.colors.text,
  },
  switchSub: {
    fontSize: 12,
    color: theme.colors.textSecondary,
    marginTop: 2,
  },
  applyBtn: {
    marginTop: 8,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 8,
    backgroundColor: theme.colors.primary,
    paddingVertical: 14,
    borderRadius: 14,
  },
  applyBtnText: {
    color: '#FFFFFF',
    fontSize: 15,
    fontWeight: '700',
  },
  divider: {
    height: 1,
    backgroundColor: theme.colors.border,
    marginVertical: 12,
  },
  input: {
    backgroundColor: theme.colors.surfaceMuted,
    borderRadius: 12,
    paddingHorizontal: 14,
    paddingVertical: 12,
    fontSize: 14,
    color: theme.colors.text,
  },
  swatchRow: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    gap: 10,
    marginTop: 4,
  },
  swatchCircle: {
    width: 28,
    height: 28,
    borderRadius: 14,
  },
  swatchCircleActive: {
    borderWidth: 3,
    borderColor: '#0F172A',
  },
  customBtn: {
    marginTop: 8,
    backgroundColor: '#0F172A',
    paddingVertical: 13,
    borderRadius: 14,
    alignItems: 'center',
  },
  customBtnDisabled: {
    opacity: 0.4,
  },
  customBtnText: {
    color: '#FFFFFF',
    fontWeight: '700',
    fontSize: 14,
  },
});
