import { act, fireEvent, render, waitFor, within } from '@testing-library/react-native';
import Constants from 'expo-constants';
import * as WebBrowser from 'expo-web-browser';
import { useEffect, useState } from 'react';
import { AccessibilityInfo, AppState, Linking, Share, StyleSheet, Text } from 'react-native';
import { SafeAreaProvider } from 'react-native-safe-area-context';

import SettingsRoute from '@/app/(tabs)/(profile)/settings';
import BirthDateSettingsRoute from '@/app/(tabs)/(profile)/settings/birth-date';
import EasierToSeeSettingsRoute from '@/app/(tabs)/(profile)/settings/easier-to-see';
import UnitsSettingsRoute from '@/app/(tabs)/(profile)/settings/units';
import type {
  LanguagePreference,
  TemperatureUnitPreference,
  ThemePreference,
  WindSpeedUnitPreference,
} from '@/domain/preferences';
import { ProductAnalyticsProvider } from '@/features/analytics/application/product-analytics-provider';
import { NotificationApplicationProvider } from '@/features/notifications/application/notification-application-provider';
import { InMemoryFirstUseStore } from '@/features/analytics/data/in-memory-first-use-store';
import { RecordingProductAnalytics } from '@/features/analytics/data/recording-product-analytics';
import { useProfileApplication } from '@/features/profile/application/profile-context';
import type { DressStyle, Gender, StyleAesthetic } from '@/features/profile/domain/profile';
import { ProfileApplicationProvider } from '@/features/profile/application/profile-application-provider';
import type { LocalProfileRecord } from '@/features/profile/data/local-profile-record';
import { messages } from '@/localization/messages';
import { useLocalization } from '@/localization/use-messages';
import { darkSemanticColors, lightSemanticColors, typography } from '@/theme/theme';

jest.mock('@expo/ui/community/bottom-sheet', () => {
  const React = jest.requireActual('react') as typeof import('react');
  const { View } = jest.requireActual('react-native') as typeof import('react-native');
  return { BottomSheet: ({ children, index }: { children: React.ReactNode; index: number }) =>
    index >= 0 ? React.createElement(View, null, children) : null };
});

jest.mock('expo-constants', () => ({
  __esModule: true,
  default: { expoConfig: { version: '1.0.0' }, platform: { ios: { buildNumber: '5' } } },
}));

// These tests cover screens other than the account screens, so they stay independent of the account switch.
jest.mock('@/features/account/application/account-screens-flag', () => ({ ACCOUNT_SCREENS_ENABLED: false }));
const mockOpenTabRoot = jest.fn();
jest.mock('@/navigation/open-tab-root', () => ({ useOpenTabRoot: () => mockOpenTabRoot }));
jest.mock('expo-router', () => {
  const router = { back: jest.fn(), push: jest.fn() };
  return {
    router,
    Stack: { Screen: () => null },
    useFocusEffect: () => undefined,
    useRouter: () => router,
  };
});

const mockRouter = jest.requireMock('expo-router').router as {
  back: jest.Mock;
  push: jest.Mock;
};

jest.mock('@/infrastructure/sqlite/expo-sqlite-database', () => ({
  openKuyaraDatabase: async () => ({}),
  subscribeDatabaseWrites: () => () => undefined,
}));

jest.mock('@/infrastructure/sqlite/migrations', () => ({
  migrateDatabase: async () => undefined,
}));

let mockProfile = createProfile();
let mockUpdateFailure:
  | 'appearance'
  | 'dress-style'
  | 'gender'
  | 'language'
  | 'morning-sheet'
  | 'style-aesthetics'
  | 'temperature-unit'
  | null = null;
let mockStyleSaveCalls = 0;
let mockProfileLoadFailures = 0;
let mockStyleSaveBarrier: Promise<void> | null = null;

jest.mock('@/features/profile/data/sqlite-profile-local-data-source', () => ({
  SqliteProfileLocalDataSource: class {
    getOrCreateProfile = async () => {
      if (mockProfileLoadFailures > 0) {
        mockProfileLoadFailures -= 1;
        throw new Error('profile unavailable');
      }
      return mockProfile;
    };

    updateLanguagePreference = async (languagePreference: LanguagePreference) => {
      if (mockUpdateFailure === 'language') throw new Error('save failed');
      mockProfile = { ...mockProfile, languagePreference };
      return mockProfile;
    };

    updateThemePreference = async (themePreference: ThemePreference) => {
      if (mockUpdateFailure === 'appearance') throw new Error('save failed');
      mockProfile = { ...mockProfile, themePreference };
      return mockProfile;
    };

    updateTemperatureUnitPreference = async (temperatureUnitPreference: TemperatureUnitPreference) => {
      if (mockUpdateFailure === 'temperature-unit') throw new Error('save failed');
      mockProfile = { ...mockProfile, temperatureUnitPreference };
      return mockProfile;
    };

    updateWindSpeedUnitPreference = async (windSpeedUnitPreference: WindSpeedUnitPreference) => {
      mockProfile = { ...mockProfile, windSpeedUnitPreference };
      return mockProfile;
    };

    updateGender = async (gender: Gender) => {
      if (mockUpdateFailure === 'gender') throw new Error('save failed');
      mockProfile = { ...mockProfile, gender };
      return mockProfile;
    };

    updateDressStyle = async (dressStyle: DressStyle) => {
      if (mockUpdateFailure === 'dress-style') throw new Error('save failed');
      mockProfile = { ...mockProfile, dressStyle };
      return mockProfile;
    };

    updateStyleAesthetics = async (styleAesthetics: readonly StyleAesthetic[]) => {
      mockStyleSaveCalls += 1;
      if (mockStyleSaveBarrier) await mockStyleSaveBarrier;
      if (mockUpdateFailure === 'style-aesthetics') throw new Error('save failed');
      mockProfile = { ...mockProfile, styleAesthetics: JSON.stringify(styleAesthetics) };
      return mockProfile;
    };

    updateEasierToSee = async (enabled: boolean) => {
      mockProfile = { ...mockProfile, easierToSee: enabled ? 1 : 0 };
      return mockProfile;
    };

    updateDisplayName = async (displayName: string | null) => {
      mockProfile = { ...mockProfile, displayName };
      return mockProfile;
    };

    updateMorningSheetEnabled = async (enabled: boolean) => {
      if (mockUpdateFailure === 'morning-sheet') throw new Error('save failed');
      mockProfile = { ...mockProfile, morningSheetEnabled: enabled ? 1 : 0 };
      return mockProfile;
    };

    updateBirthDate = async (birthDate: string | null) =>
      (mockProfile = { ...mockProfile, birthDate });
  },
}));

