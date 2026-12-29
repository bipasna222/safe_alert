// Expo config plugin: Android notification icon + accent colour for Firebase Cloud Messaging.
// Expo removed the `notification` app-config field that used to create these resources;
// @react-native-firebase/messaging's plugin only adds the manifest entries that point at them
// (@drawable/notification_icon, @color/notification_icon_color).
const { copyFileSync, mkdirSync } = require('node:fs');
const { join, resolve } = require('node:path');
const { AndroidConfig, withAndroidColors, withDangerousMod } = require('expo/config-plugins');

module.exports = function withNotificationIcon(config, { icon, color }) {
  config = withDangerousMod(config, [
    'android',
    (mod) => {
      const drawable = join(mod.modRequest.platformProjectRoot, 'app/src/main/res/drawable');
      mkdirSync(drawable, { recursive: true });
      copyFileSync(resolve(mod.modRequest.projectRoot, icon), join(drawable, 'notification_icon.png'));
      return mod;
    },
  ]);
  return withAndroidColors(config, (mod) => {
    mod.modResults = AndroidConfig.Colors.assignColorValue(mod.modResults, { name: 'notification_icon_color', value: color });
    return mod;
  });
};
