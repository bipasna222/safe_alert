import { StyleSheet, View } from 'react-native';
import MapView, { Marker } from 'react-native-maps';
import { radius } from '@/theme';
import type { LatLng } from '@/utils/geo';
import { IncidentPin, ReporterDot } from './markers';

/** Small, non-interactive map of an incident point (and optionally the reporter's position). */
export function PointPreviewMap({ incident, reporter, label, height = 180 }: { incident: LatLng; reporter?: LatLng | null; label: string; height?: number }) {
  return (
    <View style={[styles.wrap, { height }]} accessible accessibilityLabel={label} accessibilityRole="image">
      <MapView
        style={StyleSheet.absoluteFill}
        initialRegion={{ ...incident, latitudeDelta: 0.008, longitudeDelta: 0.008 }}
        scrollEnabled={false}
        zoomEnabled={false}
        rotateEnabled={false}
        pitchEnabled={false}
        toolbarEnabled={false}
        liteMode
        importantForAccessibility="no-hide-descendants"
      >
        {reporter ? (
          <Marker coordinate={reporter} anchor={{ x: 0.5, y: 0.5 }} tracksViewChanges={false}>
            <ReporterDot />
          </Marker>
        ) : null}
        <Marker coordinate={incident} anchor={{ x: 0.5, y: 1 }} tracksViewChanges={false}>
          <IncidentPin size={36} />
        </Marker>
      </MapView>
    </View>
  );
}

const styles = StyleSheet.create({
  wrap: { borderRadius: radius.md, overflow: 'hidden' },
});
