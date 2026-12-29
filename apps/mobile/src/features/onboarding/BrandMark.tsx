import { StyleSheet, View } from 'react-native';
import { Icon } from '@/components';

/** The app mark: a shield with a check mark, on the brand blue (same as assets/icon.png). */
export function BrandMark({ size = 88 }: { size?: number }) {
  return (
    <View style={[styles.mark, { width: size, height: size, borderRadius: size * 0.28 }]} importantForAccessibility="no-hide-descendants">
      <Icon name="shield-checkmark" size={size * 0.62} color="#FFFFFF" />
    </View>
  );
}

const styles = StyleSheet.create({
  mark: { backgroundColor: '#0B3B66', alignItems: 'center', justifyContent: 'center' },
});
