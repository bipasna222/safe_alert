import { RecordingPresets, requestRecordingPermissionsAsync, setAudioModeAsync, useAudioRecorder, useAudioRecorderState } from 'expo-audio';
import { useEffect, useRef, useState } from 'react';
import { StyleSheet, View } from 'react-native';
import type { LocalMedia } from '@/api/cloudinary';
import { AppText, Button, useToast } from '@/components';
import { LIMITS } from '@/config/limits';
import { useT } from '@/i18n';
import { radius, spacing, useTheme } from '@/theme';
import { openAppSettings } from '../../location/locationService';

/** Records one audio clip (AAC/m4a) and hands it over as evidence. Stops by itself at the time limit. */
export function AudioRecorderPanel({ onRecorded, disabled }: { onRecorded: (media: LocalMedia) => void; disabled?: boolean }) {
  const t = useT();
  const toast = useToast();
  const { colors } = useTheme();
  const recorder = useAudioRecorder(RecordingPresets.HIGH_QUALITY);
  const status = useAudioRecorderState(recorder, 500);
  const [starting, setStarting] = useState(false);
  const stopping = useRef(false);
  const seconds = Math.floor((status.durationMillis ?? 0) / 1000);

  const stop = async () => {
    if (stopping.current) return;
    stopping.current = true;
    try {
      const durationSeconds = Math.round((recorder.getStatus().durationMillis ?? 0) / 100) / 10;
      await recorder.stop();
      await setAudioModeAsync({ allowsRecording: false }).catch(() => undefined);
      if (recorder.uri) onRecorded({ uri: recorder.uri, kind: 'audio', mimeType: 'audio/mp4', fileName: `audio-${Date.now()}.m4a`, durationSeconds });
    } finally {
      stopping.current = false;
    }
  };

  useEffect(() => {
    if (status.isRecording && seconds >= LIMITS.maxAudioSeconds) void stop();
    // eslint-disable-next-line react-hooks/exhaustive-deps -- `stop` is stable in behaviour; re-running on its identity would loop
  }, [status.isRecording, seconds]);

  const start = async () => {
    setStarting(true);
    try {
      const permission = await requestRecordingPermissionsAsync();
      if (!permission.granted) {
        toast.show(t('report.details.permissionMic'), { tone: 'warning', action: { label: t('common.openSettings'), onPress: () => void openAppSettings() } });
        return;
      }
      await setAudioModeAsync({ allowsRecording: true, playsInSilentMode: true });
      await recorder.prepareToRecordAsync();
      recorder.record();
    } catch {
      toast.show(t('errors.unknown'), { tone: 'danger' });
    } finally {
      setStarting(false);
    }
  };

  if (status.isRecording) {
    return (
      <View style={[styles.recording, { backgroundColor: colors.dangerSoft }]} testID="audio-recording">
        <View style={[styles.dot, { backgroundColor: colors.danger }]} />
        <AppText variant="bodyStrong" color="onDangerSoft" style={styles.flex} accessibilityLiveRegion="polite">
          {t('report.details.recording', { seconds })}
        </AppText>
        <Button label={t('report.details.stopRecording')} icon="stop" variant="danger" compact onPress={() => void stop()} testID="audio-stop" />
      </View>
    );
  }
  return <Button label={t('report.details.addAudio')} icon="mic" variant="secondary" onPress={() => void start()} loading={starting} disabled={disabled} testID="add-audio" />;
}

const styles = StyleSheet.create({
  recording: { flexDirection: 'row', alignItems: 'center', gap: spacing.sm, padding: spacing.md, borderRadius: radius.md },
  dot: { width: 12, height: 12, borderRadius: 6 },
  flex: { flex: 1 },
});