const initialMetrics = {
  frame: { x: 0, y: 0, width: 390, height: 844 },
  insets: { top: 47, right: 0, bottom: 34, left: 0 },
};

afterEach(() => {
  mockUpdateFailure = null;
  mockStyleSaveCalls = 0;
  mockStyleSaveBarrier = null;
});

function createProfile(): LocalProfileRecord {
  return {
    id: 'profile-id',
    gender: 'woman',
    dressStyle: 'smart',
    birthDate: null,
    displayName: null,
    namePromptVersion: 0,
    languagePreference: 'en',
    themePreference: 'light',
    onboardingCompleted: 1,
    notificationsOptIn: 0,
    weatherAlertOfferShown: 0,
    morningBriefingOptIn: 0,
    morningSheetEnabled: 1,
    easierToSee: 0,
    styleAesthetics: '[]',
    analyticsConsent: 'undecided',
    createdAt: '2026-07-30T10:00:00.000Z',
    updatedAt: '2026-07-30T10:00:00.000Z',
    deletedAt: null,
  };
}

function MountedSettingsRoutes({
  onMount,
  permission = 'granted',
}: Readonly<{ onMount: () => void; permission?: 'granted' | 'denied' }>) {
  const [route, setRoute] = useState<'birth-date' | 'easier-to-see' | 'units' | 'settings'>('settings');

  useEffect(onMount, [onMount]);
  useEffect(() => {
    mockRouter.back.mockImplementation(() => setRoute('settings'));
    mockRouter.push.mockImplementation((path: string) => {
      if (path === '/settings/birth-date') {
        setRoute('birth-date');
      }
      if (path === '/settings/easier-to-see') {
        setRoute('easier-to-see');
      }
      if (path === '/settings/units') {
        setRoute('units');
      }
    });
  }, []);

  // The Settings root reads the OS notification permission so its Notifications row can
  // say Off while the stored opt-in is on, which is what this provider supplies here.
  return (
    <NotificationApplicationProvider
      gateway={permission === 'granted' ? notificationGateway : deniedNotificationGateway}
      notificationsOptIn
      persistOptIn={async () => undefined}
      weatherAlertScheduler={{ reschedule: async () => undefined }}>
      {route === 'birth-date'
        ? <BirthDateSettingsRoute />
        : route === 'easier-to-see' ? <EasierToSeeSettingsRoute />
          : route === 'units' ? <UnitsSettingsRoute /> : <SettingsRoute />}
    </NotificationApplicationProvider>
  );
}

const notificationGateway = {
  getPermissionState: async () => ({ kind: 'granted' }) as const,
  requestPermission: async () => ({ kind: 'granted' }) as const,
  openApplicationSettings: async () => undefined,
  cancelScheduledWeatherAlerts: async () => true,
  scheduleWeatherAlert: async () => true,
  subscribeToResponses: () => () => undefined,
};

const deniedNotificationGateway = {
  ...notificationGateway,
  getPermissionState: async () => ({ kind: 'denied', canRequestAgain: false }) as const,
};

