import * as ImagePicker from 'expo-image-picker';
import { Image, Pressable, StyleSheet, View } from 'react-native';
import { exceedsSizeLimit, type LocalMedia } from '@/api/cloudinary';
import type { MediaKind } from '@/api';
import { AppText, Banner, Button, Icon, useToast, type IconName } from '@/components';
import { isCloudinaryConfigured } from '@/config/env';
import { LIMITS } from '@/config/limits';
import { translateMessage } from '@/hooks/useForm';
import { useT } from '@/i18n';
import { MIN_TOUCH, radius, spacing, useTheme } from '@/theme';
import type { EvidenceItem } from '../draft';
import { useReportFlow } from '../ReportFlowProvider';
import { openAppSettings } from '../../location/locationService';
import { AudioRecorderPanel } from './AudioRecorderPanel';

const KIND_ICON: Record<MediaKind, IconName> = { image: 'image', video: 'videocam', audio: 'mic' };

export function assetToLocalMedia(asset: ImagePicker.ImagePickerAsset): LocalMedia {
  const kind: MediaKind = asset.type === 'video' ? 'video' : 'image';
  return {
    uri: asset.uri,
    kind,
    mimeType: asset.mimeType ?? null,
    fileName: asset.fileName ?? null,
    bytes: asset.fileSize ?? null,
    // expo-image-picker reports video duration in milliseconds.
    durationSeconds: asset.duration != null ? Math.round(asset.duration / 100) / 10 : null,
  };
}

/** Photos, video and audio evidence, uploaded straight away so sending the report is quick. */
export function EvidenceSection() {
  const t = useT();
  const toast = useToast();
  const { draft, addEvidence, retryEvidence, removeEvidence } = useReportFlow();
  const remaining = LIMITS.mediaMax - draft.evidence.length;
  const full = remaining <= 0;

  const accept = (items: LocalMedia[]) => {
    let added = 0;
    for (const item of items) {
      if (draft.evidence.length + added >= LIMITS.mediaMax) {
        toast.show(t('report.details.tooMany', { max: LIMITS.mediaMax }), { tone: 'warning' });
        break;
      }
      if (exceedsSizeLimit(item)) {
        toast.show(t('report.details.tooLarge'), { tone: 'warning' });
        continue;
      }
      addEvidence(item);
      added += 1;
    }
  };

  const permissionToast = (key: 'report.details.permissionCamera' | 'report.details.permissionLibrary') =>
    toast.show(t(key), { tone: 'warning', action: { label: t('common.openSettings'), onPress: () => void openAppSettings() } });

  const fromCamera = async (mediaTypes: 'images' | 'videos') => {
    const permission = await ImagePicker.requestCameraPermissionsAsync();
    if (!permission.granted) return permissionToast('report.details.permissionCamera');
    const result = await ImagePicker.launchCameraAsync({ mediaTypes, quality: 0.7, videoMaxDuration: LIMITS.maxVideoSeconds });
    if (!result.canceled) accept(result.assets.map(assetToLocalMedia));
  };

  const fromLibrary = async () => {
    try {
      const result = await ImagePicker.launchImageLibraryAsync({
        mediaTypes: ['images', 'videos'],
        quality: 0.7,
        allowsMultipleSelection: true,
        selectionLimit: Math.max(1, remaining),
        videoMaxDuration: LIMITS.maxVideoSeconds,
      });
      if (!result.canceled) accept(result.assets.map(assetToLocalMedia));
    } catch {
      permissionToast('report.details.permissionLibrary');
    }
  };

  return (
    <View style={styles.section} testID="evidence-section">
      <AppText variant="heading">{t('report.details.evidence')}</AppText>
      <AppText color="textMuted">{t('report.details.evidenceHint', { max: LIMITS.mediaMax })}</AppText>
      {!isCloudinaryConfigured() ? (
        <Banner tone="info" message={t('report.details.notConfigured')} testID="evidence-not-configured" />
      ) : (
        <View style={styles.buttons}>
          <Button label={t('report.details.addPhoto')} icon="camera" variant="secondary" onPress={() => void fromCamera('images')} disabled={full} testID="add-photo" />
          <Button label={t('report.details.addVideo')} icon="videocam" variant="secondary" onPress={() => void fromCamera('videos')} disabled={full} testID="add-video" />
          <Button label={t('report.details.addLibrary')} icon="images" variant="secondary" onPress={() => void fromLibrary()} disabled={full} testID="add-library" />
          <AudioRecorderPanel onRecorded={(media) => accept([media])} disabled={full} />
        </View>
      )}
      {draft.evidence.map((item, index) => (
        <EvidenceRow key={item.localId} item={item} index={index} onRetry={() => retryEvidence(item.localId)} onRemove={() => removeEvidence(item.localId)} />
      ))}
    </View>
  );
}

