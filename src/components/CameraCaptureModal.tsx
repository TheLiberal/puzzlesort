import React, { useRef, useState } from 'react';
import {
  ActivityIndicator,
  Alert,
  Modal,
  StyleSheet,
  Text,
  TouchableOpacity,
  View,
} from 'react-native';
import { CameraView, useCameraPermissions } from 'expo-camera';
import * as ImagePicker from 'expo-image-picker';
import { Ionicons } from '@expo/vector-icons';
import { SafeAreaView } from 'react-native-safe-area-context';
import { PieceShapeTag, PuzzlePiece } from '../types/puzzle';
import { theme } from '../theme';

interface CameraCaptureModalProps {
  visible: boolean;
  onClose: () => void;
  onCapturePhoto: (uri: string, shapeTag: PieceShapeTag) => Promise<PuzzlePiece | null>;
}

const SHAPE_OPTIONS: Array<{ value: PieceShapeTag; label: string; icon: keyof typeof Ionicons.glyphMap }> = [
  { value: 'interior', label: 'Interior', icon: 'extension-puzzle-outline' },
  { value: 'edge', label: 'Edge', icon: 'remove-outline' },
  { value: 'corner', label: 'Corner', icon: 'return-up-forward-outline' },
];

export const CameraCaptureModal: React.FC<CameraCaptureModalProps> = ({
  visible,
  onClose,
  onCapturePhoto,
}) => {
  const cameraRef = useRef<CameraView>(null);
  const [permission, requestPermission] = useCameraPermissions();
  const [shapeTag, setShapeTag] = useState<PieceShapeTag>('interior');
  const [torchOn, setTorchOn] = useState(false);
  const [isCapturing, setIsCapturing] = useState(false);
  const [sessionCount, setSessionCount] = useState(0);
  const [lastCaptured, setLastCaptured] = useState<PuzzlePiece | null>(null);

  const handleClose = () => {
    setTorchOn(false);
    setSessionCount(0);
    setLastCaptured(null);
    onClose();
  };

  const handleSnap = async () => {
    if (!cameraRef.current || isCapturing) return;
    setIsCapturing(true);
    try {
      const photo = await cameraRef.current.takePictureAsync({
        quality: 0.75,
        skipProcessing: false,
      });
      if (photo?.uri) {
        const created = await onCapturePhoto(photo.uri, shapeTag);
        setSessionCount((c) => c + 1);
        if (created) setLastCaptured(created);
      }
    } catch (err) {
      Alert.alert('Capture Error', 'Could not take photo. Please try again.');
      console.warn(err);
    } finally {
      setIsCapturing(false);
    }
  };

  const handlePickFromGallery = async () => {
    if (isCapturing) return;
    setIsCapturing(true);
    try {
      const result = await ImagePicker.launchImageLibraryAsync({
        mediaTypes: ['images'],
        allowsMultipleSelection: true,
        quality: 0.8,
      });

      if (!result.canceled && result.assets.length > 0) {
        let last: PuzzlePiece | null = null;
        for (const asset of result.assets) {
          last = await onCapturePhoto(asset.uri, shapeTag);
        }
        setSessionCount((c) => c + result.assets.length);
        if (last) setLastCaptured(last);
      }
    } catch (err) {
      Alert.alert('Import Error', 'Could not import photos from gallery.');
      console.warn(err);
    } finally {
      setIsCapturing(false);
    }
  };

  return (
    <Modal visible={visible} animationType="slide" onRequestClose={handleClose}>
      <SafeAreaView style={styles.container}>
        <View style={styles.topBar}>
          <TouchableOpacity onPress={handleClose} style={styles.iconBtn}>
            <Ionicons name="close" size={26} color="#FFFFFF" />
          </TouchableOpacity>
          <View style={styles.topCenter}>
            <Text style={styles.topTitle}>Photograph Pieces</Text>
            {sessionCount > 0 && (
              <Text style={styles.sessionBadge}>{sessionCount} added this session</Text>
            )}
          </View>
          <TouchableOpacity
            onPress={() => setTorchOn((v) => !v)}
            style={[styles.iconBtn, torchOn && styles.iconBtnActive]}
          >
            <Ionicons
              name={torchOn ? 'flash' : 'flash-outline'}
              size={22}
              color="#FFFFFF"
            />
          </TouchableOpacity>
        </View>

        {!permission ? (
          <View style={styles.centered}>
            <ActivityIndicator color="#FFFFFF" size="large" />
          </View>
        ) : !permission.granted ? (
          <View style={styles.centered}>
            <Ionicons name="camera-outline" size={56} color="#94A3B8" />
            <Text style={styles.permissionTitle}>Camera Permission Needed</Text>
            <Text style={styles.permissionBody}>
              PuzzleSort uses your Android camera to photograph puzzle pieces and
              extract their dominant colors for automatic grouping.
            </Text>
            <TouchableOpacity style={styles.primaryBtn} onPress={requestPermission}>
              <Text style={styles.primaryBtnText}>Allow Camera</Text>
            </TouchableOpacity>
            <TouchableOpacity
              style={styles.secondaryBtn}
              onPress={handlePickFromGallery}
            >
              <Text style={styles.secondaryBtnText}>Import from Gallery Instead</Text>
            </TouchableOpacity>
          </View>
        ) : (
          <View style={styles.cameraWrap}>
            <CameraView
              ref={cameraRef}
              style={styles.camera}
              facing="back"
              enableTorch={torchOn}
            />
            <View style={styles.overlay} pointerEvents="none">
              <View style={styles.guideBox}>
                <View style={[styles.corner, styles.tl]} />
                <View style={[styles.corner, styles.tr]} />
                <View style={[styles.corner, styles.bl]} />
                <View style={[styles.corner, styles.br]} />
              </View>
              <Text style={styles.guideHint}>
                Center one puzzle piece inside the frame
              </Text>
            </View>

            {lastCaptured && (
              <View style={styles.lastToast}>
                <View
                  style={[
                    styles.toastSwatch,
                    { backgroundColor: lastCaptured.colorProfile.dominantHex },
                  ]}
                />
                <Text style={styles.toastText} numberOfLines={1}>
                  Detected: {lastCaptured.colorProfile.colorFamily} ({lastCaptured.shapeTag})
                </Text>
              </View>
            )}
          </View>
        )}

        <View style={styles.bottomPanel}>
          <View style={styles.shapeRow}>
            {SHAPE_OPTIONS.map((opt) => {
              const active = shapeTag === opt.value;
              return (
                <TouchableOpacity
                  key={opt.value}
                  onPress={() => setShapeTag(opt.value)}
                  style={[styles.shapeChip, active && styles.shapeChipActive]}
                >
                  <Ionicons
                    name={opt.icon}
                    size={16}
                    color={active ? '#FFFFFF' : '#CBD5E1'}
                  />
                  <Text
                    style={[
                      styles.shapeChipText,
                      active && styles.shapeChipTextActive,
                    ]}
                  >
                    {opt.label}
                  </Text>
                </TouchableOpacity>
              );
            })}
          </View>

          <View style={styles.controlsRow}>
            <TouchableOpacity
              style={styles.galleryBtn}
              onPress={handlePickFromGallery}
              disabled={isCapturing}
            >
              <Ionicons name="images-outline" size={24} color="#FFFFFF" />
              <Text style={styles.controlLabel}>Gallery</Text>
            </TouchableOpacity>

            <TouchableOpacity
              style={[styles.shutterOuter, isCapturing && styles.shutterDisabled]}
              onPress={handleSnap}
              disabled={!permission?.granted || isCapturing}
              activeOpacity={0.75}
            >
              <View style={styles.shutterInner}>
                {isCapturing && <ActivityIndicator color={theme.colors.primary} />}
              </View>
            </TouchableOpacity>

            <TouchableOpacity style={styles.galleryBtn} onPress={handleClose}>
              <Ionicons name="checkmark-done" size={24} color="#4ADE80" />
              <Text style={styles.controlLabel}>Done</Text>
            </TouchableOpacity>
          </View>
        </View>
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
  topCenter: {
    alignItems: 'center',
  },
  topTitle: {
    color: '#FFFFFF',
    fontSize: 16,
    fontWeight: '700',
  },
  sessionBadge: {
    color: '#93C5FD',
    fontSize: 12,
    marginTop: 2,
  },
  iconBtn: {
    width: 40,
    height: 40,
    borderRadius: 20,
    backgroundColor: 'rgba(255,255,255,0.12)',
    alignItems: 'center',
    justifyContent: 'center',
  },
  iconBtnActive: {
    backgroundColor: '#D97706',
  },
  centered: {
    flex: 1,
    alignItems: 'center',
    justifyContent: 'center',
    paddingHorizontal: 32,
  },
  permissionTitle: {
    color: '#FFFFFF',
    fontSize: 20,
    fontWeight: '700',
    marginTop: 16,
  },
  permissionBody: {
    color: '#CBD5E1',
    fontSize: 14,
    textAlign: 'center',
    marginTop: 8,
    lineHeight: 20,
  },
  primaryBtn: {
    marginTop: 24,
    backgroundColor: theme.colors.primary,
    paddingHorizontal: 28,
    paddingVertical: 14,
    borderRadius: theme.radius.pill,
  },
  primaryBtnText: {
    color: '#FFFFFF',
    fontWeight: '700',
    fontSize: 15,
  },
  secondaryBtn: {
    marginTop: 14,
    paddingHorizontal: 20,
    paddingVertical: 10,
  },
  secondaryBtnText: {
    color: '#93C5FD',
    fontWeight: '600',
    fontSize: 14,
  },
  cameraWrap: {
    flex: 1,
    position: 'relative',
    overflow: 'hidden',
    borderRadius: 16,
    marginHorizontal: 12,
    backgroundColor: '#000',
  },
  camera: {
    flex: 1,
  },
  overlay: {
    ...StyleSheet.absoluteFill,
    alignItems: 'center',
    justifyContent: 'center',
  },
  guideBox: {
    width: 220,
    height: 220,
    position: 'relative',
  },
  corner: {
    position: 'absolute',
    width: 30,
    height: 30,
    borderColor: '#FFFFFF',
    borderWidth: 3,
  },
  tl: { top: 0, left: 0, borderRightWidth: 0, borderBottomWidth: 0, borderTopLeftRadius: 12 },
  tr: { top: 0, right: 0, borderLeftWidth: 0, borderBottomWidth: 0, borderTopRightRadius: 12 },
  bl: { bottom: 0, left: 0, borderRightWidth: 0, borderTopWidth: 0, borderBottomLeftRadius: 12 },
  br: { bottom: 0, right: 0, borderLeftWidth: 0, borderTopWidth: 0, borderBottomRightRadius: 12 },
  guideHint: {
    marginTop: 18,
    color: '#FFFFFF',
    fontSize: 13,
    fontWeight: '600',
    backgroundColor: 'rgba(15,23,42,0.65)',
    paddingHorizontal: 14,
    paddingVertical: 6,
    borderRadius: theme.radius.pill,
    overflow: 'hidden',
  },
  lastToast: {
    position: 'absolute',
    bottom: 14,
    alignSelf: 'center',
    flexDirection: 'row',
    alignItems: 'center',
    backgroundColor: 'rgba(15, 23, 42, 0.85)',
    paddingHorizontal: 14,
    paddingVertical: 8,
    borderRadius: theme.radius.pill,
    gap: 8,
  },
  toastSwatch: {
    width: 16,
    height: 16,
    borderRadius: 8,
    borderWidth: 1.5,
    borderColor: '#FFFFFF',
  },
  toastText: {
    color: '#FFFFFF',
    fontSize: 13,
    fontWeight: '600',
  },
  bottomPanel: {
    paddingHorizontal: 20,
    paddingTop: 14,
    paddingBottom: 20,
  },
  shapeRow: {
    flexDirection: 'row',
    justifyContent: 'center',
    gap: 10,
    marginBottom: 18,
  },
  shapeChip: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
    paddingHorizontal: 14,
    paddingVertical: 8,
    borderRadius: theme.radius.pill,
    backgroundColor: 'rgba(255,255,255,0.1)',
  },
  shapeChipActive: {
    backgroundColor: theme.colors.primary,
  },
  shapeChipText: {
    color: '#CBD5E1',
    fontSize: 13,
    fontWeight: '600',
  },
  shapeChipTextActive: {
    color: '#FFFFFF',
  },
  controlsRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-around',
  },
  galleryBtn: {
    alignItems: 'center',
    justifyContent: 'center',
    width: 72,
    gap: 4,
  },
  controlLabel: {
    color: '#E2E8F0',
    fontSize: 12,
    fontWeight: '600',
  },
  shutterOuter: {
    width: 76,
    height: 76,
    borderRadius: 38,
    borderWidth: 4,
    borderColor: '#FFFFFF',
    alignItems: 'center',
    justifyContent: 'center',
  },
  shutterDisabled: {
    opacity: 0.5,
  },
  shutterInner: {
    width: 62,
    height: 62,
    borderRadius: 31,
    backgroundColor: '#FFFFFF',
    alignItems: 'center',
    justifyContent: 'center',
  },
});