// ADR 0030: the root list and the four preference pickers are native. These tests assert
// the strings and selected tags kuyara supplies, while the system owns row and menu chrome.
test('live preferences and support propagate localized behavior without remounting', async () => {
  mockProfile = { ...createProfile(), analyticsConsent: 'granted' };
  const onMount = jest.fn();
  const analytics = new RecordingProductAnalytics('granted');
  const openURL = jest.spyOn(Linking, 'openURL').mockResolvedValue(undefined);
  // Kuyara's own pages and the licence open over the app; the store review page leaves it.
  const openPage = jest.spyOn(WebBrowser, 'openBrowserAsync').mockResolvedValue({ type: WebBrowser.WebBrowserResultType.OPENED });
  const result = await render(
    <SafeAreaProvider initialMetrics={initialMetrics}>
      <ProfileApplicationProvider>
        <ProductAnalyticsProvider
          analytics={analytics}
          firstUseStore={new InMemoryFirstUseStore()}>
          <MountedSettingsRoutes onMount={onMount} />
        </ProductAnalyticsProvider>
      </ProfileApplicationProvider>
    </SafeAreaProvider>,
  );

  expect(await result.findByTestId('settings-language-row')).toBeOnTheScreen();
  expect(
    StyleSheet.flatten(result.getByTestId('settings-screen').props.style)
      .backgroundColor,
  ).toBe(lightSemanticColors.background);

  // Personal settings come first: Account (switched off in this suite) then Profile, then
  // Notifications, Appearance and Accessibility; Units is a row, no longer a group.
  const sections = result.getAllByTestId(/^(settings-(account|profile|notifications|appearance|units|accessibility|help|about)-group|expo-ui-section)$/);
  expect(sections.map((section) => section.props.testID)).toEqual([
    'settings-profile-group', 'settings-notifications-group', 'settings-appearance-group',
    'settings-accessibility-group', 'settings-help-group', 'settings-about-group', 'expo-ui-section',
  ]);
  expect(result.getAllByTestId('expo-ui-host')).toHaveLength(1);
  expect(result.getAllByTestId('expo-ui-list')).toHaveLength(1);
  expect(within(result.getByTestId('settings-appearance-group')).getByTestId('settings-theme-row')).toBeOnTheScreen();
  expect(within(result.getByTestId('settings-about-group')).getByTestId('settings-service-providers-row')).toBeOnTheScreen();
  expect(result.getByText(messages.en.settings.supportRow)).toBeOnTheScreen();
  await fireEvent.press(result.getByTestId('settings-support-row'));
  expect(openPage).toHaveBeenLastCalledWith('https://ubrn.github.io/kuyara/support?lang=en');
  const share = jest.spyOn(Share, 'share').mockResolvedValue({ action: Share.sharedAction, activityType: undefined });
  await fireEvent.press(result.getByTestId('settings-share-row'));
  expect(share).toHaveBeenLastCalledWith({
    message: messages.en.settings.shareText,
    url: 'https://apps.apple.com/app/kuyara/id6806664440',
  });
  await fireEvent.press(result.getByTestId('settings-rate-row'));
  expect(openURL).toHaveBeenLastCalledWith('https://apps.apple.com/app/kuyara/id6806664440?action=write-review');
  const ratingStars = result.getAllByTestId('expo-ui-image')
    .filter((image) => image.props.systemName === 'star.fill');
  expect(ratingStars).toHaveLength(5);
  expect(ratingStars.every((star) => star.props.modifiers.some(
    (modifier: { $type: string }) => modifier.$type === 'accessibilityHidden',
  ))).toBe(true);
  // O14 row anatomy A: the four Picker rows draw the same 28-point tile as every other row.
  for (const row of ['language', 'theme', 'gender', 'dress-style']) {
    expect(result.getByTestId(`settings-${row}-row-tile`).props.modifiers).toContainEqual(
      expect.objectContaining({ $type: 'background' }),
    );
  }
  // O11: the Service providers row carries the multicolour Worker mark; it waits for the
  // native row's first appearance and then plays once.
  const hidden = { includeHiddenElements: true };
  expect(within(result.getByTestId('settings-service-providers-row')).getByTestId('ai-sparkle-mark', hidden))
    .toBeTruthy();
  const appearing = result.container.queryAll((node) => Array.isArray(node.props.modifiers)
    && node.props.modifiers.some((modifier: { $type: string }) => modifier.$type === 'onAppear'));
  expect(appearing.length).toBeGreaterThan(0);
  await fireEvent.press(result.getByTestId('settings-licence-row'));
  expect(openPage).toHaveBeenLastCalledWith('https://polyformproject.org/licenses/noncommercial/1.0.0');
  expect(within(result.getByTestId('settings-profile-group')).getByTestId('settings-gender-row')).toBeOnTheScreen();
  expect(within(result.getByTestId('settings-profile-group')).getByTestId('settings-dress-style-row')).toBeOnTheScreen();
  expect(within(result.getByTestId('settings-profile-group')).getByTestId('settings-birth-date-row')).toBeOnTheScreen();
  expect(within(result.getByTestId('settings-language-row')).getByTestId('expo-ui-picker').props.selection).toBe('en');
  expect(within(result.getByTestId('settings-theme-row')).getByTestId('expo-ui-picker').props.selection).toBe('light');
  expect(within(result.getByTestId('settings-gender-row')).getByTestId('expo-ui-picker').props.selection).toBe('woman');
  expect(within(result.getByTestId('settings-dress-style-row')).getByTestId('expo-ui-picker').props.selection).toBe('smart');
  expect(result.getByText(messages.en.preferences.genderWoman)).toBeOnTheScreen();
  expect(result.getByText(messages.en.preferences.dressStyleSmart)).toBeOnTheScreen();
  expect(result.getByText(messages.en.onboarding.birthDateNotSet)).toBeOnTheScreen();
  expect(result.getByTestId('settings-style-preferences-row')).toBeOnTheScreen();
  await fireEvent.press(result.getByTestId('settings-style-preferences-row'));
  await fireEvent.press(result.getByTestId('settings-style-option-classic'));
  await fireEvent.press(result.getByTestId('settings-style-option-minimal'));
  await fireEvent.press(result.getByTestId('settings-style-done'));
  await waitFor(() => expect(mockProfile.styleAesthetics).toBe('["classic","minimal"]'));
  // One switch for both day questions, named for both.
  expect(result.getByTestId('settings-morning-question-row-toggle'))
    .toHaveProp('accessibilityLabel', 'Morning and evening questions');
  await fireEvent(result.getByTestId('settings-morning-question-row-toggle'), 'valueChange', false);
  await waitFor(() => expect(mockProfile.morningSheetEnabled).toBe(0));
  expect(result.getByRole('header', { name: messages.en.settings.profileHeading })).toHaveStyle({
    color: lightSemanticColors.textSecondary,
    fontSize: typography.bodyStrong.fontSize,
  });
  expect(result.getAllByTestId('expo-ui-icon').length).toBeGreaterThanOrEqual(5);
  expect(result.getByTestId('settings-brand-name')).toHaveStyle({
    color: lightSemanticColors.brandPrimary,
    fontSize: typography.display.fontSize,
  });
  expect(result.getByTestId('settings-brand-name').props).toMatchObject({
    adjustsFontSizeToFit: true,
    numberOfLines: 1,
  });
  expect(within(result.getByTestId('expo-ui-section')).getByText('Version 1.0.0 (5)')).toHaveStyle({
    color: lightSemanticColors.textSecondary,
    fontSize: typography.caption.fontSize,
    textAlign: 'center',
    fontVariant: ['tabular-nums'],
  });
  expect(result.getByText(messages.en.preferences.languageEnglish)).toBeOnTheScreen();
  await fireEvent(within(result.getByTestId('settings-language-row')).getByTestId('expo-ui-picker'), 'selectionChange', 'en');
  // Choosing the language already in force changes nothing and reports nothing; only the
  // style and morning-question changes above have been captured.
  expect(analytics.names()).toEqual(['setting_changed', 'setting_changed']);

  await fireEvent(within(result.getByTestId('settings-language-row')).getByTestId('expo-ui-picker'), 'selectionChange', 'tr');
  await waitFor(() => {
    expect(within(result.getByTestId('settings-language-row')).getByTestId('expo-ui-picker').props.selection).toBe('tr');
  });
  expect(mockProfile.languagePreference).toBe('tr');
  expect(await result.findByText(messages.tr.preferences.languageTurkish)).toBeOnTheScreen();
  expect(result.getByText(messages.tr.settings.supportRow)).toBeOnTheScreen();
  await fireEvent.press(result.getByTestId('settings-support-row'));
  expect(openPage).toHaveBeenLastCalledWith('https://ubrn.github.io/kuyara/tr/support?lang=tr');
  expect(result.getByText('Sürüm 1.0.0 (5)')).toBeOnTheScreen();

  expect(result.getByText(messages.tr.preferences.themeLight)).toBeOnTheScreen();
  await fireEvent(within(result.getByTestId('settings-theme-row')).getByTestId('expo-ui-picker'), 'selectionChange', 'dark');

  await waitFor(() => {
    expect(
      StyleSheet.flatten(result.getByTestId('settings-screen').props.style)
        .backgroundColor,
    ).toBe(darkSemanticColors.background);
  });
  expect(onMount).toHaveBeenCalledTimes(1);

  await waitFor(() => expect(analytics.names()).toEqual([
    'setting_changed',
    'setting_changed',
    'setting_changed',
    'feature_used_first_time',
    'setting_changed',
    'feature_used_first_time',
  ]));
  expect(analytics.captures.map((capture) => capture.properties)).toEqual([
    { schema_version: 6, setting_name: 'style_aesthetics' },
    { schema_version: 6, setting_name: 'morning_sheet_enabled', new_value: false },
    { schema_version: 6, setting_name: 'language', new_value: 'tr' },
    { schema_version: 6, feature_name: 'language_override' },
    { schema_version: 6, setting_name: 'appearance_theme', new_value: 'dark' },
    { schema_version: 6, feature_name: 'appearance_override' },
  ]);
  openURL.mockRestore();
  openPage.mockRestore();
});

