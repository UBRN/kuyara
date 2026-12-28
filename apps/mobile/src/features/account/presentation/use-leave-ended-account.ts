import { router, useFocusEffect } from 'expo-router';
import { useCallback } from 'react';

import { useAccountScreens } from '@/features/account/application/account-screens-context';

/**
 * Sign-out and deletion leave the ended account's screens for Settings, where the one-time line
 * follows; the deletion result itself shows on the app-wide sheet the tab layout hosts. Each
 * account route stays mounted behind other tabs, so the return waits for focus rather than
 * pulling a person on Today or Weather into Settings. Returns whether the route shows content.
 */
export function useLeaveEndedAccount() {
  const { session } = useAccountScreens().snapshot;
  const signedOut = session.kind === 'signedOut' && !session.restoring;
  useFocusEffect(useCallback(() => {
    if (signedOut) router.dismissTo('/settings');
  }, [signedOut]));
  return session.kind === 'signedIn';
}
