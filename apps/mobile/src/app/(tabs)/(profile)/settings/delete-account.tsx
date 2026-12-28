import { Redirect, Stack } from 'expo-router';

import { ACCOUNT_SCREENS_ENABLED } from '@/features/account/application/account-screens-flag';
import { DeleteAccountScreen } from '@/features/account/presentation/delete-account-screen';
import { useAccountHarness } from '@/features/account/presentation/use-account-harness';
import { useLeaveEndedAccount } from '@/features/account/presentation/use-leave-ended-account';
import { useScreenViewed } from '@/features/analytics/application/use-screen-viewed';
import { useMessages } from '@/localization/use-messages';

export default function DeleteAccountRoute() {
  return ACCOUNT_SCREENS_ENABLED ? <DeleteAccountRouteContent /> : <Redirect href="/settings" />;
}

// Deletion finishes with this page focused, so it returns to Settings itself.
function DeleteAccountRouteContent() {
  useAccountHarness();
  const signedIn = useLeaveEndedAccount();
  useScreenViewed('settings_delete_account', signedIn);
  const messages = useMessages();
  return (
    <>
      <Stack.Screen
        options={{
          headerBackTitle: messages.account.account.title,
          headerShown: true,
          headerTitle: messages.account.deletion.title,
        }}
      />
      <DeleteAccountScreen />
    </>
  );
}