// The Units row sits in Appearance between Language and Theme and reads the units in force,
// what System resolves to on this device. Its own screen holds the two choices, which start
// at System, store each choice on the device profile, and reach every surface through the
// localization provider. Each choice reports `setting_changed` once with its closed value.
test('the Units row opens the unit choices, which store and reach the units every screen reads', async () => {
  mockProfile = createProfile();
  const analytics = new RecordingProductAnalytics('granted');
  function UnitProbe() {
    const { temperatureUnit, windSpeedUnit } = useLocalization();
    return <Text testID="unit-probe">{`${temperatureUnit} ${windSpeedUnit}`}</Text>;
  }
  const result = await render(
    <SafeAreaProvider initialMetrics={initialMetrics}>
      <ProfileApplicationProvider>
        <ProductAnalyticsProvider analytics={analytics} firstUseStore={new InMemoryFirstUseStore()}>
          <MountedSettingsRoutes onMount={() => undefined} />
          <UnitProbe />
        </ProductAnalyticsProvider>
      </ProfileApplicationProvider>
    </SafeAreaProvider>,
  );

  const appearance = await result.findByTestId('settings-appearance-group');
  const rowsOf = (group: ReturnType<typeof result.getByTestId>) =>
    within(group).getAllByTestId(/^settings-[a-z-]+-row$/).map((row) => row.props.testID);
  expect(rowsOf(appearance)).toEqual(['settings-language-row', 'settings-units-row', 'settings-theme-row']);
  expect(within(appearance).getByText('Units')).toBeOnTheScreen();
  expect(within(appearance).getByText('°C, km/h')).toBeOnTheScreen();
  expect(result.queryByTestId('settings-temperature-unit-row')).toBeNull();
  expect(result.getByTestId('unit-probe')).toHaveTextContent('celsius kilometresPerHour');

  mockRouter.push.mockClear();
  await fireEvent.press(result.getByTestId('settings-units-row'));
  expect(mockRouter.push).toHaveBeenCalledWith('/settings/units');
  expect(await result.findByTestId('settings-units')).toBeOnTheScreen();
  expect(result.getByText(messages.en.settings.units.footer)).toBeOnTheScreen();
  for (const row of ['temperature-unit', 'wind-speed-unit']) {
    expect(result.getByTestId(`settings-${row}-row-tile`).props.modifiers).toContainEqual(
      expect.objectContaining({ $type: 'background' }),
    );
  }
  const picker = (row: string) => within(result.getByTestId(`settings-${row}-row`)).getByTestId('expo-ui-picker');
  // The row reads "<label>, <value>"; the menu offers the choices in their stored order.
  const optionLabels = (row: string) => [result.getByTestId(`settings-${row}-row`).props.accessibilityLabel,
    ...picker(row).props.options.map((option: { label: string }) => option.label)];
  expect(picker('temperature-unit').props.selection).toBe('system');
  expect(picker('wind-speed-unit').props.selection).toBe('system');
  expect(optionLabels('temperature-unit')).toEqual(['Temperature, System', 'System', '°C', '°F']);
  expect(optionLabels('wind-speed-unit')).toEqual(['Wind speed, System', 'System', 'km/h', 'mph']);

  await fireEvent(picker('temperature-unit'), 'selectionChange', 'fahrenheit');
  await waitFor(() => expect(result.getByTestId('unit-probe')).toHaveTextContent('fahrenheit kilometresPerHour'));
  expect(mockProfile.temperatureUnitPreference).toBe('fahrenheit');
  await fireEvent(picker('wind-speed-unit'), 'selectionChange', 'mph');
  await waitFor(() => expect(result.getByTestId('unit-probe')).toHaveTextContent('fahrenheit milesPerHour'));
  expect(mockProfile.windSpeedUnitPreference).toBe('mph');
  expect(picker('temperature-unit').props.selection).toBe('fahrenheit');
  expect(picker('wind-speed-unit').props.selection).toBe('mph');

  await act(async () => { mockRouter.back(); });
  expect(within(await result.findByTestId('settings-appearance-group')).getByText('°F, mph')).toBeOnTheScreen();
  await fireEvent(picker('language'), 'selectionChange', 'tr');
  await waitFor(() => expect(within(result.getByTestId('settings-appearance-group')).getByText('°F, mil/sa'))
    .toBeOnTheScreen());

  await fireEvent.press(result.getByTestId('settings-units-row'));
  expect(await result.findByText(messages.tr.settings.units.footer)).toBeOnTheScreen();
  expect(optionLabels('wind-speed-unit')).toEqual(['Rüzgâr hızı, mil/sa', 'Sistem', 'km/sa', 'mil/sa']);
  expect(optionLabels('temperature-unit')).toEqual(['Sıcaklık, °F', 'Sistem', '°C', '°F']);
  await fireEvent(picker('temperature-unit'), 'selectionChange', 'system');
  await waitFor(() => expect(result.getByTestId('unit-probe')).toHaveTextContent('celsius milesPerHour'));
  expect(analytics.captures.map((capture) => capture.properties)).toEqual([
    { schema_version: 6, setting_name: 'temperature_unit', new_value: 'fahrenheit' },
    { schema_version: 6, setting_name: 'wind_speed_unit', new_value: 'mph' },
    { schema_version: 6, setting_name: 'language', new_value: 'tr' },
    { schema_version: 6, setting_name: 'temperature_unit', new_value: 'system' },
  ]);
});

