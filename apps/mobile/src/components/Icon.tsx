import Ionicons from '@expo/vector-icons/Ionicons';
import type { ComponentProps } from 'react';

export type IconName = ComponentProps<typeof Ionicons>['name'];

/** Decorative by default: icons sit next to text that already says the same thing. */
export function Icon({ name, size = 22, color, label }: { name: IconName; size?: number; color: string; label?: string }) {
  return (
    <Ionicons
      name={name}
      size={size}
      color={color}
      accessible={Boolean(label)}
      accessibilityLabel={label}
      importantForAccessibility={label ? 'yes' : 'no-hide-descendants'}
      accessibilityElementsHidden={!label}
    />
  );
}
