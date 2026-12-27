import { act, screen } from '@testing-library/react-native';
import { router } from 'expo-router';

import AnalyticsConsentRoute from '@/app/analytics-consent';
import { deliverLink, openLink } from '@/navigation/__tests__/app-route-tree';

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