// The day questions are a Today sheet, not a notification, so their switch sits under the
// Notifications row with a footer saying so, and it works whatever the OS permission is.
test('the morning question switch sits under Notifications and never waits on the permission', async () => {
  mockProfile = createProfile();
  const analytics = new RecordingProductAnalytics('granted');
  const result = await render(
    <SafeAreaProvider initialMetrics={initialMetrics}>
      <ProfileApplicationProvider>
        <ProductAnalyticsProvider analytics={analytics} firstUseStore={new InMemoryFirstUseStore()}>
          <MountedSettingsRoutes onMount={() => undefined} permission="denied" />
        </ProductAnalyticsProvider>
      </ProfileApplicationProvider>
    </SafeAreaProvider>,
  );

  const notifications = await result.findByTestId('settings-notifications-group');
  const toggle = within(notifications).getByTestId('settings-morning-question-row-toggle');
  expect(toggle.props.value).toBe(true);
  expect(toggle.props.disabled).toBe(false);
  expect(within(notifications).getByText(messages.en.settings.morningQuestionFooter)).toBeOnTheScreen();
  expect(within(result.getByTestId('settings-profile-group')).queryByTestId('settings-morning-question-row-toggle'))
    .toBeNull();

  await fireEvent(toggle, 'valueChange', false);
  await waitFor(() => expect(mockProfile.morningSheetEnabled).toBe(0));
  expect(analytics.captures.map((capture) => capture.properties)).toEqual([
    { schema_version: 6, setting_name: 'morning_sheet_enabled', new_value: false },
  ]);
});

test('morning sheet, style and name changes report setting_changed and never the style or name', async () => {
  mockProfile = createProfile();
  const analytics = new RecordingProductAnalytics('granted');
  const result = await render(
    <SafeAreaProvider initialMetrics={initialMetrics}>
      <ProfileApplicationProvider>
        <ProductAnalyticsProvider analytics={analytics} firstUseStore={new InMemoryFirstUseStore()}>
          <MountedSettingsRoutes onMount={() => undefined} />
        </ProductAnalyticsProvider>
      </ProfileApplicationProvider>
    </SafeAreaProvider>,
  );

  await fireEvent(await result.findByTestId('settings-morning-question-row-toggle'), 'valueChange', false);
  await waitFor(() => expect(mockProfile.morningSheetEnabled).toBe(0));

  await fireEvent.press(result.getByTestId('settings-style-preferences-row'));
  await fireEvent.press(result.getByTestId('settings-style-option-classic'));
  await fireEvent.press(result.getByTestId('settings-style-done'));
  await waitFor(() => expect(mockProfile.styleAesthetics).toBe('["classic"]'));

  await fireEvent.press(result.getByTestId('settings-name-row'));
  await fireEvent.changeText(await result.findByTestId('name-edit-input'), 'Deniz');
  await fireEvent.press(result.getByTestId('name-sheet-done'));
  await waitFor(() => expect(mockProfile.displayName).toBe('Deniz'));

  await waitFor(() => expect(analytics.captures).toHaveLength(3));
  expect(analytics.captures.map((capture) => capture.properties)).toEqual([
    { schema_version: 6, setting_name: 'morning_sheet_enabled', new_value: false },
    { schema_version: 6, setting_name: 'style_aesthetics' },
    { schema_version: 6, setting_name: 'display_name' },
  ]);
  expect(JSON.stringify(analytics.captures)).not.toMatch(/classic|Deniz/);
});

test('saving the same styles or the same name again reports nothing', async () => {
  mockProfile = { ...createProfile(), displayName: 'Deniz', styleAesthetics: '["classic","minimal"]' };
  const analytics = new RecordingProductAnalytics('granted');
  const result = await render(
    <SafeAreaProvider initialMetrics={initialMetrics}>
      <ProfileApplicationProvider>
        <ProductAnalyticsProvider analytics={analytics} firstUseStore={new InMemoryFirstUseStore()}>
          <MountedSettingsRoutes onMount={() => undefined} />
        </ProductAnalyticsProvider>
      </ProfileApplicationProvider>
    </SafeAreaProvider>,
  );

  // Off and on again lands on the same two styles in the other order.
  await fireEvent.press(await result.findByTestId('settings-style-preferences-row'));
  await fireEvent.press(result.getByTestId('settings-style-option-classic'));
  await fireEvent.press(result.getByTestId('settings-style-option-classic'));
  await fireEvent.press(result.getByTestId('settings-style-done'));
  await waitFor(() => expect(result.queryByTestId('settings-style-done')).toBeNull());

  await fireEvent.press(result.getByTestId('settings-name-row'));
  await fireEvent.changeText(await result.findByTestId('name-edit-input'), 'Deniz');
  await fireEvent.press(result.getByTestId('name-sheet-done'));
  await waitFor(() => expect(result.queryByTestId('name-sheet-done')).toBeNull());
  expect(analytics.captures).toEqual([]);

  // A different set does report.
  await fireEvent.press(result.getByTestId('settings-style-preferences-row'));
  await fireEvent.press(result.getByTestId('settings-style-option-sporty'));
  await fireEvent.press(result.getByTestId('settings-style-done'));
  await waitFor(() => expect(analytics.captures).toHaveLength(1));
  expect(analytics.captures[0].properties).toEqual({ schema_version: 6, setting_name: 'style_aesthetics' });
});

