import { router, Tabs, useLocalSearchParams, type Href } from 'expo-router';
import { renderRouter } from 'expo-router/testing-library';
import { act, cleanup, screen } from '@testing-library/react-native';
import type { PropsWithChildren } from 'react';
import { Text } from 'react-native';
import ExpoLinking from '../../../../node_modules/expo-linking/build/ExpoLinking';

import * as profileStackLayout from '@/app/(tabs)/(profile)/_layout';
import * as nativeIntent from '@/app/+native-intent';
import WardrobeNewRoute from '@/app/(tabs)/(profile)/wardrobe/new';
import { WARDROBE_NAME_MAX_LENGTH } from '@/features/wardrobe/domain/wardrobe-name';
import { LocalizationContext } from '@/localization/localization-context';
import { messages } from '@/localization/messages';
import { lightTheme } from '@/theme/theme';
import { KuyaraThemeContext } from '@/theme/theme-context';

jest.mock('@/features/wardrobe/application/use-visible-closet-categories', () => ({
  useVisibleClosetCategories: () =>
    jest.requireActual('@/features/catalog/domain/garment-taxonomy').structuralCategories,
}));

// The real add route and link intake under the real router, with a stand-in form that shows the
// phrase it was handed and the arrival number still left in the route.
jest.mock('@/features/wardrobe/presentation/wardrobe-item-routes', () => {
  const { Text: MockText } = jest.requireActual<typeof import('react-native')>('react-native');
  const { useLocalSearchParams: useParams } = jest.requireActual<typeof import('expo-router')>('expo-router');
  return {
    WardrobeNewItemRoute: ({ initialPhrase, initialPhraseArrival }: {
      initialPhrase?: string;
      initialPhraseArrival?: number;
    }) => {
      const { arrival } = useParams<{ arrival?: string }>();
      return (
        <>
          <MockText>{`Form ${initialPhrase ?? '-'} route ${arrival ?? '-'}`}</MockText>
          <MockText>{`Arrival ${initialPhraseArrival ?? '-'}`}</MockText>
        </>
      );
    },
  };
});

function Providers({ children }: PropsWithChildren) {
  return (
    <LocalizationContext.Provider value={{ language: 'en', messages: messages.en, hour12: false }}>
      <KuyaraThemeContext.Provider value={lightTheme}>{children}</KuyaraThemeContext.Provider>
    </LocalizationContext.Provider>
  );
}

function Closet() {
  const { category } = useLocalSearchParams<{ category?: string }>();
  return <Text>{`Closet ${category ?? '-'}`}</Text>;
}

// Without a url the router reads the launch link the system keeps, as it does on a phone.
async function renderNew(initialUrl: string | null) {
  await renderRouter(
    {
      '+native-intent': nativeIntent,
      '(tabs)/_layout': () => <Tabs><Tabs.Screen name="(profile)" /></Tabs>,
      '(tabs)/(profile)/_layout': profileStackLayout,
      '(tabs)/(profile)/profile': () => <Text>Profile root</Text>,
      '(tabs)/(profile)/wardrobe/index': Closet,
      '(tabs)/(profile)/wardrobe/new': WardrobeNewRoute,
      '(tabs)/(profile)/wardrobe/[id]': Closet,
    },
    { initialUrl: initialUrl as string, wrapper: Providers },
  );
}

// A link that reaches the running app passes the same intake before the router.
async function openWhileRunning(path: string) {
  await act(async () => router.navigate(nativeIntent.redirectSystemPath({ path, initial: false }) as Href));
}

it('the add route hands its phrase to the form once and drops it from the route', async () => {
  await renderNew('/wardrobe/new?phrase=lacivert%20keten%20g%C3%B6mlek');

  expect(await screen.findByText('Form lacivert keten gömlek route -')).toBeOnTheScreen();
});

it('the add route without a phrase hands the form none', async () => {
  await renderNew('/wardrobe/new?category=top');

  expect(screen.getByText('Form - route -')).toBeOnTheScreen();
});

it('the add route hands the form no phrase when the link repeats it', async () => {
  await renderNew('/wardrobe/new?phrase=gomlek&phrase=kazak');

  expect(await screen.findByText('Form - route -')).toBeOnTheScreen();
});

it('the add route hands the form a phrase cut to the longest name the form takes', async () => {
  await renderNew(`/wardrobe/new?phrase=${'a'.repeat(300)}%20gomlek`);

  expect(await screen.findByText(`Form ${'a'.repeat(WARDROBE_NAME_MAX_LENGTH)} route -`)).toBeOnTheScreen();
});

it('a second phrase that reaches the open add route reaches the form too', async () => {
  await renderNew('/wardrobe/new?phrase=gomlek');
  expect(await screen.findByText('Form gomlek route -')).toBeOnTheScreen();

  await openWhileRunning('/wardrobe/new?phrase=kazak');

  expect(await screen.findByText('Form kazak route -')).toBeOnTheScreen();
});

it('the same phrase reaching the open add route again counts as a new arrival', async () => {
  await renderNew('/wardrobe/new?phrase=gomlek');
  const first = (await screen.findByText(/^Arrival \d+$/)).props.children;

  await openWhileRunning('/wardrobe/new?phrase=gomlek');

  expect((await screen.findByText(/^Arrival \d+$/)).props.children).not.toBe(first);
  expect(screen.getByText('Form gomlek route -')).toBeOnTheScreen();
});

it('a phrase the form took is gone: the add route opened later by hand starts empty', async () => {
  await renderNew('/wardrobe/new?phrase=gomlek');
  expect(await screen.findByText('Form gomlek route -')).toBeOnTheScreen();
  await act(async () => router.back());

  await act(async () => router.push('/wardrobe/new'));
  expect(await screen.findByText('Form - route -')).toBeOnTheScreen();
});

it('a phrase the form took is not read again when the router is rebuilt in the same process', async () => {
  let launchLink: string | null = 'kuyara:///wardrobe/new?phrase=gomlek';
  jest.spyOn(ExpoLinking, 'getLinkingURL').mockImplementation(() => launchLink);
  ExpoLinking.clearInitialURL = () => { launchLink = null; };
  await renderNew(null);
  expect(await screen.findByText('Form gomlek route -')).toBeOnTheScreen();
  await cleanup();

  await renderNew(null);

  expect(screen.queryByText(/gomlek/)).toBeNull();
  expect(launchLink).toBeNull();
});
