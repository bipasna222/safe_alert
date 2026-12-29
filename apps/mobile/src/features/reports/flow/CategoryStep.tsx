import type { NativeStackScreenProps } from '@react-navigation/native-stack';
import { StyleSheet, View } from 'react-native';
import { AppText, Banner, Button, Screen, SelectableCard, StepHeader, callNumber } from '@/components';
import { PRIMARY_EMERGENCY_NUMBER } from '@/config/emergency';
import { useT } from '@/i18n';
import type { ReportFlowParamList } from '@/navigation/types';
import { spacing } from '@/theme';
import { optionsFor } from '../categories';
import { useReportFlow } from '../ReportFlowProvider';

type Props = NativeStackScreenProps<ReportFlowParamList, 'Category'>;

export function CategoryStep({ navigation }: Props) {
  const t = useT();
  const { draft, dispatch } = useReportFlow();
  const options = optionsFor(draft.kind);

  return (
    <Screen
      testID="report-category-step"
      footer={
        <Button
          label={t('common.next')}
          onPress={() => navigation.navigate('Location')}
          disabled={!draft.categoryId}
          testID="category-next"
        />
      }
    >
      <StepHeader current={1} total={4} label={t('report.steps.category')} />
      <Banner
        tone="danger"
        icon="call"
        message={t('report.safetyFirst', { number: PRIMARY_EMERGENCY_NUMBER })}
        action={{ label: t('common.call', { number: PRIMARY_EMERGENCY_NUMBER }), onPress: () => void callNumber(PRIMARY_EMERGENCY_NUMBER, t) }}
      />
      <View>
        <AppText variant="title">{t('report.category.heading')}</AppText>
        <AppText color="textMuted">{t(draft.kind === 'disaster' ? 'report.category.disasterHint' : 'report.category.policeHint')}</AppText>
      </View>
      <View accessibilityRole="radiogroup" accessibilityLabel={t('report.category.heading')} style={styles.options}>
        {options.map((option) => (
          <SelectableCard
            key={option.id}
            testID={`category-${option.id}`}
            title={t(option.labelKey)}
            description={t(option.descriptionKey)}
            icon={option.icon}
            selected={draft.categoryId === option.id}
            onPress={() => dispatch({ type: 'setCategory', categoryId: option.id })}
          />
        ))}
      </View>
    </Screen>
  );
}

const styles = StyleSheet.create({ options: { gap: spacing.sm } });