// A start that failed while iOS had the app in the background retries once when it returns.
test('a bootstrap failure retries once when the app returns to the foreground', async () => {
  mockProfile = createProfile();
  mockProfileLoadFailures = 1;
  const consoleError = jest.spyOn(console, 'error').mockImplementation(() => undefined);
  const onChange: ((state: string) => void)[] = [];
  const subscription = jest.spyOn(AppState, 'addEventListener').mockImplementation((event, listener) => {
    if (event === 'change') onChange.push(listener as (state: string) => void);
    return { remove: jest.fn() };
  });
  const previousState = AppState.currentState;
  AppState.currentState = 'background';
  function Status() {
    return <Text testID="profile-status">{useProfileApplication().state.status}</Text>;
  }
  try {
    const view = await render(<ProfileApplicationProvider><Status /></ProfileApplicationProvider>);
    await waitFor(() => expect(view.getByTestId('profile-status')).toHaveTextContent('error'));
    await act(async () => { onChange.forEach((listener) => listener('inactive')); });
    expect(view.getByTestId('profile-status')).toHaveTextContent('error');
    await act(async () => { onChange.forEach((listener) => listener('active')); });
    await waitFor(() => expect(view.getByTestId('profile-status')).toHaveTextContent('ready'));
    view.unmount();
  } finally {
    AppState.currentState = previousState;
    // The preset's mock has no implementation once restored, and later providers subscribe.
    subscription.mockImplementation(() => ({ remove: jest.fn() }) as never);
    consoleError.mockRestore();
    mockProfileLoadFailures = 0;
  }
});

test('a quick double tap on a Settings row opens its screen once', async () => {
  const result = await render(
    <SafeAreaProvider initialMetrics={initialMetrics}>
      <ProfileApplicationProvider>
        <ProductAnalyticsProvider
          analytics={new RecordingProductAnalytics('undecided')}
          firstUseStore={new InMemoryFirstUseStore()}>
          <MountedSettingsRoutes onMount={() => undefined} />
        </ProductAnalyticsProvider>
      </ProfileApplicationProvider>
    </SafeAreaProvider>,
  );
  mockRouter.push.mockClear();

  const row = await result.findByTestId('settings-service-providers-row');
  await fireEvent.press(row);
  await fireEvent.press(row);
  expect(mockRouter.push).toHaveBeenCalledTimes(1);
  expect(mockRouter.push).toHaveBeenCalledWith('/settings/service-providers');
});

test('Privacy row is a door while analytics consent is unanswered', async () => {
  mockProfile = { ...createProfile(), analyticsConsent: 'undecided' };
  const result = await render(
    <SafeAreaProvider initialMetrics={initialMetrics}>
      <ProfileApplicationProvider>
        <ProductAnalyticsProvider
          analytics={new RecordingProductAnalytics('undecided')}
          firstUseStore={new InMemoryFirstUseStore()}>
          <MountedSettingsRoutes onMount={() => undefined} />
        </ProductAnalyticsProvider>
      </ProfileApplicationProvider>
    </SafeAreaProvider>,
  );

  expect(await result.findByTestId('settings-privacy-row')).toBeOnTheScreen();
  expect(within(result.getByTestId('settings-about-group')).getByTestId('settings-privacy-row')).toBeOnTheScreen();
  expect(result.queryByTestId('settings-privacy-row-value-stacked')).not.toBeOnTheScreen();
  expect(result.getByText(messages.en.analytics.privacyTitle)).toBeOnTheScreen();
});

test('personal preferences keep their order and birth date can be cleared to null', async () => {
  mockProfile = { ...createProfile(), birthDate: '1994-03-14' };
  const analytics = new RecordingProductAnalytics();
  const result = await render(
    <SafeAreaProvider initialMetrics={initialMetrics}>
      <ProfileApplicationProvider>
        <ProductAnalyticsProvider
          analytics={analytics}
          firstUseStore={new InMemoryFirstUseStore()}>
          <MountedSettingsRoutes onMount={() => undefined} />
        </ProductAnalyticsProvider>
      </ProfileApplicationProvider>
    </SafeAreaProvider>,
  );

  await result.findByTestId('settings-gender-row');
  // The app's one English tag is en-GB (localeTag), so the day comes before the month.
  expect(result.getByText('14 March 1994')).toBeOnTheScreen();
  expect(within(result.getByTestId('settings-gender-row')).getByTestId('expo-ui-picker').props.options).toEqual([
    { label: messages.en.preferences.genderWoman, value: 'woman' },
    { label: messages.en.preferences.genderMan, value: 'man' },
  ]);
  await fireEvent(within(result.getByTestId('settings-gender-row')).getByTestId('expo-ui-picker'), 'selectionChange', 'man');
  expect(await result.findByText(messages.en.preferences.genderMan)).toBeOnTheScreen();

  expect(within(result.getByTestId('settings-dress-style-row')).getByTestId('expo-ui-picker').props.options).toEqual([
    { label: messages.en.preferences.dressStyleCasual, value: 'casual' },
    { label: messages.en.preferences.dressStyleSmart, value: 'smart' },
    { label: messages.en.preferences.dressStyleFormal, value: 'formal' },
  ]);
  await fireEvent(within(result.getByTestId('settings-dress-style-row')).getByTestId('expo-ui-picker'), 'selectionChange', 'formal');
  expect(await result.findByText(messages.en.preferences.dressStyleFormal)).toBeOnTheScreen();

  await fireEvent.press(result.getByTestId('settings-birth-date-row'));
  expect(await result.findByTestId('settings-birth-date')).toBeOnTheScreen();
  await fireEvent.press(result.getByTestId('settings-birth-date-clear'));
  await waitFor(() => expect(mockProfile.birthDate).toBeNull());

  // Neither `gender` nor `birth_date` is an allowed analytics property value (taxonomy
  // 5.9), so both events carry `setting_name` only; `dress_style` carries the value chosen.
  await waitFor(() => expect(analytics.names()).toEqual([
    'setting_changed',
    'setting_changed',
    'setting_changed',
  ]));
  expect(analytics.captures.map((capture) => capture.properties)).toEqual([
    { schema_version: 6, setting_name: 'gender' },
    { schema_version: 6, setting_name: 'dress_style', new_value: 'formal' },
    { schema_version: 6, setting_name: 'birth_date' },
  ]);
});

