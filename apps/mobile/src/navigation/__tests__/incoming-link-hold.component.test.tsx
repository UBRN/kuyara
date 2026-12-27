import { act, cleanup, fireEvent, screen } from '@testing-library/react-native';
import { router } from 'expo-router';
import { Text } from 'react-native';

import AnalyticsConsentRoute from '@/app/analytics-consent';
import OnboardingRoute from '@/app/onboarding';
import { deliverLink, openLink, reopen } from '@/navigation/__tests__/app-route-tree';
import { useOpenTabRoot } from '@/navigation/open-tab-root';

jest.mock('@/features/analytics/application/analytics-consent-trigger', () => ({
  useAnalyticsConsentTrigger: () => ({
    matchesConsentPresentation: () => true,
    clearConsentPresentation: () => {},
    answeringPresentation: null,
    answerConsentPresentation: async () => {},
  }),
}));
jest.mock('@/features/analytics/application/use-analytics-consent', () => ({
  useAnalyticsConsent: () => ({ consent: 'undecided' }),
}));
jest.mock('@/features/analytics/application/use-screen-viewed', () => ({ useScreenViewed: () => {} }));
jest.mock('@/features/analytics/presentation/analytics-consent-screen', () => ({
  AnalyticsConsentScreen: () => {
    const { Text: ScreenText } = jest.requireActual<typeof import('react-native')>('react-native');
    return <ScreenText>consent question</ScreenText>;
  },
}));

jest.mock('@/features/profile/application/profile-context', () => ({
  useProfileApplication: () => ({
    completeOnboarding: async () => {},
    state: { status: 'ready', profile: { onboardingCompleted: false } },
  }),
}));
jest.mock('@/features/recommendation/application/recommendation-application-context', () => ({
  useRecommendationApplication: () => ({}),
}));
jest.mock('@/features/analytics/data/launch-visibility', () => ({
  launchVisibility: { markUntimed: () => {} },
}));
jest.mock('@/features/weather/presentation/location-selection-controls', () => ({
  LocationSelectionControls: () => null,
}));
jest.mock('@/features/profile/presentation/onboarding-screen', () => ({
  // A step and an answer held by the screen itself, as setup holds them until it finishes.
  OnboardingScreen: () => {
    const { useState } = jest.requireActual<typeof import('react')>('react');
    const { Text: ScreenText, TextInput } = jest.requireActual<typeof import('react-native')>('react-native');
    const [step, setStep] = useState(1);
    const [name, setName] = useState('');
    return (
      <>
        <ScreenText onPress={() => setStep(step + 1)}>{`setup step ${step}`}</ScreenText>
        <TextInput testID="setup-name" value={name} onChangeText={setName} />
      </>
    );
  },
}));

const stackedScreens = (app: Awaited<ReturnType<typeof openLink>>) =>
  app.getRouterState()?.routes[0]?.state?.routes.map(({ name }) => name);

// ADR 0033 section 3: accept and decline are the only ways past the consent question.
test.each([
  'kuyara:///profile',
  'kuyara:///wardrobe/new?phrase=etek',
])('%s leaves the consent sheet in front', async (url) => {
  const app = await openLink('/', { routes: { 'analytics-consent': AnalyticsConsentRoute } });
  await act(async () => router.push({ pathname: '/analytics-consent', params: { presentation: 'one' } }));
  const before = stackedScreens(app);

  await deliverLink(url);

  expect(stackedScreens(app)).toEqual(before);
  expect(screen).toHavePathname('/analytics-consent');
});

test('a link opens its page once the consent sheet is answered', async () => {
  await openLink('/', { routes: { 'analytics-consent': AnalyticsConsentRoute } });
  await act(async () => router.push({ pathname: '/analytics-consent', params: { presentation: 'one' } }));
  await act(async () => router.back());

  await deliverLink('kuyara:///profile');

  expect(screen).toHavePathname('/profile');
});

// A tapped notification opens Today's root, over the sheet when it is up.
test('links work again once a tapped notification has put Today over the consent sheet', async () => {
  let tapNotification = () => {};
  function Today() {
    const openTabRoot = useOpenTabRoot();
    tapNotification = () => openTabRoot('/');
    return <Text>today</Text>;
  }
  await openLink('/', { routes: { '(tabs)/(today)/index': Today, 'analytics-consent': AnalyticsConsentRoute } });
  await act(async () => router.push({ pathname: '/analytics-consent', params: { presentation: 'one' } }));
  await act(async () => tapNotification());
  expect(screen).toHavePathname('/');

  await deliverLink('kuyara:///profile');

  expect(screen).toHavePathname('/profile');
});

// iOS keeps the last link, and a router built again in this process reads it.
test('a dropped link does not open later in a router built again', async () => {
  await openLink('/', { routes: { 'analytics-consent': AnalyticsConsentRoute } });
  await act(async () => router.push({ pathname: '/analytics-consent', params: { presentation: 'one' } }));
  await deliverLink('kuyara:///wardrobe/new?phrase=etek');
  await cleanup();

  await reopen();

  expect(screen).toHavePathname('/');
});

// A second setup screen over the first one starts again at step 1, without the answers.
test.each([
  'kuyara:///',
  'kuyara:///profile',
  'kuyara:///wardrobe/new?phrase=etek',
])('%s leaves unfinished setup as it is', async (url) => {
  const app = await openLink('/', { setupFinished: false, routes: { onboarding: OnboardingRoute } });
  expect(stackedScreens(app)).toEqual(['onboarding']);
  await fireEvent.press(screen.getByText('setup step 1'));
  await fireEvent.changeText(screen.getByTestId('setup-name'), 'Deniz');

  await deliverLink(url);

  expect(stackedScreens(app)).toEqual(['onboarding']);
  expect(screen.getByText('setup step 2')).toBeOnTheScreen();
  expect(screen.getByTestId('setup-name').props.value).toBe('Deniz');
});
