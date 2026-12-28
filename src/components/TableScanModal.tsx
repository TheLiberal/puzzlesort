import React, { useMemo, useRef, useState } from 'react';
import {
  ActivityIndicator,
  Alert,
  Image,
  LayoutChangeEvent,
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
import { TableScanPieceInput } from '../context/PuzzleContext';
import { theme } from '../theme';
import {
  DecodedTablePhoto,
  decodeTablePhotoForAnalysis,
} from '../utils/photoProcessor';
import { segmentTableRgba } from '../utils/tableSegmentation';

interface TableScanModalProps {
  visible: boolean;
  existingTableCount: number;
  onClose: () => void;
  onSaveTableScan: (
    tablePhotoUri: string,
    originalWidth: number,
    originalHeight: number,
    pieces: TableScanPieceInput[],
    options?: {
      tableLabel?: string;
      onProgress?: (completed: number, total: number) => void;
    }
  ) => Promise<unknown>;
}

const SENSITIVITY_PRESETS = [
  { label: 'Low', value: 0.25 },
  { label: 'Medium', value: 0.5 },
  { label: 'High', value: 0.75 },
];

export const TableScanModal: React.FC<TableScanModalProps> = ({
  visible,
  existingTableCount,
  onClose,
  onSaveTableScan,
}) => {
  const cameraRef = useRef<CameraView>(null);
  const [permission, requestPermission] = useCameraPermissions();

  const [torchOn, setTorchOn] = useState(false);
  const [isAnalyzing, setIsAnalyzing] = useState(false);
  const [isSaving, setIsSaving] = useState(false);
  const [saveProgress, setSaveProgress] = useState<{ done: number; total: number } | null>(
    null
  );

  // Captured photo + decoded RGBA buffer for instant live sensitivity re-segmentation
  const [capturedUri, setCapturedUri] = useState<string | null>(null);
  const [decodedPhoto, setDecodedPhoto] = useState<DecodedTablePhoto | null>(null);
  const [sensitivity, setSensitivity] = useState(0.5);
  const [excludedIds, setExcludedIds] = useState<Record<string, boolean>>({});
  const [previewLayout, setPreviewLayout] = useState({ width: 0, height: 0 });

  // Multi-photo session counters
  const [sessionPhotoCount, setSessionPhotoCount] = useState(0);
  const [sessionPieceCount, setSessionPieceCount] = useState(0);

  const segmentation = useMemo(() => {
    if (!decodedPhoto) return null;
    return segmentTableRgba(
      decodedPhoto.rgba,
      decodedPhoto.analysisWidth,
      decodedPhoto.analysisHeight,
      { sensitivity }
    );
  }, [decodedPhoto, sensitivity]);

  const selectedPieces = useMemo(() => {
    if (!segmentation) return [];
    return segmentation.pieces.filter((p) => !excludedIds[p.id]);
  }, [segmentation, excludedIds]);

  const excludedCount = segmentation
    ? segmentation.pieces.length - selectedPieces.length
    : 0;

  const resetReview = () => {
    setCapturedUri(null);
    setDecodedPhoto(null);
    setExcludedIds({});
    setSaveProgress(null);
  };

  const handleClose = () => {
    if (isSaving) return;
    setTorchOn(false);
    resetReview();
    setSessionPhotoCount(0);
    setSessionPieceCount(0);
    onClose();
  };

  const processTablePhotoUri = async (uri: string) => {
    setIsAnalyzing(true);
    try {
      const decoded = await decodeTablePhotoForAnalysis(uri);
      setCapturedUri(uri);
      setDecodedPhoto(decoded);
      setExcludedIds({});
    } catch (err) {
      Alert.alert(
        'Analysis Error',
        'Could not analyze that table photo. Please try taking another shot.'
      );
      console.warn(err);
    } finally {
      setIsAnalyzing(false);
    }
  };

  const handleSnap = async () => {
    if (!cameraRef.current || isAnalyzing) return;
    setIsAnalyzing(true);
    try {
      const photo = await cameraRef.current.takePictureAsync({
        quality: 0.85,
        skipProcessing: false,
      });
      if (photo?.uri) {
        await processTablePhotoUri(photo.uri);
      } else {
        setIsAnalyzing(false);
      }
    } catch (err) {
      Alert.alert('Capture Error', 'Could not take table photo. Please try again.');
      console.warn(err);
      setIsAnalyzing(false);
    }
  };

  const handlePickFromGallery = async () => {
    if (isAnalyzing) return;
    try {
      const result = await ImagePicker.launchImageLibraryAsync({
        mediaTypes: ['images'],
        allowsMultipleSelection: false,
        quality: 0.9,
      });
      if (!result.canceled && result.assets[0]?.uri) {
        await processTablePhotoUri(result.assets[0].uri);
      }
    } catch (err) {
      Alert.alert('Import Error', 'Could not import table photo from gallery.');
      console.warn(err);
    }
  };

  const handleTogglePiece = (pieceId: string) => {
    setExcludedIds((prev) => ({
      ...prev,
      [pieceId]: !prev[pieceId],
    }));
  };

  const handleAdjustSensitivity = (nextValue: number) => {
    const clamped = Math.round(Math.max(0.1, Math.min(0.95, nextValue)) * 100) / 100;
    setSensitivity(clamped);
    setExcludedIds({});
  };

  const handleSave = async (scanAnotherAfter: boolean) => {
    if (!capturedUri || !decodedPhoto || selectedPieces.length === 0 || isSaving) {
      return;
    }

    setIsSaving(true);
    setSaveProgress({ done: 0, total: selectedPieces.length });

    try {
      const inputs: TableScanPieceInput[] = selectedPieces.map((p) => ({
        boundingBox: p.boundingBox,
        cropBox: p.cropBox,
        colorProfile: p.colorProfile,
      }));

      const tableNumber = existingTableCount + sessionPhotoCount + 1;
      await onSaveTableScan(
        capturedUri,
        decodedPhoto.originalWidth,
        decodedPhoto.originalHeight,
        inputs,
        {
          tableLabel: `Table Photo ${tableNumber}`,
          onProgress: (done, total) => setSaveProgress({ done, total }),
        }
      );

      setSessionPhotoCount((c) => c + 1);
      setSessionPieceCount((c) => c + selectedPieces.length);

      if (scanAnotherAfter) {
        resetReview();
      } else {
        setTorchOn(false);
        resetReview();
        setSessionPhotoCount(0);
        setSessionPieceCount(0);
        onClose();
      }
    } catch (err) {
      Alert.alert(
        'Save Error',
        'Could not crop and save all detected pieces. Please try again.'
      );
      console.warn(err);
    } finally {
      setIsSaving(false);
      setSaveProgress(null);
    }
  };

  const handlePreviewLayout = (e: LayoutChangeEvent) => {
    const { width, height } = e.nativeEvent.layout;
    setPreviewLayout({ width, height });
  };

  // Compute exact fitted image box so bounding boxes align 1:1 with the photo
  const fittedRect = useMemo(() => {
    if (!decodedPhoto || previewLayout.width <= 0 || previewLayout.height <= 0) {
      return { width: 0, height: 0 };
    }
    const imgAspect = decodedPhoto.originalWidth / Math.max(1, decodedPhoto.originalHeight);
    const boxAspect = previewLayout.width / previewLayout.height;
    if (boxAspect > imgAspect) {
      return {
        width: previewLayout.height * imgAspect,
        height: previewLayout.height,
      };
    }
    return {
      width: previewLayout.width,
      height: previewLayout.width / imgAspect,
    };
  }, [decodedPhoto, previewLayout]);

  const inReview = !!capturedUri && !!decodedPhoto && !!segmentation;

  return (
    <Modal visible={visible} animationType="slide" onRequestClose={handleClose}>
      <SafeAreaView style={styles.container}>
        {/* Top Bar */}
        <View style={styles.topBar}>
          <TouchableOpacity
            onPress={inReview ? resetReview : handleClose}
            style={styles.iconBtn}
            disabled={isSaving}
          >
            <Ionicons
              name={inReview ? 'arrow-back' : 'close'}
              size={24}
              color="#FFFFFF"
            />
          </TouchableOpacity>

          <View style={styles.topCenter}>
            <Text style={styles.topTitle}>
              {inReview ? 'Verify Detected Pieces' : 'Scan Table'}
            </Text>
            {(sessionPhotoCount > 0 || inReview) && (
              <Text style={styles.sessionBadge}>
                {inReview
                  ? `${selectedPieces.length} selected${
                      excludedCount > 0 ? ` • ${excludedCount} removed` : ''
                    }`
                  : `${sessionPhotoCount} ${
                      sessionPhotoCount === 1 ? 'photo' : 'photos'
                    } • ${sessionPieceCount} pieces added`}
              </Text>
            )}
          </View>

          {!inReview ? (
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
          ) : (
            <View style={styles.iconSpacer} />
          )}
        </View>

        {/* Body */}
        {inReview ? (
          <>
            <View style={styles.reviewPreviewWrap} onLayout={handlePreviewLayout}>
              {fittedRect.width > 0 && fittedRect.height > 0 && (
                <View
                  style={[
                    styles.fittedStage,
                    { width: fittedRect.width, height: fittedRect.height },
                  ]}
                >
                  <Image
                    source={{ uri: capturedUri }}
                    style={styles.fittedImage}
                    resizeMode="stretch"
                  />

                  {segmentation.pieces.map((piece, idx) => {
                    const isExcluded = !!excludedIds[piece.id];
                    const left = piece.boundingBox.x * fittedRect.width;
                    const top = piece.boundingBox.y * fittedRect.height;
                    const width = Math.max(18, piece.boundingBox.width * fittedRect.width);
                    const height = Math.max(18, piece.boundingBox.height * fittedRect.height);

                    return (
                      <TouchableOpacity
                        key={piece.id}
                        activeOpacity={0.75}
                        onPress={() => handleTogglePiece(piece.id)}
                        style={[
                          styles.bbox,
                          {
                            left,
                            top,
                            width,
                            height,
                            borderColor: isExcluded
                              ? 'rgba(239, 68, 68, 0.7)'
                              : piece.colorProfile.dominantHex,
                            backgroundColor: isExcluded
                              ? 'rgba(15, 23, 42, 0.45)'
                              : 'rgba(255, 255, 255, 0.08)',
                          },
                          isExcluded && styles.bboxExcluded,
                        ]}
                      >
                        <View
                          style={[
                            styles.bboxBadge,
                            {
                              backgroundColor: isExcluded
                                ? '#DC2626'
                                : piece.colorProfile.dominantHex,
                            },
                          ]}
                        >
                          <Text style={styles.bboxBadgeText}>
                            {isExcluded ? '×' : idx + 1}
                          </Text>
                        </View>
                      </TouchableOpacity>
                    );
                  })}
                </View>
              )}

              {isSaving && (
                <View style={styles.busyOverlay}>
                  <ActivityIndicator size="large" color="#FFFFFF" />
                  <Text style={styles.busyText}>
                    {saveProgress
                      ? `Cropping & saving piece ${saveProgress.done} of ${saveProgress.total}...`
                      : 'Saving pieces...'}
                  </Text>
                </View>
              )}
            </View>

            {/* Review Controls */}
            <View style={styles.reviewPanel}>
              <View style={styles.reviewMetaRow}>
                <View style={styles.bgIndicator}>
                  <View
                    style={[
                      styles.bgSwatch,
                      { backgroundColor: segmentation.backgroundHex },
                    ]}
                  />
                  <Text style={styles.reviewHint}>
                    Tap any box to remove false positives
                  </Text>
                </View>

                {excludedCount > 0 && (
                  <TouchableOpacity
                    onPress={() => setExcludedIds({})}
                    style={styles.restoreBtn}
                  >
                    <Text style={styles.restoreBtnText}>Restore All</Text>
                  </TouchableOpacity>
                )}
              </View>

              {/* Sensitivity Controls */}
              <View style={styles.sensitivityCard}>
                <View style={styles.sensitivityHeader}>
                  <Text style={styles.sensitivityLabel}>
                    Detection Sensitivity: {Math.round(sensitivity * 100)}%
                  </Text>
                  <View style={styles.stepperRow}>
                    <TouchableOpacity
                      style={styles.stepBtn}
                      onPress={() => handleAdjustSensitivity(sensitivity - 0.05)}
                      disabled={isSaving}
                    >
                      <Ionicons name="remove" size={16} color="#FFFFFF" />
                    </TouchableOpacity>
                    <TouchableOpacity
                      style={styles.stepBtn}
                      onPress={() => handleAdjustSensitivity(sensitivity + 0.05)}
                      disabled={isSaving}
                    >
                      <Ionicons name="add" size={16} color="#FFFFFF" />
                    </TouchableOpacity>
                  </View>
                </View>

                <View style={styles.presetRow}>
                  {SENSITIVITY_PRESETS.map((preset) => {
                    const active = Math.abs(sensitivity - preset.value) < 0.03;
                    return (
                      <TouchableOpacity
                        key={preset.label}
                        style={[
                          styles.presetChip,
                          active && styles.presetChipActive,
                        ]}
                        onPress={() => handleAdjustSensitivity(preset.value)}
                        disabled={isSaving}
                      >
                        <Text
                          style={[
                            styles.presetChipText,
                            active && styles.presetChipTextActive,
                          ]}
                        >
                          {preset.label}
                        </Text>
                      </TouchableOpacity>
                    );
                  })}
                </View>
              </View>

              {/* Save / Accumulate Actions */}
              <View style={styles.reviewActions}>
                <TouchableOpacity
                  style={styles.retakeBtn}
                  onPress={resetReview}
                  disabled={isSaving}
                >
                  <Text style={styles.retakeBtnText}>Retake</Text>
                </TouchableOpacity>

                <TouchableOpacity
                  style={[
                    styles.saveNextBtn,
                    (selectedPieces.length === 0 || isSaving) && styles.btnDisabled,
                  ]}
                  onPress={() => handleSave(true)}
                  disabled={selectedPieces.length === 0 || isSaving}
                >
                  <Ionicons name="camera-outline" size={16} color="#FFFFFF" />
                  <Text style={styles.saveBtnText}>Save & Next</Text>
                </TouchableOpacity>

                <TouchableOpacity
                  style={[
                    styles.saveDoneBtn,
                    (selectedPieces.length === 0 || isSaving) && styles.btnDisabled,
                  ]}
                  onPress={() => handleSave(false)}
                  disabled={selectedPieces.length === 0 || isSaving}
                >
                  <Ionicons name="checkmark" size={17} color="#FFFFFF" />
                  <Text style={styles.saveBtnText}>
                    Add ({selectedPieces.length})
                  </Text>
                </TouchableOpacity>
              </View>
            </View>
          </>
        ) : !permission ? (
          <View style={styles.centered}>
            <ActivityIndicator color="#FFFFFF" size="large" />
          </View>
        ) : !permission.granted ? (
          <View style={styles.centered}>
            <Ionicons name="grid-outline" size={56} color="#94A3B8" />
            <Text style={styles.permissionTitle}>Camera Permission Needed</Text>
            <Text style={styles.permissionBody}>
              Allow camera access to scan wide photos of your puzzle table and
              automatically detect all pieces at once.
            </Text>
            <TouchableOpacity style={styles.primaryBtn} onPress={requestPermission}>
              <Text style={styles.primaryBtnText}>Allow Camera</Text>
            </TouchableOpacity>
            <TouchableOpacity
              style={styles.secondaryBtn}
              onPress={handlePickFromGallery}
            >
              <Text style={styles.secondaryBtnText}>
                Import Table Photo from Gallery
              </Text>
            </TouchableOpacity>
          </View>
        ) : (
          <>
            <View style={styles.cameraWrap}>
              <CameraView
                ref={cameraRef}
                style={styles.camera}
                facing="back"
                enableTorch={torchOn}
              />

              <View style={styles.wideOverlay} pointerEvents="none">
                <View style={styles.wideFrame}>
                  <View style={[styles.corner, styles.tl]} />
                  <View style={[styles.corner, styles.tr]} />
                  <View style={[styles.corner, styles.bl]} />
                  <View style={[styles.corner, styles.br]} />
                </View>
                <Text style={styles.guideHint}>
                  Frame the table (or a section) with pieces spread apart
                </Text>
              </View>

              {isAnalyzing && (
                <View style={styles.busyOverlay}>
                  <ActivityIndicator size="large" color="#FFFFFF" />
                  <Text style={styles.busyText}>
                    Segmenting pieces & analyzing interior colors...
                  </Text>
                </View>
              )}
            </View>

            <View style={styles.bottomPanel}>
              <Text style={styles.multiHint}>
                Take as many table sections as needed — pieces accumulate & group automatically
              </Text>

              <View style={styles.controlsRow}>
                <TouchableOpacity
                  style={styles.sideControlBtn}
                  onPress={handlePickFromGallery}
                  disabled={isAnalyzing}
                >
                  <Ionicons name="images-outline" size={24} color="#FFFFFF" />
                  <Text style={styles.controlLabel}>Gallery</Text>
                </TouchableOpacity>

                <TouchableOpacity
                  style={[styles.shutterOuter, isAnalyzing && styles.shutterDisabled]}
                  onPress={handleSnap}
                  disabled={isAnalyzing}
                  activeOpacity={0.75}
                >
                  <View style={styles.shutterInner}>
                    {isAnalyzing && <ActivityIndicator color={theme.colors.primary} />}
                  </View>
                </TouchableOpacity>

                <TouchableOpacity
                  style={styles.sideControlBtn}
                  onPress={handleClose}
                  disabled={isAnalyzing}
                >
                  <Ionicons name="checkmark-done" size={24} color="#4ADE80" />
                  <Text style={styles.controlLabel}>Done</Text>
                </TouchableOpacity>
              </View>
            </View>
          </>
        )}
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
    flex: 1,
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
    fontWeight: '600',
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
  iconSpacer: {
    width: 40,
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
  wideOverlay: {
    ...StyleSheet.absoluteFill,
    padding: 18,
    justifyContent: 'space-between',
    alignItems: 'center',
  },
  wideFrame: {
    flex: 1,
    width: '100%',
    position: 'relative',
    marginBottom: 12,
  },
  corner: {
    position: 'absolute',
    width: 28,
    height: 28,
    borderColor: 'rgba(255,255,255,0.85)',
    borderWidth: 3,
  },
  tl: { top: 0, left: 0, borderRightWidth: 0, borderBottomWidth: 0, borderTopLeftRadius: 10 },
  tr: { top: 0, right: 0, borderLeftWidth: 0, borderBottomWidth: 0, borderTopRightRadius: 10 },
  bl: { bottom: 0, left: 0, borderRightWidth: 0, borderTopWidth: 0, borderBottomLeftRadius: 10 },
  br: { bottom: 0, right: 0, borderLeftWidth: 0, borderTopWidth: 0, borderBottomRightRadius: 10 },
  guideHint: {
    color: '#FFFFFF',
    fontSize: 12,
    fontWeight: '600',
    backgroundColor: 'rgba(15,23,42,0.72)',
    paddingHorizontal: 14,
    paddingVertical: 6,
    borderRadius: theme.radius.pill,
    overflow: 'hidden',
  },
  busyOverlay: {
    ...StyleSheet.absoluteFill,
    backgroundColor: 'rgba(15, 23, 42, 0.78)',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 12,
    paddingHorizontal: 24,
  },
  busyText: {
    color: '#FFFFFF',
    fontSize: 14,
    fontWeight: '600',
    textAlign: 'center',
  },
  bottomPanel: {
    paddingHorizontal: 20,
    paddingTop: 12,
    paddingBottom: 20,
    gap: 14,
  },
  multiHint: {
    color: '#94A3B8',
    fontSize: 12,
    textAlign: 'center',
  },
  controlsRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-around',
  },
  sideControlBtn: {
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
  reviewPreviewWrap: {
    flex: 1,
    marginHorizontal: 12,
    borderRadius: 16,
    backgroundColor: '#020617',
    alignItems: 'center',
    justifyContent: 'center',
    overflow: 'hidden',
    position: 'relative',
  },
  fittedStage: {
    position: 'relative',
    overflow: 'hidden',
  },
  fittedImage: {
    width: '100%',
    height: '100%',
  },
  bbox: {
    position: 'absolute',
    borderWidth: 2.5,
    borderRadius: 6,
  },
  bboxExcluded: {
    borderStyle: 'dashed',
    borderWidth: 1.5,
  },
  bboxBadge: {
    position: 'absolute',
    top: -10,
    left: -2,
    minWidth: 18,
    height: 18,
    borderRadius: 9,
    paddingHorizontal: 4,
    alignItems: 'center',
    justifyContent: 'center',
    borderWidth: 1.5,
    borderColor: '#FFFFFF',
  },
  bboxBadgeText: {
    color: '#FFFFFF',
    fontSize: 10,
    fontWeight: '800',
    textShadowColor: 'rgba(0,0,0,0.65)',
    textShadowRadius: 2,
  },
  reviewPanel: {
    paddingHorizontal: 16,
    paddingTop: 12,
    paddingBottom: 18,
    gap: 10,
  },
  reviewMetaRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: 8,
  },
  bgIndicator: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
    flex: 1,
  },
  bgSwatch: {
    width: 14,
    height: 14,
    borderRadius: 7,
    borderWidth: 1.5,
    borderColor: '#FFFFFF',
  },
  reviewHint: {
    color: '#CBD5E1',
    fontSize: 12,
    fontWeight: '600',
  },
  restoreBtn: {
    paddingHorizontal: 10,
    paddingVertical: 5,
    borderRadius: theme.radius.pill,
    backgroundColor: 'rgba(59, 130, 246, 0.25)',
  },
  restoreBtnText: {
    color: '#93C5FD',
    fontSize: 12,
    fontWeight: '700',
  },
  sensitivityCard: {
    backgroundColor: 'rgba(255,255,255,0.08)',
    borderRadius: 14,
    padding: 12,
    gap: 10,
  },
  sensitivityHeader: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
  },
  sensitivityLabel: {
    color: '#F8FAFC',
    fontSize: 13,
    fontWeight: '700',
  },
  stepperRow: {
    flexDirection: 'row',
    gap: 8,
  },
  stepBtn: {
    width: 30,
    height: 30,
    borderRadius: 15,
    backgroundColor: 'rgba(255,255,255,0.16)',
    alignItems: 'center',
    justifyContent: 'center',
  },
  presetRow: {
    flexDirection: 'row',
    gap: 8,
  },
  presetChip: {
    flex: 1,
    paddingVertical: 7,
    borderRadius: 10,
    backgroundColor: 'rgba(255,255,255,0.08)',
    alignItems: 'center',
  },
  presetChipActive: {
    backgroundColor: theme.colors.primary,
  },
  presetChipText: {
    color: '#CBD5E1',
    fontSize: 12,
    fontWeight: '700',
  },
  presetChipTextActive: {
    color: '#FFFFFF',
  },
  reviewActions: {
    flexDirection: 'row',
    gap: 8,
    marginTop: 2,
  },
  retakeBtn: {
    paddingHorizontal: 14,
    paddingVertical: 13,
    borderRadius: 12,
    backgroundColor: 'rgba(255,255,255,0.12)',
    alignItems: 'center',
    justifyContent: 'center',
  },
  retakeBtnText: {
    color: '#E2E8F0',
    fontWeight: '700',
    fontSize: 13,
  },
  saveNextBtn: {
    flex: 1,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 6,
    paddingVertical: 13,
    borderRadius: 12,
    backgroundColor: '#0284C7',
  },
  saveDoneBtn: {
    flex: 1,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 5,
    paddingVertical: 13,
    borderRadius: 12,
    backgroundColor: theme.colors.success,
  },
  saveBtnText: {
    color: '#FFFFFF',
    fontWeight: '700',
    fontSize: 13,
  },
  btnDisabled: {
    opacity: 0.45,
  },
});
