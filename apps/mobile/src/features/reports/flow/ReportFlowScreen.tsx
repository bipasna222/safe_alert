import { createNativeStackNavigator, type NativeStackScreenProps } from '@react-navigation/native-stack';
import { useEffect, useRef } from 'react';
import { Alert, Pressable } from 'react-native';
import { Icon } from '@/components';
import { useT } from '@/i18n';
import type { ReportFlowParamList, RootStackParamList } from '@/navigation/types';
import { MIN_TOUCH, useTheme } from '@/theme';
import type { ReportDraft } from '../draft';
import { ReportFlowProvider, useReportFlow } from '../ReportFlowProvider';
import { CategoryStep } from './CategoryStep';
import { DetailsStep } from './DetailsStep';
import { LocationStep } from './LocationStep';
import { PickerScreen } from './PickerScreen';
import { ReviewStep } from './ReviewStep';

const Stack = createNativeStackNavigator<ReportFlowParamList>();

type Props = NativeStackScreenProps<RootStackParamList, 'ReportFlow'>;

export const isDraftDirty = (draft: ReportDraft): boolean =>
  Boolean(draft.categoryId || draft.incident || draft.description.trim() || draft.address.trim() || draft.evidence.length > 0);

/** Asks before throwing away a half-written report (back button, close button, gesture). */
function DiscardGuard({ navigation }: { navigation: Props['navigation'] }) {
  const t = useT();
  const { draft, isExitAllowed } = useReportFlow();
  const dirty = useRef(false);
  dirty.current = isDraftDirty(draft);

  useEffect(
    () =>
      navigation.addListener('beforeRemove', (event) => {
        if (!dirty.current || isExitAllowed()) return;
        event.preventDefault();
        Alert.alert(t('report.review.discardTitle'), t('report.review.discardBody'), [
          { text: t('report.review.keep'), style: 'cancel' },
          { text: t('report.review.discard'), style: 'destructive', onPress: () => navigation.dispatch(event.data.action) },
        ]);
      }),
    [navigation, isExitAllowed, t],
  );
  return null;
}

/** One report, start to finish. Its steps share the draft held by ReportFlowProvider. */
export function ReportFlowScreen({ route, navigation }: Props) {
  const t = useT();
  const { colors } = useTheme();
  const { kind } = route.params;
  const title = t(kind === 'disaster' ? 'report.disaster.title' : 'report.police.title');

  return (
    <ReportFlowProvider kind={kind}>
      <DiscardGuard navigation={navigation} />
      <Stack.Navigator
        screenOptions={{
          title,
          headerTintColor: colors.primary,
          headerStyle: { backgroundColor: colors.surface },
          headerTitleStyle: { color: colors.text },
          headerBackButtonDisplayMode: 'minimal',
          headerRight: () => (
            <Pressable
              testID="report-flow-close"
              onPress={() => navigation.goBack()}
              accessibilityRole="button"
              accessibilityLabel={t('common.close')}
              hitSlop={8}
              style={{ minWidth: MIN_TOUCH, minHeight: MIN_TOUCH, alignItems: 'center', justifyContent: 'center' }}
            >
              <Icon name="close" size={26} color={colors.text} />
            </Pressable>
          ),
        }}
      >
        <Stack.Screen name="Category" component={CategoryStep} />
        <Stack.Screen name="Location" component={LocationStep} />
        <Stack.Screen name="Picker" component={PickerScreen} options={{ title: t('report.picker.title') }} />
        <Stack.Screen name="Details" component={DetailsStep} />
        <Stack.Screen name="Review" component={ReviewStep} />
      </Stack.Navigator>
    </ReportFlowProvider>
  );
}
