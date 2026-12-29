import { createAudioPlayer, setAudioModeAsync } from 'expo-audio';
import { Vibration } from 'react-native';

/**
 * The in-app warning sound for the emergency screen.
 *
 * Why it exists: when the app is open, Android shows no system notification for a push (so the
 * alarm channel never plays), and the person may not be looking. While the warning screen is
 * on display the app itself can sound a tone.
 *
 * What it can and cannot do — keep this honest in any copy that mentions it:
 *  - it plays only while the app is in the foreground with the warning screen open;
 *  - on iOS it is set to play even with the silent switch on, which iOS allows for a foreground
 *    app; on Android it uses the media volume, so it is silent if that is turned down;
 *  - it stops after {@link MAX_TONE_MS}, on "Stop sound", or when the screen closes.
 * It is a fallback, not a siren guarantee.
 */
export const MAX_TONE_MS = 60_000;
const VIBRATION = [0, 800, 400, 800, 400, 800];

type Player = ReturnType<typeof createAudioPlayer>;
let current: { player: Player | null; timer: ReturnType<typeof setTimeout> } | null = null;

export async function startAlertTone(): Promise<void> {
  stopAlertTone();
  Vibration.vibrate(VIBRATION, true);
  let player: Player | null = null;
  try {
    await setAudioModeAsync({ playsInSilentMode: true, interruptionMode: 'duckOthers', shouldPlayInBackground: false });
    // eslint-disable-next-line @typescript-eslint/no-require-imports -- bundled asset
    player = createAudioPlayer(require('../../../assets/sounds/alert-tone.wav') as number);
    player.loop = true;
    player.volume = 1;
    player.play();
  } catch {
    // No audio (e.g. the audio session is held by a call): vibration and the screen remain.
    player = null;
  }
  const timer = setTimeout(stopAlertTone, MAX_TONE_MS);
  current = { player, timer };
}

export function stopAlertTone(): void {
  Vibration.cancel();
  if (!current) return;
  clearTimeout(current.timer);
  try {
    current.player?.pause();
    current.player?.remove();
  } catch {
    // already released
  }
  current = null;
}

export const isAlertTonePlaying = (): boolean => current !== null;
