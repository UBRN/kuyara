import { Redirect, Stack } from 'expo-router';

import { useSinglePush } from '@/components/ui/use-single-push';
import { ACCOUNT_SCREENS_ENABLED } from '@/features/account/application/account-screens-flag';
import { AccountScreen } from '@/features/account/presentation/account-screen';
import { useAccountHarness } from '@/features/account/presentation/use-account-harness';
import { useLeaveEndedAccount } from '@/features/account/presentation/use-leave-ended-account';
import { useScreenViewed } from '@/features/analytics/application/use-screen-viewed';
import { useMessages } from '@/localization/use-messages';

export default function AccountRoute() {
  return ACCOUNT_SCREENS_ENABLED ? <AccountRouteContent /> : <Redirect href="/settings" />;
}

function AccountRouteContent() {
  useAccountHarness();
  const signedIn = useLeaveEndedAccount();
  useScreenViewed('settings_account', signedIn);
  const messages = useMessages();
  const push = useSinglePush();

  return (
    <>
      <Stack.Screen
        options={{
          headerBackTitle: messages.settings.title,
          headerShown: true,
          headerTitle: messages.account.account.title,
        }}
      />
      <AccountScreen onOpenDelete={() => push('/settings/delete-account')} />
    </>
  );
}
