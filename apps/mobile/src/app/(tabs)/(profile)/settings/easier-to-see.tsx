import { Stack } from 'expo-router';

import { useScreenViewed } from '@/features/analytics/application/use-screen-viewed';
import { useProfileApplication } from '@/features/profile/application/profile-context';
import { EasierToSeeScreen } from '@/features/profile/presentation/easier-to-see-screen';
import { useMessages } from '@/localization/use-messages';

// No setting_changed event: the setting's name is not in the reviewed taxonomy (ADR 0023).
export default function EasierToSeeSettingsRoute() {
  useScreenViewed('settings_easier_to_see');
  const messages = useMessages();
  const { state, updateEasierToSee } = useProfileApplication();

  if (state.status !== 'ready') return null;

  return (
    <>
      <Stack.Screen
        options={{
          headerShown: true,
          headerTitle: messages.settings.easierToSee.title,
        }}
      />
      <EasierToSeeScreen
        enabled={state.profile.easierToSee === true}
        isSaving={state.isSaving}
        onChange={(enabled) => updateEasierToSee?.(enabled) ?? Promise.resolve()}
      />
    </>
  );
}
