import { StyleSheet, View } from 'react-native';
import { useTheme } from '@/theme';
import { Icon } from '../Icon';

/** The reporter's own position: blue dot (matches the legend). */
export function ReporterDot() {
  return (
    <View style={styles.dotHalo}>
      <View style={styles.dot} />
    </View>
  );
}

/** The incident location: red pin whose tip marks the exact point. */
export function IncidentPin({ size = 44 }: { size?: number }) {
  const { colors } = useTheme();
  return <Icon name="location-sharp" size={size} color={colors.danger} />;
}

const styles = StyleSheet.create({
  dotHalo: { width: 26, height: 26, borderRadius: 13, backgroundColor: 'rgba(29, 112, 214, 0.25)', alignItems: 'center', justifyContent: 'center' },
  dot: { width: 14, height: 14, borderRadius: 7, backgroundColor: '#1D70D6', borderWidth: 2, borderColor: '#FFFFFF' },
});