test('preference save errors replace the footer for the affected Settings group', async () => {
  mockProfile = createProfile();
  const announce = jest.spyOn(AccessibilityInfo, 'announceForAccessibility').mockImplementation(() => undefined);
  announce.mockClear();
  const result = await render(
    <SafeAreaProvider initialMetrics={initialMetrics}>
      <ProfileApplicationProvider>
        <ProductAnalyticsProvider
          analytics={new RecordingProductAnalytics()}
          firstUseStore={new InMemoryFirstUseStore()}>
          <MountedSettingsRoutes onMount={() => undefined} />
        </ProductAnalyticsProvider>
      </ProfileApplicationProvider>
    </SafeAreaProvider>,
  );

  await result.findByTestId('settings-language-row');
  mockUpdateFailure = 'appearance';
  await fireEvent(within(result.getByTestId('settings-theme-row')).getByTestId('expo-ui-picker'), 'selectionChange', 'dark');

  await waitFor(() => {
    expect(within(result.getByTestId('settings-appearance-group'))
      .getByText(messages.en.settings.saveError)).toBeOnTheScreen();
  });
  expect(within(result.getByTestId('settings-profile-group'))
    .queryByText(messages.en.settings.saveError)).toBeNull();
  expect(within(result.getByTestId('settings-theme-row')).getByTestId('expo-ui-picker').props.selection).toBe('light');
  // The footer changes silently for VoiceOver, so the failure is spoken as well.
  expect(announce).toHaveBeenCalledTimes(1);
  expect(announce).toHaveBeenLastCalledWith(messages.en.settings.saveError);

  mockUpdateFailure = 'gender';
  await fireEvent(within(result.getByTestId('settings-gender-row')).getByTestId('expo-ui-picker'), 'selectionChange', 'man');

  await waitFor(() => {
    expect(within(result.getByTestId('settings-profile-group'))
      .getByText(messages.en.settings.saveError)).toBeOnTheScreen();
  });
  expect(within(result.getByTestId('settings-appearance-group'))
    .queryByText(messages.en.settings.saveError)).toBeNull();
  expect(within(result.getByTestId('settings-gender-row')).getByTestId('expo-ui-picker').props.selection).toBe('woman');
  expect(announce).toHaveBeenCalledTimes(2);
  announce.mockRestore();
});

test('a failed unit save replaces the Units footer and is spoken', async () => {
  mockProfile = createProfile();
  const announce = jest.spyOn(AccessibilityInfo, 'announceForAccessibility').mockImplementation(() => undefined);
  announce.mockClear();
  const result = await render(
    <SafeAreaProvider initialMetrics={initialMetrics}>
      <ProfileApplicationProvider>
        <ProductAnalyticsProvider
          analytics={new RecordingProductAnalytics()}
          firstUseStore={new InMemoryFirstUseStore()}>
          <MountedSettingsRoutes onMount={() => undefined} />
        </ProductAnalyticsProvider>
      </ProfileApplicationProvider>
    </SafeAreaProvider>,
  );

  await fireEvent.press(await result.findByTestId('settings-units-row'));
  const units = await result.findByTestId('settings-units-group');
  expect(within(units).getByText(messages.en.settings.units.footer)).toBeOnTheScreen();
  mockUpdateFailure = 'temperature-unit';
  await fireEvent(
    within(result.getByTestId('settings-temperature-unit-row')).getByTestId('expo-ui-picker'),
    'selectionChange',
    'fahrenheit',
  );

  await waitFor(() => {
    expect(within(result.getByTestId('settings-units-group'))
      .getByText(messages.en.settings.saveError)).toBeOnTheScreen();
  });
  expect(within(result.getByTestId('settings-units-group'))
    .queryByText(messages.en.settings.units.footer)).toBeNull();
  expect(within(result.getByTestId('settings-temperature-unit-row')).getByTestId('expo-ui-picker').props.selection)
    .toBe('system');
  expect(announce).toHaveBeenCalledTimes(1);
  expect(announce).toHaveBeenLastCalledWith(messages.en.settings.saveError);
  announce.mockRestore();
});

test('a failed morning question save replaces the Notifications footer and is spoken', async () => {
  mockProfile = createProfile();
  const announce = jest.spyOn(AccessibilityInfo, 'announceForAccessibility').mockImplementation(() => undefined);
  announce.mockClear();
  const result = await render(
    <SafeAreaProvider initialMetrics={initialMetrics}>
      <ProfileApplicationProvider>
        <ProductAnalyticsProvider
          analytics={new RecordingProductAnalytics()}
          firstUseStore={new InMemoryFirstUseStore()}>
          <MountedSettingsRoutes onMount={() => undefined} />
        </ProductAnalyticsProvider>
      </ProfileApplicationProvider>
    </SafeAreaProvider>,
  );

  const notifications = await result.findByTestId('settings-notifications-group');
  expect(within(notifications).getByText(messages.en.settings.morningQuestionFooter)).toBeOnTheScreen();
  mockUpdateFailure = 'morning-sheet';
  await fireEvent(within(notifications).getByTestId('settings-morning-question-row-toggle'), 'valueChange', false);

  await waitFor(() => {
    expect(within(result.getByTestId('settings-notifications-group'))
      .getByText(messages.en.settings.saveError)).toBeOnTheScreen();
  });
  expect(within(result.getByTestId('settings-notifications-group'))
    .queryByText(messages.en.settings.morningQuestionFooter)).toBeNull();
  expect(within(result.getByTestId('settings-profile-group'))
    .queryByText(messages.en.settings.saveError)).toBeNull();
  expect(mockProfile.morningSheetEnabled).toBe(1);
  expect(announce).toHaveBeenCalledTimes(1);
  expect(announce).toHaveBeenLastCalledWith(messages.en.settings.saveError);
  announce.mockRestore();
});

