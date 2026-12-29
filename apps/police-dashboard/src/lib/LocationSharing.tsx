import { useQuery, useQueryClient } from '@tanstack/react-query';
import { createContext, useCallback, useContext, useMemo, useState, type ReactNode } from 'react';
import { officers as officersApi } from '../api/endpoints';
import type { Officer } from '../api/types';
import { useAuth } from '../auth/AuthContext';
import { useLocationSharing, type SharingState } from './useLocationSharing';

const KEY = 'safealert.police.shareLocation';

interface Value {
  duty: Officer | undefined;
  dutyQuery: ReturnType<typeof useQuery<Officer>>;
  /** The officer's own choice to share (consent); sharing happens only while this AND on duty. */
  share: boolean;
  setShare: (on: boolean) => void;
  state: SharingState;
  lastSentAt: number | null;
  accuracy: number | null;
}
const Ctx = createContext<Value | null>(null);

/**
 * Keeps an officer's location sharing running on every page of the app (an officer en route has
 * the case page open, not the assignments page). Mounted once inside the signed-in layout; only
 * field officers ever share. The choice lasts for this browser tab's session only.
 */
export function LocationSharingProvider({ children }: { children: ReactNode }) {
  const { can, user } = useAuth();
  const client = useQueryClient();
  const isOfficer = can('police_case:field_update');
  const dutyQuery = useQuery({ queryKey: ['me', 'duty'], queryFn: () => officersApi.myDuty(), enabled: isOfficer });
  const [share, setShareState] = useState(() => sessionStorage.getItem(KEY) === `on:${user?.id ?? ''}`);
  const setShare = useCallback((on: boolean) => {
    setShareState(on);
    sessionStorage.setItem(KEY, on ? `on:${user?.id ?? ''}` : 'off');
  }, [user?.id]);
  const onDuty = dutyQuery.data?.dutyStatus === 'on_duty';
  const sharing = useLocationSharing(isOfficer && share && onDuty, async (location) => {
    client.setQueryData(['me', 'duty'], await officersApi.setDuty('on_duty', location));
  });
  const value = useMemo<Value>(() => ({ duty: dutyQuery.data, dutyQuery, share, setShare, ...sharing }), [dutyQuery, share, setShare, sharing]);
  return <Ctx.Provider value={value}>{children}</Ctx.Provider>;
}

export function useSharing(): Value {
  const v = useContext(Ctx);
  if (!v) throw new Error('useSharing must be used inside LocationSharingProvider');
  return v;
}
