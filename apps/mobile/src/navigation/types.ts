import type { NavigatorScreenParams } from '@react-navigation/native';
import type { ReportKind } from '@/api';
import type { AlertTier, Audience } from '@/features/push/pushPayload';

export type SafetyTopic = 'flood' | 'landslide' | 'earthquake' | 'fire' | 'road' | 'crime' | 'other';

export type TabParamList = {
  Home: undefined;
  Reports: undefined;
  Alerts: undefined;
  Safety: { topic?: SafetyTopic } | undefined;
  Profile: undefined;
};

export type ReportFlowParamList = {
  Category: undefined;
  Location: undefined;
  Picker: undefined;
  Details: undefined;
  Review: undefined;
};

export interface EmergencyWarningParams {
  /** An official alert: the screen loads its current state (updates, all-clear, expiry). */
  alertId?: string;
  tier?: AlertTier;
  /** The push that opened the screen, for a best-effort "opened" receipt. */
  deliveryId?: string;
  notificationId?: string;
  zoneId?: string;
  title?: string;
  body?: string;
  audience?: Audience;
  hazardType?: string;
}

export type RootStackParamList = {
  Onboarding: undefined;
  Login: undefined;
  Register: undefined;
  ForgotPassword: { identifier?: string } | undefined;
  ResetPassword: { identifier?: string } | undefined;
  Main: NavigatorScreenParams<TabParamList> | undefined;
  ReportFlow: { kind: ReportKind };
  ReportSuccess: { kind: ReportKind; id: string; caseNumber?: string; replayed: boolean };
  ReportDetail: { kind: ReportKind; id: string };
  EmergencyWarning: EmergencyWarningParams;
  EditProfile: undefined;
  ChangePassword: undefined;
};

declare global {
  // eslint-disable-next-line @typescript-eslint/no-namespace
  namespace ReactNavigation {
    // eslint-disable-next-line @typescript-eslint/no-empty-object-type
    interface RootParamList extends RootStackParamList {}
  }
}