function EvidenceRow({ item, index, onRetry, onRemove }: { item: EvidenceItem; index: number; onRetry: () => void; onRemove: () => void }) {
  const t = useT();
  const { colors } = useTheme();
  const kindLabel = t(item.local.kind === 'image' ? 'report.detail.kindImage' : item.local.kind === 'video' ? 'report.detail.kindVideo' : 'report.detail.kindAudio');
  const name = `${kindLabel} ${index + 1}`;
  const statusText =
    item.status === 'uploaded'
      ? t('report.details.uploaded')
      : item.status === 'failed'
        ? translateMessage(t, item.error) ?? t('report.details.uploadFailed')
        : t('report.details.uploading', { percent: Math.round(item.progress * 100) });

  return (
    <View style={[styles.row, { borderColor: item.status === 'failed' ? colors.danger : colors.border, backgroundColor: colors.surface }]} testID={`evidence-${index}`}>
      {item.local.kind === 'image' ? (
        <Image source={{ uri: item.local.uri }} style={styles.thumb} accessibilityIgnoresInvertColors accessible={false} />
      ) : (
        <View style={[styles.thumb, styles.iconThumb, { backgroundColor: colors.surfaceMuted }]}>
          <Icon name={KIND_ICON[item.local.kind]} color={colors.text} />
        </View>
      )}
      <View style={styles.flex} accessible accessibilityLabel={`${name}. ${statusText}`} accessibilityLiveRegion="polite">
        <AppText variant="bodyStrong">{name}</AppText>
        <AppText variant="caption" color={item.status === 'failed' ? 'danger' : 'textMuted'}>
          {statusText}
        </AppText>
        {item.status === 'uploading' ? (
          <View style={[styles.track, { backgroundColor: colors.surfaceMuted }]}>
            <View style={[styles.fill, { backgroundColor: colors.primary, width: `${Math.round(item.progress * 100)}%` }]} />
          </View>
        ) : null}
      </View>
      {item.status === 'failed' ? (
        <Pressable onPress={onRetry} accessibilityRole="button" accessibilityLabel={t('report.details.retryUpload')} style={styles.iconButton}>
          <Icon name="refresh" color={colors.primary} />
        </Pressable>
      ) : null}
      <Pressable onPress={onRemove} accessibilityRole="button" accessibilityLabel={t('report.details.removeFile', { name })} style={styles.iconButton} testID={`evidence-remove-${index}`}>
        <Icon name="trash-outline" color={colors.danger} />
      </Pressable>
    </View>
  );
}

const styles = StyleSheet.create({
  section: { gap: spacing.sm },
  buttons: { gap: spacing.sm },
  row: { flexDirection: 'row', alignItems: 'center', gap: spacing.sm, borderWidth: 1.5, borderRadius: radius.md, padding: spacing.sm },
  thumb: { width: 56, height: 56, borderRadius: radius.sm },
  iconThumb: { alignItems: 'center', justifyContent: 'center' },
  flex: { flex: 1, gap: 2 },
  track: { height: 4, borderRadius: 2, overflow: 'hidden', marginTop: 4 },
  fill: { height: '100%' },
  iconButton: { width: MIN_TOUCH, height: MIN_TOUCH, alignItems: 'center', justifyContent: 'center' },
});
