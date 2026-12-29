import { useEffect, useRef, useState } from 'react';
import { StyleSheet, View } from 'react-native';
import MapView, { Marker, type Region } from 'react-native-maps';
import { useT } from '@/i18n';
import { spacing } from '@/theme';
import { formatCoordinates, type LatLng } from '@/utils/geo';
import { AppText } from '../AppText';
import { IncidentPin, ReporterDot } from './markers';

export interface IncidentMapPickerProps {
  /** Where the camera starts (and where the pin is). */
  initial: LatLng;
  /** The reporter's own position, drawn as a separate blue dot. */
  reporter?: LatLng | null;
  /** Called whenever the map stops moving, with the point under the centre pin. */
  onChange: (point: LatLng) => void;
  /** Bump to move the camera programmatically (recentre / nudge). */
  target?: { point: LatLng; seq: number } | null;
  /** `city` when nothing is known yet, so the person can find their area first. */
  zoom?: 'street' | 'city';
}

const DELTA = 0.005; // ≈ 500 m across: street level
const CITY_DELTA = 0.12;

/**
 * Fixed centre pin: the person moves the MAP, the pin stays put. That is easier to aim with a
 * finger than dragging a marker (the finger hides the marker) and works identically on both
 * platforms.
 */
export function IncidentMapPicker({ initial, reporter, onChange, target, zoom = 'street' }: IncidentMapPickerProps) {
  const t = useT();
  const map = useRef<MapView>(null);
  const [center, setCenter] = useState<LatLng>(initial);

  useEffect(() => {
    if (!target) return;
    map.current?.animateToRegion({ ...target.point, latitudeDelta: DELTA, longitudeDelta: DELTA }, 300);
  }, [target]);

  const handleRegion = (region: Region) => {
    const point = { latitude: region.latitude, longitude: region.longitude };
    setCenter(point);
    onChange(point);
  };

  return (
    <View style={styles.container}>
      <MapView
        ref={map}
        testID="incident-map"
        style={StyleSheet.absoluteFill}
        initialRegion={{ ...initial, latitudeDelta: zoom === 'city' ? CITY_DELTA : DELTA, longitudeDelta: zoom === 'city' ? CITY_DELTA : DELTA }}
        onRegionChangeComplete={handleRegion}
        showsUserLocation={false}
        showsMyLocationButton={false}
        toolbarEnabled={false}
        rotateEnabled={false}
        pitchEnabled={false}
        accessibilityLabel={t('report.picker.mapLabel')}
      >
        {reporter ? (
          <Marker coordinate={reporter} anchor={{ x: 0.5, y: 0.5 }} tracksViewChanges={false} title={t('report.location.yourPosition')}>
            <ReporterDot />
          </Marker>
        ) : null}
      </MapView>
      {/* The pin's tip sits exactly on the map centre. */}
      <View pointerEvents="none" style={styles.pinWrap} importantForAccessibility="no-hide-descendants">
        <IncidentPin />
      </View>
      <View pointerEvents="none" style={styles.coords}>
        <AppText variant="caption" style={styles.coordsText} accessibilityLiveRegion="polite">
          {t('report.picker.pinAt', { coordinates: formatCoordinates(center) })}
        </AppText>
      </View>
    </View>
  );
}

const PIN = 44;
const styles = StyleSheet.create({
  container: { flex: 1, overflow: 'hidden' },
  pinWrap: { position: 'absolute', left: '50%', top: '50%', marginLeft: -PIN / 2, marginTop: -PIN + 4 },
  coords: { position: 'absolute', bottom: spacing.sm, left: spacing.sm, backgroundColor: 'rgba(255,255,255,0.92)', borderRadius: 6, paddingHorizontal: spacing.sm, paddingVertical: 2 },
  coordsText: { color: '#101828' },
});