test('a failed style save keeps the sheet open with the chosen styles and says so', async () => {
  mockProfile = createProfile();
  const announce = jest.spyOn(AccessibilityInfo, 'announceForAccessibility');
  const result = await render(
    <SafeAreaProvider initialMetrics={initialMetrics}>
      <ProfileApplicationProvider>
        <ProductAnalyticsProvider
          analytics={new RecordingProductAnalytics()}
          firstUseStore={new InMemoryFirstUseStore()}>
          <MountedSettingsRoutes onMount={() => undefined} />
        </ProductAnalyticsProvider>
      </ProfileApplicationProvider>
    </SafeAreaProvider>,
  );

  await fireEvent.press(await result.findByTestId('settings-style-preferences-row'));
  await fireEvent.press(result.getByTestId('settings-style-option-classic'));
  await fireEvent.press(result.getByTestId('settings-style-option-sporty'));
  mockUpdateFailure = 'style-aesthetics';
  await fireEvent.press(result.getByTestId('settings-style-done'));

  await waitFor(() => {
    expect(result.getByTestId('settings-style-save-error'))
      .toHaveTextContent(messages.en.settings.saveError);
  });
  expect(announce).toHaveBeenCalledWith(messages.en.settings.saveError);
  expect(result.getByTestId('settings-style-option-classic').props.accessibilityState.checked).toBe(true);
  expect(result.getByTestId('settings-style-option-sporty').props.accessibilityState.checked).toBe(true);
  expect(mockProfile.styleAesthetics).toBe(createProfile().styleAesthetics);
  expect(within(result.getByTestId('settings-profile-group'))
    .queryByText(messages.en.settings.saveError)).toBeNull();

  mockUpdateFailure = null;
  await fireEvent.press(result.getByTestId('settings-style-done'));
  await waitFor(() => expect(mockProfile.styleAesthetics).toBe('["classic","sporty"]'));
  await waitFor(() => expect(result.queryByTestId('settings-style-done')).toBeNull());
  announce.mockRestore();
});

test('two immediate Done presses while aesthetics save is pending make one update call', async () => {
  mockProfile = createProfile();
  let release!: () => void;
  mockStyleSaveBarrier = new Promise<void>((resolve) => { release = resolve; });
  const result = await render(
    <SafeAreaProvider initialMetrics={initialMetrics}>
      <ProfileApplicationProvider>
        <ProductAnalyticsProvider
          analytics={new RecordingProductAnalytics()}
          firstUseStore={new InMemoryFirstUseStore()}>
          <MountedSettingsRoutes onMount={() => undefined} />
        </ProductAnalyticsProvider>
      </ProfileApplicationProvider>
    </SafeAreaProvider>,
  );
  await fireEvent.press(await result.findByTestId('settings-style-preferences-row'));
  const done = result.getByTestId('settings-style-done');
  await act(async () => {
    fireEvent.press(done);
    fireEvent.press(done);
  });
  expect(mockStyleSaveCalls).toBe(1);
  await act(async () => { release(); });
});

test('version templates omit an unavailable build without leaving empty parentheses', () => {
  expect(messages.en.settings.versionLine('1.0.0', null)).toBe('Version 1.0.0');
  expect(messages.tr.settings.versionLine('1.0.0')).toBe('Sürüm 1.0.0');
});

test('the version line stays the last root element when no version is configured', async () => {
  const expoConfig = Constants.expoConfig;
  Constants.expoConfig = null;
  const result = await render(
    <SafeAreaProvider initialMetrics={initialMetrics}>
      <ProfileApplicationProvider>
        <ProductAnalyticsProvider
          analytics={new RecordingProductAnalytics()}
          firstUseStore={new InMemoryFirstUseStore()}>
          <MountedSettingsRoutes onMount={() => undefined} />
        </ProductAnalyticsProvider>
      </ProfileApplicationProvider>
    </SafeAreaProvider>,
  );

  expect(await result.findByTestId('settings-language-row')).toBeOnTheScreen();
  expect(within(result.getByTestId('expo-ui-section')).getByText(messages.en.settings.developmentBuild))
    .toBeOnTheScreen();
  Constants.expoConfig = expoConfig;
});

// O13: the Accessibility group sits right under Appearance with one "Easier to see" row. Its
// page holds the preview card and the one switch, and the switch is stored through the
// profile application and read back by every surface through the theme provider.
test.each(['en', 'tr'] as const)('%s Easier to see opens its page, persists the switch and reads back On', async (language) => {
  mockProfile = { ...createProfile(), languagePreference: language };
  const copy = messages[language].settings;
  const result = await render(
    <SafeAreaProvider initialMetrics={initialMetrics}>
      <ProfileApplicationProvider>
        <ProductAnalyticsProvider
          analytics={new RecordingProductAnalytics('undecided')}
          firstUseStore={new InMemoryFirstUseStore()}>
          <MountedSettingsRoutes onMount={() => undefined} />
        </ProductAnalyticsProvider>
      </ProfileApplicationProvider>
    </SafeAreaProvider>,
  );

  const group = await result.findByTestId('settings-accessibility-group');
  expect(within(group).getByText(copy.accessibilityHeading)).toBeOnTheScreen();
  expect(within(group).getByText(copy.easierToSee.title)).toBeOnTheScreen();
  expect(within(group).getByText(copy.easierToSee.off)).toBeOnTheScreen();
  expect(within(group).getAllByRole('button')).toHaveLength(1);

  await fireEvent.press(result.getByTestId('settings-easier-to-see-row'));
  expect(mockRouter.push).toHaveBeenLastCalledWith('/settings/easier-to-see');
  expect(await result.findByTestId('settings-easier-to-see')).toBeOnTheScreen();
  expect(result.getByText(copy.easierToSee.previewHeading)).toBeOnTheScreen();
  expect(result.getByText(copy.easierToSee.footer)).toBeOnTheScreen();
  expect(result.getByTestId('settings-easier-to-see-preview')).toHaveProp('accessibilityLabel', copy.easierToSee.previewLabelOff);
  const toggle = result.getByTestId('settings-easier-to-see-toggle-row-toggle');
  expect(toggle.props.value).toBe(false);
  expect(toggle).toHaveProp('accessibilityLabel', copy.easierToSee.title);

  await fireEvent(toggle, 'valueChange', true);
  await waitFor(() => expect(mockProfile.easierToSee).toBe(1));
  await waitFor(() => expect(result.getByTestId('settings-easier-to-see-toggle-row-toggle').props.value).toBe(true));
  expect(result.getByTestId('settings-easier-to-see-preview')).toHaveProp('accessibilityLabel', copy.easierToSee.previewLabelOn);

  await act(async () => { mockRouter.back(); });
  expect(within(await result.findByTestId('settings-accessibility-group')).getByText(copy.easierToSee.on)).toBeOnTheScreen();
});
