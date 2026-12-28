import { act, fireEvent, isHiddenFromAccessibility, render, waitFor, within } from '@testing-library/react-native';
import { SymbolView } from 'expo-symbols';
import { AccessibilityInfo, Animated, AppState, Dimensions, Platform, processColor, ScrollView, StyleSheet } from 'react-native';
import * as Reanimated from 'react-native-reanimated';
import { SafeAreaProvider } from 'react-native-safe-area-context';

import { garmentRolesBySlot } from '@/garment-art/garment-palette';
import { garmentSilhouetteIds } from '@/garment-art/garment-silhouette-map';
import { silhouettes } from '@/garment-art/silhouettes';
import { failureCategories } from '@/domain/failure-category';
import {
  accessoryFreeTodayScreenState,
  aiAssistedTodayScreenState,
  coldTodayScreenState,
  firstOutfitId,
  todayOutfitId,
  todayScreenState,
  todayWardrobeItems,
} from '@/features/today/__tests__/fixtures';
import { unavailableTodayState, type TodayScreenState } from '@/features/today/model';
import { wornOutfitFrom, type WornOutfit, type WornPieceColors } from '@/features/recommendation/domain/outfit-history';
import type { OutfitWornState } from '@/features/today/application/outfit-detail-state';
import {
  RecommendationApplicationContext,
  type RecommendationApplicationValue,
} from '@/features/recommendation/application/recommendation-application-context';
import { OutfitDetailScreen } from '@/features/today/presentation/outfit-detail-screen';
import {
  createTodayPresentation,
} from '@/features/today/presentation/today-presentation';
import { PLACEHOLDER_REST } from '@/features/today/presentation/garment-board-skeleton';
import { TodayScreen, type TodayAlertOffer } from '@/features/today/presentation/today-screen';
import {
  WeatherApplicationContext,
  type WeatherApplicationValue,
} from '@/features/weather/application/weather-application-context';
import type { ActiveLocation, HourlyWeather } from '@/features/weather/domain/weather';
import { WardrobeApplicationContext } from '@/features/wardrobe/application/wardrobe-application-context';
import { closetColorOptions } from '@/features/wardrobe/domain/closet-color-options';
import type { WardrobeItem } from '@/features/wardrobe/domain/wardrobe-item';
import { LocalizationContext } from '@/localization/localization-context';
import { messages, type SupportedLanguage } from '@/localization/messages';
import {
  darkTheme,
  layout,
  lightTheme,
  plateTheme,
  radii,
  spacing,
  typography,
  type KuyaraTheme,
} from '@/theme/theme';
import { EasierToSeeContext, SystemVisibilityContext } from '@/theme/easier-to-see';
import { KuyaraThemeContext } from '@/theme/theme-context';
import { TourTargetRegistry } from '@/features/walkthrough/application/tour-target-registry';
import { TourTargetsContext, WalkthroughContext } from '@/features/walkthrough/application/walkthrough-context';
import { garmentColorFamiliesBySlot, garmentSwatchesBySlot, layoutGarmentBoard, measureGarmentBoardHeight } from '@/garment-art';
import { garmentShadowRule } from '@/garment-art/compose-garment-board';
import { shiftOklchLightness } from '@/theme/color-oklch';
import { AMBIENT_PULSE_FLOOR } from '@/components/ui/use-ambient-pulse';
import { haptics } from '@/components/ui/haptics';
import { RING_OUTSET } from '@/components/ui/coach-mark-layer';
import { LaunchRevealContext } from '@/components/ui/launch-curtain';
import { buttonGeometry } from '@/components/ui/primitive-contracts';

// GlassButton draws the sheet close and the detail back as SwiftUI glass buttons.
jest.mock('@expo/ui/swift-ui', () => jest.requireActual('@/components/ui/__tests__/expo-ui-test-mock'));
jest.mock('@expo/ui/swift-ui/modifiers', () =>
  jest.requireActual('@/components/ui/__tests__/expo-ui-test-mock'));
jest.mock('expo-symbols', () => ({
  SymbolView: jest.fn(() => null),
}));
// ADR 0021 section 10's transition between suggestions is a re-mount, and a mount leaves
// no trace in the rendered tree: the Reanimated test mock rebuilds shared values on every
// render, so the rise cannot be read from the wrapper's style either. This probe records
// one line per board mount and renders the real board with its own props untouched.
const mockBoardMounts: string[] = [];
jest.mock('@/garment-art/garment-board', () => {
  const React = jest.requireActual('react') as typeof import('react');
  const actual = jest.requireActual(
    '@/garment-art/garment-board',
  ) as typeof import('@/garment-art/garment-board');

  return {
    ...actual,
    GarmentBoard: (props: Parameters<typeof actual.GarmentBoard>[0]) => {
      const mountedAs = React.useRef(props.testID);
      React.useEffect(() => {
        mockBoardMounts.push(String(mountedAs.current));
      }, []);

      return React.createElement(actual.GarmentBoard, props);
    },
  };
});
jest.mock('@/components/ui/native-menu', () => {
  const React = jest.requireActual('react') as typeof import('react');
  const {
    Pressable,
    Text,
    View,
  } = jest.requireActual('react-native') as typeof import('react-native');

  return {
    NativeMenu: ({
      accessibilityHint,
      accessibilityLabel,
      children,
      height,
      hitSlop,
      items,
      onSelect,
      testID,
      width,
    }: Readonly<{
      accessibilityHint?: string;
      accessibilityLabel: string;
      children: React.ReactNode;
      height: number;
      hitSlop?: number;
      items: readonly Readonly<{ id: string; label: string; selected?: boolean }>[];
      onSelect: (id: string) => void;
      testID?: string;
      width: number;
    }>) => {
      const [open, setOpen] = React.useState(false);
      return (
        <View style={{ height, width }}>
          <Pressable
            accessible
            accessibilityHint={accessibilityHint}
            accessibilityLabel={accessibilityLabel}
            accessibilityRole="button"
            hitSlop={hitSlop}
            onPress={() => setOpen(true)}
            style={{ height, width }}
            testID={testID}>
            {children}
          </Pressable>
          {open ? items.map((item) => (
            <Pressable
              accessibilityRole="button"
              key={item.id}
              onPress={() => {
                setOpen(false);
                if (!item.selected) onSelect(item.id);
              }}>
              <Text>{item.label}</Text>
            </Pressable>
          )) : null}
        </View>
      );
    },
  };
});
const mockPush = jest.fn();
const mockLinkProps = jest.fn();
// Today is focused unless a test blurs it, the way another tab or a pushed route does.
let mockFocused = true;
jest.mock('expo-router', () => {
  const React = jest.requireActual('react') as typeof import('react');
  return {
    useFocusEffect: (callback: () => void | (() => void)) => {
      const focused = mockFocused;
      React.useEffect(() => (focused ? callback() : undefined), [callback, focused]);
    },
    useRouter: () => ({ push: mockPush }),
    // The detail's share button sits in the native toolbar, which draws nothing here.
    Stack: { Toolbar: Object.assign(() => null, { Button: () => null }) },
    // A link records what it was given and draws its child; its zoom source is a marked view.
    Link: Object.assign(
      (props: { children: import('react').ReactNode }) => { mockLinkProps(props); return props.children; },
      {
        AppleZoom: ({ children }: { children: import('react').ReactNode }) => {
          const { View } = jest.requireActual('react-native') as typeof import('react-native');
          return React.createElement(View, { testID: 'apple-zoom-source' }, children);
        },
      },
    ),
  };
});

const originalDimensions = Dimensions.get('window');
// A glyph-and-words row holds its glyph with the first line of wrapped words, never the
// middle of the block; walk from a node to the nearest row and read its alignment.
const rowAlignment = (node: ReturnType<ReturnType<typeof within>['getByTestId']>) => {
  let row: typeof node | null = node;
  while (row && StyleSheet.flatten(row.props.style)?.flexDirection !== 'row') row = row.parent;
  return StyleSheet.flatten(row!.props.style).alignItems;
};
const fixtureNow = Date.parse('2026-08-13T06:30:00.000Z');
let dateNowSpy: jest.SpiedFunction<typeof Date.now>;
beforeEach(() => {
  dateNowSpy = jest.spyOn(Date, 'now').mockReturnValue(fixtureNow);
  Dimensions.set({ window: { ...originalDimensions, width: 390, fontScale: 1 } });
});
afterEach(() => {
  jest.useRealTimers();
  dateNowSpy.mockRestore();
  Dimensions.set({ window: originalDimensions });
  mockFocused = true;
});

const initialMetrics = {
  frame: { x: 0, y: 0, width: 390, height: 844 },
  insets: { top: 59, right: 0, bottom: 34, left: 0 },
};

test('Today renders Fahrenheit and speaks the selected unit', async () => {
  const result = await render(providers(
    <TodayScreen language="en" onOpenOutfitDetail={jest.fn()}
      onRefresh={jest.fn()} onAskAgain={jest.fn()} state={todayScreenState} />,
    lightTheme, 'en', todayScreenState.snapshot.activeLocation, 'fahrenheit',
  ));
  expect(result.getByRole('header', { name: /68\.0 degrees Fahrenheit/ })).toBeOnTheScreen();
  expect(result.getByTestId('today-title').props.accessibilityLabel)
    .toMatch(/^Today, 68\.0 degrees Fahrenheit, /);
});

test.each([
  ['en', 'degrees Fahrenheit', 'Today', '68.0'],
  ['tr', 'fahrenhayt derece', 'Bugün', '68,0'],
] as const)('%s title and detail recap speak the Fahrenheit unit', async (language, unitName, title, temperature) => {
  const today = await render(providers(
    <TodayScreen language={language} onOpenOutfitDetail={jest.fn()}
      onRefresh={jest.fn()} onAskAgain={jest.fn()} state={todayScreenState} />,
    lightTheme, language, todayScreenState.snapshot.activeLocation, 'fahrenheit',
  ));
  expect(today.getByTestId('today-title').props.accessibilityLabel)
    .toContain(`${title}, ${temperature} ${unitName}, `);

  const detail = await render(providers(
    <OutfitDetailScreen language={language} onEditPiece={() => undefined}
      state={todayScreenState} suggestionId={todayOutfitId(1)} wardrobeItems={[]} />,
    lightTheme, language, todayScreenState.snapshot.activeLocation, 'fahrenheit',
  ));
  expect(detail.getByTestId('outfit-detail-weather-recap').props.accessibilityLabel)
    .toContain(`${temperature} ${unitName}, `);
});

function providers(
  children: React.ReactNode,
  theme: KuyaraTheme = lightTheme,
  language: SupportedLanguage = 'en',
  activeLocation: ActiveLocation | null = todayScreenState.snapshot.activeLocation,
  temperatureUnit: 'celsius' | 'fahrenheit' = 'celsius',
  hour12 = false,
) {
  const weather = {
    state: {
      status: 'ready',
      activeLocation,
      snapshot: activeLocation ? todayScreenState.snapshot.weather : null,
      freshness: activeLocation ? 'fresh' : null,
      permission: { kind: 'undetermined' },
      locationFlow: 'idle',
      isSelectingLocation: false,
      isRefreshing: false,
      refreshFailure: null,
    },
    retry: jest.fn(async () => undefined),
    dismissLocationFlow: jest.fn(),
    beginDeviceLocationSelection: jest.fn(async () => undefined),
    openApplicationSettings: jest.fn(async () => undefined),
    selectManualLocation: jest.fn(async () => undefined),
    refresh: jest.fn(async () => undefined),
    revalidateFreshness: jest.fn(async () => undefined),
  } satisfies WeatherApplicationValue;
  return (
    <LocalizationContext value={{ language, messages: messages[language], hour12, temperatureUnit }}>
      <KuyaraThemeContext.Provider value={theme}>
        <SafeAreaProvider initialMetrics={initialMetrics}>
          <WeatherApplicationContext value={weather}>{children}</WeatherApplicationContext>
        </SafeAreaProvider>
      </KuyaraThemeContext.Provider>
    </LocalizationContext>
  );
}

function loadedPresentation(language: 'en' | 'tr' = 'en') {
  const presentation = createTodayPresentation(todayScreenState, language, false, 'celsius', fixtureNow);
  if (presentation.kind !== 'loaded') throw new Error('Expected loaded Today presentation.');
  return presentation;
}

// The badge and the detail's source sentence are the only things the stored mode changes,
// so every mode is one spread of the shared fixture.
function stateWithGenerationMode(
  generationMode: 'on-device-ai' | 'ai-assisted' | 'deterministic-fallback',
): TodayScreenState {
  const { recommendation } = todayScreenState.snapshot;
  if (recommendation.status !== 'recommended') {
    throw new Error('Expected the Today fixture to carry a recommendation.');
  }
  return {
    ...todayScreenState,
    snapshot: {
      ...todayScreenState.snapshot,
      recommendation: { ...recommendation, generationMode },
    },
  };
}

describe.each(['en', 'tr'] as const)('%s loaded Today', (language) => {
  // O2 and P6: Today has no day-type pill and no Plan tomorrow row; the day type changes
  // inside the re-ask sheet.
  test('Today has no day-type pill and no Plan tomorrow row', async () => {
    const copy = messages[language].today.dailyStyle;
    const result = await render(providers(
      <TodayScreen language={language} onOpenOutfitDetail={jest.fn()}
        onRefresh={jest.fn()} onAskAgain={jest.fn()} state={aiAssistedTodayScreenState} />,
      lightTheme, language,
    ));
    expect(result.queryByTestId('today-day-type-pill')).toBeNull();
    expect(result.queryByRole('radiogroup')).toBeNull();
    for (const style of ['casual', 'smart', 'formal'] as const) {
      expect(result.queryByText(copy[style])).toBeNull();
    }
    expect(result.queryByTestId('today-plan-tomorrow')).toBeNull();
  });

  // One whole template per language, split only where the symbol stands and where the line
  // may break, so the words around the values are never concatenated fragments.
  test('the title renders its localized template with the condition symbol inside', async () => {
    const presentation = loadedPresentation(language);
    const template = messages[language].today.titleTemplate;
    const condition = messages[language].weather.conditions[
      todayScreenState.snapshot.weather.current.condition as keyof typeof messages.en.weather.conditions
    ];
    const temperature = language === 'en' ? '20.0°' : '20,0°';
    expect(presentation.title).toBe(template
      .replace('{temperature}', temperature).replace(' {symbol}', '').replace('{condition}', condition));
    expect(presentation.titleParts).toEqual({
      lead: language === 'en' ? 'Today ·' : 'Bugün ·',
      beforeSymbol: temperature,
      afterSymbol: condition,
    });
    const result = await render(providers(
      <TodayScreen language={language} onOpenOutfitDetail={jest.fn()}
        onRefresh={jest.fn()} onAskAgain={jest.fn()} state={todayScreenState} />,
      lightTheme, language,
    ));
    const hidden = { includeHiddenElements: true };
    const title = result.getByRole('header', { name: presentation.titleAccessibilityLabel });
    expect(title).toHaveTextContent(`${presentation.titleParts.lead}${temperature}${condition}`);
    expect(within(title).getByTestId('today-title-symbol', hidden)).toBeOnTheScreen();
    expect(isHiddenFromAccessibility(result.getByTestId('today-title-symbol', hidden))).toBe(true);
    expect(StyleSheet.flatten(within(title).getByText(presentation.titleParts.lead).props.style))
      .toMatchObject({ ...typography.title, fontWeight: '700', fontVariant: ['tabular-nums'] });
    // The weather has left the garment card.
    expect(within(result.getByTestId('today-stage', hidden)).queryByTestId('today-title-symbol', hidden))
      .toBeNull();
    expect(result.queryByTestId('today-sky', hidden)).toBeNull();
  });
  // A long condition ("Parçalı bulutlu" at the largest standard text size) is wider than what
  // is left beside the temperature and the symbol: it wraps onto its own lines beside them
  // rather than running past the screen's edge.
  test('a long condition wraps inside the title instead of overflowing it', async () => {
    const presentation = loadedPresentation(language);
    const result = await render(providers(
      <TodayScreen language={language} onOpenOutfitDetail={jest.fn()}
        onRefresh={jest.fn()} onAskAgain={jest.fn()} state={todayScreenState} />,
      lightTheme, language,
    ));
    const title = result.getByTestId('today-title');
    const condition = within(title).getByText(presentation.titleParts.afterSymbol);
    expect(StyleSheet.flatten(condition.props.style)).toMatchObject({ flexShrink: 1 });
    expect(condition.props.numberOfLines).toBeUndefined();
    expect(StyleSheet.flatten(within(title).getByTestId('today-title-values').props.style))
      .toMatchObject({ flexShrink: 1 });
  });
  test.each([lightTheme, darkTheme])('renders the title, stage, quiet provenance and two equal alternates', async (theme) => {
    const presentation = loadedPresentation(language);
    const primary = presentation.suggestions[0];
    const onOpenOutfitDetail = jest.fn();
    const result = await render(providers(
      <TodayScreen language={language} onOpenOutfitDetail={onOpenOutfitDetail}
        onRefresh={jest.fn()} onAskAgain={jest.fn()} state={todayScreenState} />,
      theme, language,
    ));
    await fireEvent(result.getByTestId('today-content'), 'layout', {
      nativeEvent: { layout: { width: 358, height: 1000, x: 0, y: 0 } },
    });
    const hidden = { includeHiddenElements: true };
    const stageColor = theme.atmosphere[presentation.atmosphere];
    // The stage is a cornerless band reaching both screen edges, past the page's gutters, as
    // tall as its fitted flat lay; every piece casts its shadow on it.
    const band = 358 + 2 * spacing.lg;
    const stageStyle = StyleSheet.flatten(result.getByTestId('today-stage', hidden).props.style);
    expect(stageStyle).toMatchObject({
      backgroundColor: stageColor, width: band,
      height: measureGarmentBoardHeight(primary.boardPieces, band, 'today', 'womens', true),
    });
    expect(stageStyle.borderRadius ?? 0).toBe(0);
    // The outfit's name keeps the page's gutter.
    expect(StyleSheet.flatten(result.getByTestId('today-archetype', hidden).props.style))
      .toMatchObject({ marginLeft: spacing.lg, marginRight: spacing.lg });
    expect(result.getByTestId(`today-primary-board-${primary.id}`, hidden)).toBeOnTheScreen();
    const shadows = result.getByTestId('today-stage', hidden)
      .queryAll((node) => node.type === 'View' && StyleSheet.flatten(node.props.style)?.shadowColor != null);
    expect(shadows).toHaveLength(primary.boardPieces.length);
    // A dark-appearance stage is a light plate: its pieces take the light shadow step.
    const shadow = shiftOklchLightness(stageColor, garmentShadowRule.step[plateTheme(theme, stageColor).colorScheme]);
    expect(shadows.every((node) => StyleSheet.flatten(node.props.style).shadowColor === shadow)).toBe(true);
    expect(result.getByTestId('today-archetype', hidden)).toHaveTextContent(primary.title);
    expect(StyleSheet.flatten(result.getByTestId('today-archetype', hidden).props.style))
      .toMatchObject(typography.label);
    const title = result.getByRole('header', { name: presentation.titleAccessibilityLabel });
    expect(title).toBeOnTheScreen();
    expect(presentation.title).toContain(language === 'en' ? 'Today · 20.0°' : 'Bugün · 20,0°');
    // M7: the date sits in the top row, opposite the place.
    expect(result.getByTestId('today-date'))
      .toHaveTextContent(language === 'en' ? 'Thu 13 Aug' : '13 Ağu Per');
    expect(within(result.getByTestId('today-top-row')).getByText('Istanbul')).toBeOnTheScreen();
    expect(rowAlignment(within(result.getByTestId('today-top-row')).getByText('Istanbul'))).toBe('flex-start');
    expect(result.queryByTestId('today-rationale')).not.toBeOnTheScreen();
    expect(within(result.getByTestId('today-provenance')).getByTestId('today-freshness'))
      .toHaveTextContent(presentation.header.freshness);
    // ADR 0034 section 4: a settled deterministic result carries no badge at all, and no
    // space is held for one, so the provenance line holds nothing but the freshness stamp.
    expect(result.queryByTestId('today-provenance-badge')).not.toBeOnTheScreen();
    expect(result.queryByTestId('today-generation-mode')).not.toBeOnTheScreen();
    expect(result.queryByTestId('ai-sparkle-mark', hidden)).toBeNull();
    expect(result.queryByText(language === 'en' ? 'Recommended' : 'Önerilen')).not.toBeOnTheScreen();
    const place = result.getByText('Istanbul');
    // A long place name and a long archetype wrap instead of clipping at large text sizes.
    expect(place.props.numberOfLines).toBe(2);
    expect(StyleSheet.flatten(place.props.style)).toMatchObject({
      ...typography.caption, color: theme.colors.textSecondary,
    });
    expect(result.queryByTestId('today-header-temperature', hidden)).toBeNull();
    expect(result.queryByTestId('today-condition', hidden)).toBeNull();
    expect(isHiddenFromAccessibility(result.getByTestId('today-title-symbol', hidden))).toBe(true);
    expect(StyleSheet.flatten(result.getByTestId('today-outfit-list').props.style))
      .toMatchObject({ flexDirection: 'row', gap: spacing.md });
    expect(result.getByTestId('today-outfit-list').children).toHaveLength(2);
    expect(result.getByRole('header', { name: messages[language].today.otherOptionsHeading }))
      .toHaveStyle({ ...typography.bodyStrong });
    expect(result.getByTestId('today-alternates-heading')).toHaveStyle({ borderBottomColor: theme.colors.borderSubtle });
    // The outfit and its two alternates, plus the "show another outfit" action.
    expect(result.getAllByRole('button')).toHaveLength(4);
    const button = result.getByRole('button', { name: presentation.stageAccessibilityLabel });
    expect(button).toBeOnTheScreen();
    await fireEvent.press(result.getByTestId('today-stage', hidden));
    await fireEvent.press(result.getByTestId('today-archetype', hidden));
    expect(onOpenOutfitDetail.mock.calls).toEqual([[todayOutfitId(1), true, undefined], [todayOutfitId(1), true, undefined]]);
    // Both alternates lie as the hero does, a flat lay fitted to its tile, and share the taller
    // of their two derived stage heights, so their captions sit on one baseline; the shorter
    // board is centred in its stage.
    const alternateWidth = (358 - spacing.md) / 2;
    const tallestStage = Math.max(
      ...presentation.suggestions
        .slice(1)
        .map((suggestion) => measureGarmentBoardHeight(suggestion.boardPieces, alternateWidth, 'today', 'womens', 'tile')),
    );
    expect(tallestStage).toBeGreaterThan(0);
    for (const suggestion of presentation.suggestions.slice(1)) {
      // The alternates keep the shared height and the centred board, and leave the tint:
      // one chromatic event per screen, and the primary composition is it.
      const style = StyleSheet.flatten(
        result.getByTestId(`today-alternate-stage-${suggestion.id}`, hidden).props.style,
      );
      expect(style).toMatchObject({ height: tallestStage, justifyContent: 'center' });
      // The garment ground: the page itself in light, the neutral plate in dark.
      expect(style.backgroundColor).toBe(theme.colors.garmentGround);
    }
    for (const suggestion of presentation.suggestions.slice(1)) {
      const alternate = result.getByTestId(`today-alternate-${suggestion.id}`);
      expect(alternate.props.accessibilityLabel).toBe(suggestion.boardAccessibilityLabel);
      expect(within(alternate).getByText(suggestion.title)).toHaveProp('numberOfLines', 2);
      expect(result.getByTestId(`today-alternate-board-${suggestion.id}`, hidden)).toBeOnTheScreen();
      await fireEvent.press(alternate);
      expect(onOpenOutfitDetail).toHaveBeenLastCalledWith(suggestion.id);
    }
    for (const { item, slot } of primary.pieces) {
      expect(result.queryByText(item)).not.toBeOnTheScreen();
      expect(result.queryByText(slot)).not.toBeOnTheScreen();
    }
    expect(result.queryByText(todayWardrobeItems[0].name!)).not.toBeOnTheScreen();
    expect(result.queryByTestId('today-stretchy-header')).not.toBeOnTheScreen();
    expect(result.queryByTestId('today-settings-button')).not.toBeOnTheScreen();
    expect(result.queryByTestId('today-refresh-button')).not.toBeOnTheScreen();
    expect(result.getByTestId('today-screen').props.contentInsetAdjustmentBehavior).toBe('automatic');
    const screenStyle = StyleSheet.flatten(result.getByTestId('today-screen').props.contentContainerStyle);
    expect(screenStyle.paddingTop).toBe(0);
    // iOS leaves the bottom safe area and the tab bar to the automatic content inset.
    expect(screenStyle.paddingBottom).toBe(spacing.md);
  });

  test.each([lightTheme, darkTheme])('badges AI provenance under the title, off the tinted stage', async (theme) => {
    const result = await render(providers(
      <TodayScreen language={language} onOpenOutfitDetail={jest.fn()}
        onRefresh={jest.fn()} onAskAgain={jest.fn()} state={aiAssistedTodayScreenState} />,
      theme, language,
    ));
    await fireEvent(result.getByTestId('today-content'), 'layout', {
      nativeEvent: { layout: { width: 358, height: 1000, x: 0, y: 0 } },
    });
    const hidden = { includeHiddenElements: true };
    const badge = result.getByTestId('today-provenance-badge');
    const pill = result.getByTestId('today-generation-mode');
    expect(pill).toHaveTextContent(messages[language].today.generationModeAiAssisted);
    expect(badge.props.accessibilityLabel).toBe(
      messages[language].today.generationModeAiAssistedAccessibilityLabel,
    );
    // The badge is a record, not a control: no second pressable inside the navigating one.
    expect(badge.props.accessibilityRole).toBeUndefined();
    expect(badge.props.onStartShouldSetResponder).toBeUndefined();
    // The badge carries the controlled role, never the accent. O11: its own mark is the
    // multicolour animated `sparkles`, drawn beside the words and hidden from the reader.
    expect(StyleSheet.flatten(pill.props.style)).toMatchObject({
      backgroundColor: theme.colors.provenanceContainer,
      borderColor: theme.colors.provenanceContainer,
    });
    expect(StyleSheet.flatten(pill.props.style).backgroundColor)
      .not.toBe(theme.colors.brandAccent);
    expect(within(pill).getAllByText(messages[language].today.generationModeAiAssisted))
      .toHaveLength(1);
    const mark = within(pill).getByTestId('ai-sparkle-mark', hidden);
    expect(isHiddenFromAccessibility(mark)).toBe(true);
    // `provenanceInk` clears its band on the page ground only: it is never a child of the
    // tinted stage or of the board that stands on it.
    const primaryBoard = result.getByTestId(
      `today-primary-board-${loadedPresentation(language).suggestions[0].id}`,
      hidden,
    );
    expect(within(primaryBoard).queryByTestId('today-provenance-badge', hidden)).toBeNull();
    expect(within(result.getByTestId('today-stage', hidden))
      .queryByTestId('today-provenance-badge', hidden)).toBeNull();
    // The freshness stamp stays where it was, alone on its own line.
    expect(within(result.getByTestId('today-provenance')).getByTestId('today-freshness'))
      .toHaveTextContent(loadedPresentation(language).header.freshness);
    expect(within(result.getByTestId('today-provenance'))
      .queryByTestId('today-generation-mode')).toBeNull();
  });

  // ADR 0034 section 4 and M1: the on-device badge pairs the multicolor `apple.intelligence`
  // symbol with the words, on a neutral that is not purple. The badge alone cannot show
  // kuyara as the subject, so the spoken label carries it.
  test('the on-device badge names Apple Intelligence and speaks kuyara as the subject', async () => {
    const symbols = SymbolView as unknown as jest.Mock;
    symbols.mockClear();
    const result = await render(providers(
      <TodayScreen language={language} onOpenOutfitDetail={jest.fn()}
        onRefresh={jest.fn()} onAskAgain={jest.fn()}
        state={stateWithGenerationMode('on-device-ai')} />,
      lightTheme, language,
    ));

    const pill = result.getByTestId('today-generation-mode');
    expect(pill).toHaveTextContent(messages[language].today.generationModeOnDeviceAi);
    expect(result.getByTestId('today-provenance-badge').props.accessibilityLabel)
      .toBe(messages[language].today.generationModeOnDeviceAiAccessibilityLabel);
    expect(StyleSheet.flatten(pill.props.style)).toMatchObject({
      backgroundColor: lightTheme.colors.surfaceMuted,
    });
    expect(symbols.mock.calls.map(([props]) => props)).toContainEqual(expect.objectContaining({
      name: expect.objectContaining({ ios: 'apple.intelligence' }),
      type: 'multicolor',
      tintColor: undefined,
    }));
    expect(result.queryByTestId('ai-sparkle-mark', { includeHiddenElements: true })).toBeNull();
  });
});

// The cold launch waits for Today's first render of what the device holds and then dives;
// a second render at another width would mount and draw every board again under the dive.
test('Today draws its outfit at the screen content width from its first render, before any layout', async () => {
  const result = await render(providers(
    <TodayScreen language="en" onOpenOutfitDetail={jest.fn()} onRefresh={jest.fn()}
      onAskAgain={jest.fn()} state={todayScreenState} />,
  ));

  const hidden = { includeHiddenElements: true };
  // No safe-area side insets here: the band is the window, up to the content's maximum width.
  const band = Math.min(Dimensions.get('window').width, layout.maxContentWidth);
  expect(StyleSheet.flatten(result.getByTestId('today-stage', hidden).props.style))
    .toMatchObject({ width: band });
});

test.each([
  ['day', Date.parse('2026-08-13T12:00:00.000Z'), 'fallingDay'],
  ['night', Date.parse('2026-08-13T19:00:00.000Z'), 'fallingNight'],
] as const)('%s weather applies its atmosphere color to every Today stage', async (_, now, atmosphere) => {
  dateNowSpy.mockReturnValue(now);
  const result = await render(providers(
    <TodayScreen language="en" onOpenOutfitDetail={jest.fn()} onRefresh={jest.fn()}
    onAskAgain={jest.fn()} state={todayScreenState} />,
  ));
  await fireEvent(result.getByTestId('today-content'), 'layout', {
    nativeEvent: { layout: { width: 358, height: 1000, x: 0, y: 0 } },
  });

  const hidden = { includeHiddenElements: true };
  const stageColor = lightTheme.atmosphere[atmosphere];
  expect(StyleSheet.flatten(result.getByTestId('today-stage', hidden).props.style))
    .toMatchObject({ backgroundColor: stageColor });
  // Only the primary composition is tinted: the alternates stand on the garment ground so
  // the screen carries a single chromatic event.
  for (const suggestion of loadedPresentation().suggestions.slice(1)) {
    expect(StyleSheet.flatten(
      result.getByTestId(`today-alternate-stage-${suggestion.id}`, hidden).props.style,
    ).backgroundColor).toBe(lightTheme.colors.garmentGround);
  }
});

// A clip path's own shape is geometry, not paint; skip it when reading drawn fills.
const insideClip = (node: { type: unknown; parent: unknown }): boolean => {
  for (let at = node.parent as { type: unknown; parent: unknown } | null; at; at = at.parent as typeof at) {
    if (String(at.type).includes('ClipPath')) return true;
  }
  return false;
};

// A day-type change or a re-ask hides the source until the new outfit brings its own. The
// badge keeps its place, so the outfit under it does not jump up and back down.
test('the badge keeps its space while a new outfit is chosen, hidden from the screen reader', async () => {
  const screen = (updatingDayType: 'formal' | null) => providers(
    <TodayScreen language="en" onOpenOutfitDetail={jest.fn()} onRefresh={jest.fn()} onAskAgain={jest.fn()}
      state={aiAssistedTodayScreenState} updatingDayType={updatingDayType} />,
  );
  const hidden = { includeHiddenElements: true };
  const withTiming = jest.spyOn(Reanimated, 'withTiming');
  const result = await render(screen(null));
  expect(result.getByTestId('today-provenance-badge')).toBeOnTheScreen();

  withTiming.mockClear();
  await result.rerender(screen('formal'));
  const badge = result.getByTestId('today-provenance-badge', hidden);
  expect(isHiddenFromAccessibility(badge)).toBe(true);
  expect(badge.props.accessible).toBe(false);
  expect(result.queryByTestId('today-provenance-badge')).toBeNull();
  expect(withTiming).toHaveBeenCalledWith(0, { duration: lightTheme.motion.normal, easing: expect.anything() });

  withTiming.mockClear();
  await result.rerender(screen(null));
  expect(result.getByTestId('today-provenance-badge')).toBeOnTheScreen();
  expect(withTiming).toHaveBeenCalledWith(1, { duration: lightTheme.motion.normal, easing: expect.anything() });
  withTiming.mockRestore();
});

// A block that is hidden has been laid out first: the nearest measuring ancestor reports its height.
async function layOut(element: Parameters<typeof fireEvent>[0]) {
  let node = element.parent;
  while (node && node.props.onLayout === undefined) node = node.parent;
  if (!node) throw new Error('No measuring ancestor.');
  await fireEvent(node, 'layout', { nativeEvent: { layout: { x: 0, y: 0, width: 300, height: 40 } } });
}

// A new outfit with no source closes the badge row in place: the row keeps its height and the
// last source it showed while it collapses, hidden, so the outfit under it glides up.
test('the badge row closes in place when the new outfit has no source', async () => {
  const screen = (state: TodayScreenState) => providers(
    <TodayScreen language="en" onOpenOutfitDetail={jest.fn()} onRefresh={jest.fn()} onAskAgain={jest.fn()}
      state={state} />,
  );
  const hidden = { includeHiddenElements: true };
  const result = await render(screen(aiAssistedTodayScreenState));
  const presence = () => StyleSheet.flatten(
    result.getByTestId('today-provenance-badge', hidden).parent!.parent!.parent!.props.style,
  ) ?? {};
  expect(presence()).not.toHaveProperty('height');
  await layOut(result.getByTestId('today-provenance-badge', hidden));

  // Hold the collapse at its first frame to read it.
  const withTiming = jest.spyOn(Reanimated, 'withTiming').mockImplementation(
    ((toValue: number) => toValue) as typeof Reanimated.withTiming,
  );
  await result.rerender(screen(stateWithGenerationMode('deterministic-fallback')));
  const badge = result.getByTestId('today-provenance-badge', hidden);
  expect(isHiddenFromAccessibility(badge)).toBe(true);
  expect(within(badge).getByText(messages.en.today.generationModeAiAssisted, hidden)).toBeTruthy();
  expect(presence()).toHaveProperty('height');
  withTiming.mockRestore();
});

// f7: the new outfit can land while the wait's caption is still up. It is never seen rising
// under grey: the dim lifts on the rise's own fade the moment the outfit changes.
test('a new outfit landing under the dim lifts it at once, on the rise fade', async () => {
  const { recommendation } = todayScreenState.snapshot;
  if (recommendation.status !== 'recommended') throw new Error('Expected a recommendation.');
  const renewed: TodayScreenState = {
    ...todayScreenState,
    snapshot: {
      ...todayScreenState.snapshot,
      recommendation: {
        ...recommendation,
        outfits: [{ ...recommendation.outfits[0], optionId: 'renewed-outfit' }, ...recommendation.outfits.slice(1)],
      },
    },
  };
  const screen = (state: TodayScreenState) => providers(
    <TodayScreen language="en" onOpenOutfitDetail={jest.fn()} onRefresh={jest.fn()} onAskAgain={jest.fn()}
      state={state} updatingDayType="formal" />,
  );
  const withTiming = jest.spyOn(Reanimated, 'withTiming');
  const result = await render(screen(todayScreenState));
  expect(withTiming).toHaveBeenCalledWith(lightTheme.interaction.disabledOpacity, { duration: lightTheme.motion.normal, easing: expect.anything() });

  withTiming.mockClear();
  await result.rerender(screen(renewed));
  expect(withTiming).toHaveBeenCalledWith(1, { duration: lightTheme.motion.fast, easing: expect.anything() });
  expect(withTiming).not.toHaveBeenCalledWith(
    lightTheme.interaction.disabledOpacity, { duration: lightTheme.motion.normal, easing: expect.anything() },
  );
  withTiming.mockRestore();
});

// The freshness line crossfades between its lines rather than snapping, and the phase mark
// leaves with its own line instead of pushing the next one.
test('a new freshness line crossfades in, the mark leaving with the old line', async () => {
  const screen = (state: TodayScreenState) => providers(
    <TodayScreen language="en" onOpenOutfitDetail={jest.fn()} onRefresh={jest.fn()} onAskAgain={jest.fn()}
      state={state} />,
  );
  const hidden = { includeHiddenElements: true };
  const withTiming = jest.spyOn(Reanimated, 'withTiming').mockImplementation(
    ((toValue: number) => toValue) as typeof Reanimated.withTiming,
  );
  const result = await render(screen({ ...todayScreenState, isRefreshing: true, refreshFailed: false,
    phase: 'preparing-outfits' }));
  await result.rerender(screen(todayScreenState));

  const lines = result.getAllByTestId('today-freshness', hidden);
  expect(lines).toHaveLength(2);
  expect(result.getByTestId('today-freshness')).not.toHaveTextContent(messages.en.today.phase['preparing-outfits']);
  const leaving = result.getByText(messages.en.today.phase['preparing-outfits'], hidden);
  expect(isHiddenFromAccessibility(leaving)).toBe(true);
  // The only mark left is the leaving line's own.
  expect(result.getAllByTestId('today-phase-mark', hidden)).toHaveLength(1);
  expect(within(leaving.parent!).getByTestId('today-phase-mark', hidden)).toBeTruthy();
  withTiming.mockRestore();
});

test('every board draws its own outfit palette: the primary on its stage, each alternate on the ground (O15)', async () => {
  const result = await render(providers(
    <TodayScreen language="en" onOpenOutfitDetail={jest.fn()} onRefresh={jest.fn()}
    onAskAgain={jest.fn()} state={todayScreenState} />,
  ));
  await fireEvent(result.getByTestId('today-content'), 'layout', {
    nativeEvent: { layout: { width: 358, height: 1000, x: 0, y: 0 } },
  });

  const hidden = { includeHiddenElements: true };
  const presentation = loadedPresentation();
  const [primary, ...alternates] = presentation.suggestions;
  const paint = (hex: string) => JSON.stringify({ type: 0, payload: processColor(hex) });
  const drawnFills = (testID: string) => new Set(
    result.getByTestId(testID, hidden)
      .queryAll((node) => typeof node.props.d === 'string' && node.props.fill != null && node.props.fill !== 'none' && !insideClip(node))
      .map((node) => JSON.stringify(node.props.fill)),
  );
  const rolesOf = (suggestion: typeof primary, plane: string) => {
    const roles = garmentRolesBySlot({
      ...suggestion.palette,
      appearance: 'light',
      stageColor: plane,
      accessoryStageColor: lightTheme.colors.background,
      inkColor: lightTheme.colors.textPrimary,
    });
    return suggestion.boardPieces.map(({ slot }) => roles.get(slot)!);
  };
  const expectPalette = (testID: string, suggestion: typeof primary, plane: string) => {
    const roles = rolesOf(suggestion, plane);
    const drawn = drawnFills(testID);
    // Every piece shows its main colour, and nothing is painted outside the outfit's roles.
    for (const { main } of roles) expect(drawn.has(paint(main))).toBe(true);
    const allowed = new Set(roles.flatMap((role) => Object.values(role).map(paint)));
    expect([...drawn].filter((fill) => !allowed.has(fill))).toEqual([]);
  };

  expectPalette(`today-primary-board-${primary.id}`, primary, lightTheme.atmosphere[presentation.atmosphere]);
  expect(alternates.length).toBeGreaterThan(0);
  for (const suggestion of alternates) {
    expectPalette(`today-alternate-board-${suggestion.id}`, suggestion, lightTheme.colors.background);
  }
});

// Law 4's content encoding: the title symbol resolves its own condition ink from the raw
// condition code and the place's clock, the same call the Weather screen makes.
test.each([
  ['a rainy', todayScreenState, 'rain'],
  ['a clear', accessoryFreeTodayScreenState, 'clearDay'],
] as const)('%s Today draws its title symbol in the condition ink, not the neutral one', async (
  _label,
  state,
  ink,
) => {
  const symbols = SymbolView as unknown as jest.Mock;
  symbols.mockClear();
  const result = await render(providers(
    <TodayScreen language="en" onOpenOutfitDetail={jest.fn()} onRefresh={jest.fn()}
    onAskAgain={jest.fn()} state={state} />,
  ));

  const hidden = { includeHiddenElements: true };
  expect(result.getByTestId('today-title-symbol', hidden)).toBeOnTheScreen();
  const tints = symbols.mock.calls.map(([props]) => (props as { tintColor: string }).tintColor);
  expect(tints).toContain(lightTheme.condition[ink]);
  expect(lightTheme.condition[ink]).not.toBe(lightTheme.condition.neutral);
});

// ADR 0020's vocabulary: the sun turns and rain falls, each from its rest pose.
test.each([
  ['clear', accessoryFreeTodayScreenState, { rotate: '0deg' }],
  ['rainy', todayScreenState, { translateY: 0 }],
] as const)('a %s title symbol moves in its own way', async (_label, state, transform) => {
  const result = await render(providers(
    <TodayScreen language="en" onOpenOutfitDetail={jest.fn()} onRefresh={jest.fn()}
    onAskAgain={jest.fn()} state={state} />,
  ));

  const symbol = result.getByTestId('today-title-symbol', { includeHiddenElements: true });
  expect(StyleSheet.flatten(symbol.props.style))
    .toMatchObject({ height: 24, width: 24, transform: [transform] });
});

test('Today re-reads its clock when the app becomes active', async () => {
  const addEventListener = jest.spyOn(AppState, 'addEventListener')
    .mockReturnValue({ remove: () => undefined });
  dateNowSpy.mockReturnValue(Date.parse('2026-08-13T12:00:00.000Z'));
  const result = await render(providers(
    <TodayScreen language="en" onOpenOutfitDetail={jest.fn()} onRefresh={jest.fn()}
    onAskAgain={jest.fn()} state={todayScreenState} />,
  ));
  const hidden = { includeHiddenElements: true };
  expect(StyleSheet.flatten(result.getByTestId('today-stage', hidden).props.style))
    .toMatchObject({ backgroundColor: lightTheme.atmosphere.fallingDay });

  dateNowSpy.mockReturnValue(Date.parse('2026-08-13T21:00:00.000Z'));
  await act(async () => {
    addEventListener.mock.calls.forEach(([, listener]) => listener('active'));
  });

  expect(StyleSheet.flatten(result.getByTestId('today-stage', hidden).props.style))
    .toMatchObject({ backgroundColor: lightTheme.atmosphere.fallingNight });
  addEventListener.mockRestore();
});

test('accessibility XXXL keeps the complete generation mode and freshness status', async () => {
  Dimensions.set({ window: { ...originalDimensions, width: 390, fontScale: 3.1 } });
  const presentation = createTodayPresentation(
    aiAssistedTodayScreenState,
    'en',
    false, 'celsius',
    fixtureNow,
  );
  if (presentation.kind !== 'loaded' || !presentation.generationMode) {
    throw new Error('Expected AI-assisted Today presentation.');
  }
  const result = await render(providers(
    <TodayScreen
      language="en"
      onOpenOutfitDetail={jest.fn()}
      onRefresh={jest.fn()} onAskAgain={jest.fn()}
      state={aiAssistedTodayScreenState}
    />,
  ));

  const generationMode = result.getByTestId('today-generation-mode');
  const freshness = result.getByTestId('today-freshness');
  expect(generationMode).toHaveTextContent(presentation.generationMode.label);
  expect(freshness).toHaveTextContent(presentation.header.freshness);
  expect(generationMode.props.numberOfLines).toBeUndefined();
  expect(freshness.props.numberOfLines).toBeUndefined();
  expect(StyleSheet.flatten(freshness.props.style)).toMatchObject({ width: '100%' });
});

test.each([1.5, 1.6, 3])('font scale %s stacks alternates above 1.5', async (fontScale) => {
  Dimensions.set({ window: { ...originalDimensions, width: 390, fontScale } });
  const result = await render(providers(
    <TodayScreen language="en" onOpenOutfitDetail={jest.fn()} onRefresh={jest.fn()}
    onAskAgain={jest.fn()} state={todayScreenState} />,
  ));
  const stacked = fontScale > 1.5;
  expect(StyleSheet.flatten(result.getByTestId('today-outfit-list').props.style).flexDirection)
    .toBe(stacked ? 'column' : 'row');
  if (stacked) {
    expect(StyleSheet.flatten(result.getByTestId('today-outfit-list').props.style).gap).toBe(spacing.md);
  }
});

// O7's rule, read off the pieces the fixture's first outfit wears: an owned record in the
// piece's own colour family, an owned one in another family, and a wanted one.
function closetFor(language: 'en' | 'tr' = 'en') {
  const suggestion = loadedPresentation(language).suggestions[0];
  const families = garmentColorFamiliesBySlot(suggestion.palette);
  const [exactPiece, similarPiece, wantedPiece] = suggestion.pieces;
  const slotOf = (garmentTypeId: string) =>
    suggestion.boardPieces.find((piece) => piece.garmentTypeId === garmentTypeId)!.slot;
  const exactFamily = families.get(slotOf(exactPiece.garmentTypeId))!;
  const similarFamily = families.get(slotOf(similarPiece.garmentTypeId))!;
  const record = (id: string, garmentTypeId: string, entryState: 'owned' | 'wanted',
    colorFamily: WardrobeItem['colorFamily']): WardrobeItem => ({
    ...todayWardrobeItems[0], id, name: null, garmentTypeId: garmentTypeId as WardrobeItem['garmentTypeId'],
    entryState, colorFamily,
  });
  return {
    suggestion,
    similarFamily,
    exactPiece,
    similarPiece,
    wantedPiece,
    items: [
      record('exact', exactPiece.garmentTypeId, 'owned', exactFamily),
      record('similar', similarPiece.garmentTypeId, 'owned', similarFamily === 'black' ? 'white' : 'black'),
      record('wanted', wantedPiece.garmentTypeId, 'wanted', null),
    ],
  };
}

test('outfit detail renders the board, its name buttons, piece rows by O7, trade-offs under why, and weather recap', async () => {
  const { suggestion, exactPiece, similarPiece, wantedPiece, items } = closetFor();
  const onEditPiece = jest.fn();
  const result = await render(providers(
    <OutfitDetailScreen
      language="en"
      onEditPiece={onEditPiece}
      state={todayScreenState}
      suggestionId={todayOutfitId(1)}
      wardrobeItems={items}
    />,
  ));
  await fireEvent(result.getByTestId('outfit-detail-content'), 'layout', {
    nativeEvent: { layout: { width: 358, height: 1000, x: 0, y: 0 } },
  });

  const whyHeading = result.getByRole('header', { name: messages.en.today.whyOutfit.heading });
  expect(StyleSheet.flatten(whyHeading.props.style)).toMatchObject({
    color: lightTheme.colors.textPrimary,
    fontSize: typography.bodyStrong.fontSize,
    fontWeight: typography.bodyStrong.fontWeight,
  });
  expect(result.getByRole('header', { name: suggestion.title })).toBeOnTheScreen();
  const hidden = { includeHiddenElements: true };
  // ADR 0026 section 3: the name buttons arrive after the pieces settle and stay visible; they are
  // drawn for the eye, and each piece's adjustable element speaks for it (Phase 7).
  const overlay = result.getByTestId('outfit-detail-caption-overlay', hidden);
  expect(StyleSheet.flatten(overlay.props.style)).toMatchObject({ opacity: 1 });
  expect(isHiddenFromAccessibility(overlay)).toBe(true);
  const plate = result.getByTestId('outfit-detail-board-plate');
  expect(StyleSheet.flatten(plate.props.style)).toMatchObject({ width: 358 });
  // The plate is the board and the measured row of names under it.
  const boardHeight = layoutGarmentBoard(suggestion.boardPieces, 358, 'detail', 'womens', false, 'detail').height;
  await fireEvent(result.getByTestId('outfit-detail-names', hidden), 'layout',
    { nativeEvent: { layout: { width: 358, height: 96, x: 0, y: boardHeight + 8 } } });
  expect(StyleSheet.flatten(result.getByTestId('outfit-detail-board-plate').props.style).height)
    .toBe(boardHeight + 8 + 96);
  // ADR 0026 section 4: "Why this outfit" carries the trade-offs; a met requirement is said by
  // its weather line, so no separate reasons list is drawn.
  expect(result.queryByTestId('outfit-detail-reasons')).toBeNull();
  for (const row of suggestion.requirementRows) {
    if (row.kind === 'tradeoff') {
      expect(within(result.getByTestId('outfit-detail-why')).getByText(row.text)).toBeOnTheScreen();
    } else {
      expect(result.queryByText(row.text)).toBeNull();
    }
  }

  // The name button names the piece and carries one marker per Closet state, the accent tick
  // only for the exact match; the piece's value speaks every state, the untracked one included,
  // and the row below draws it. No badge is drawn on a piece.
  expect(result.queryAllByTestId(/^outfit-detail-badge-/, hidden)).toHaveLength(0);
  const copy = messages.en.today;
  const states: Record<string, string> = {
    [exactPiece.garmentTypeId]: copy.ownershipOwnedAction,
    [similarPiece.garmentTypeId]: copy.ownershipSimilarLabel,
    [wantedPiece.garmentTypeId]: copy.ownershipWantedAction,
  };
  const onBoard: Record<string, string> = {
    [exactPiece.garmentTypeId]: copy.ownershipOnBoard.owned,
    [similarPiece.garmentTypeId]: copy.ownershipOnBoard.similar,
    [wantedPiece.garmentTypeId]: copy.ownershipOnBoard.wanted,
  };
  const markers: Record<string, readonly [string, string, string]> = {
    [exactPiece.garmentTypeId]: ['owned', 'checkmark.circle.fill', lightTheme.colors.brandAccent],
    [similarPiece.garmentTypeId]: ['similar', 'hanger', lightTheme.colors.iconSecondary],
    [wantedPiece.garmentTypeId]: ['wanted', 'heart.fill', lightTheme.colors.iconSecondary],
  };
  const drawnSymbols = (SymbolView as unknown as jest.Mock).mock.calls.map(([props]) => props);
  for (const { garmentTypeId, item, slot } of suggestion.pieces) {
    const state = states[garmentTypeId] ?? copy.ownershipUntrackedLabel;
    const name = result.getByTestId(`outfit-detail-name-${garmentTypeId}`, hidden);
    expect(within(name).getByText(item, hidden)).toBeTruthy();
    const boardSlot = suggestion.boardPieces.find((piece) => piece.garmentTypeId === garmentTypeId)!.slot;
    const piece = result.getByTestId(`outfit-detail-board-piece-${boardSlot}`);
    expect(piece).toHaveProp('accessibilityRole', 'adjustable');
    expect(piece).toHaveProp('accessibilityLabel', slot);
    const row = result.getByTestId(`outfit-detail-piece-${garmentTypeId}`);
    expect(row).toHaveProp('accessibilityLabel', `${item}, ${slot}, ${state}`
      + (garmentTypeId === similarPiece.garmentTypeId ? `, ${copy.ownershipYours(
        messages.en.catalog[`catalog.color_family.${items[1].colorFamily!}`])}` : ''));
    const text = within(result.getByTestId(`outfit-detail-piece-text-${garmentTypeId}`, hidden));
    expect(text.getByText(item, hidden)).toBeTruthy();
    expect(text.getByText(slot, hidden)).toBeTruthy();
    const [kind, symbol, ink] = markers[garmentTypeId] ?? ['none', 'circle', lightTheme.colors.iconSecondary];
    expect(within(name).getByTestId(`outfit-detail-name-marker-${garmentTypeId}-${kind}`, hidden)).toBeTruthy();
    expect(drawnSymbols).toContainEqual(expect.objectContaining({
      name: expect.objectContaining({ ios: symbol }), size: 16, tintColor: ink,
    }));
    const spoken = onBoard[garmentTypeId] ?? copy.ownershipUntrackedLabel;
    expect(name).not.toHaveTextContent(spoken, { exact: false });
    expect(piece.props.accessibilityValue.text).toMatch(new RegExp(`, ${spoken}$`));
    if (states[garmentTypeId]) {
      expect(text.getByText(state, hidden)).toBeTruthy();
    } else {
      expect(result.queryByTestId(`outfit-detail-piece-status-${garmentTypeId}`)).toBeNull();
    }
  }
  // O7: the similar row shows the user's own piece by its colour.
  const similarRecord = items[1];
  expect(result.getByTestId(`outfit-detail-piece-yours-${similarPiece.garmentTypeId}`, hidden)).toHaveTextContent(
    copy.ownershipYours(messages.en.catalog[`catalog.color_family.${similarRecord.colorFamily!}`]),
  );
  expect(result.getByTestId('outfit-detail-edit-hint')).toHaveTextContent(copy.boardHint);
  expect(rowAlignment(within(result.getByTestId('outfit-detail-edit-hint')).getByText(copy.boardHint))).toBe('flex-start');

  // The board changes pieces now, so only the row opens the piece sheet.
  await fireEvent.press(result.getByTestId(`outfit-detail-piece-${similarPiece.garmentTypeId}`));
  expect(onEditPiece).toHaveBeenCalledTimes(1);
  const [target] = onEditPiece.mock.calls[0];
  expect(target).toMatchObject({
    garmentTypeId: similarPiece.garmentTypeId,
    name: similarPiece.item,
    slot: similarPiece.slot,
    match: { kind: 'similar', item: similarRecord },
  });

  const weatherRecap = within(result.getByTestId('outfit-detail-weather-recap'));
  expect(weatherRecap.getByText('20.0°')).toBeOnTheScreen();
  expect(weatherRecap.getByText('Rain')).toBeOnTheScreen();
  expect(weatherRecap.getByText('65% chance of rain')).toBeOnTheScreen();
  expect(StyleSheet.flatten(result.getByTestId('outfit-detail-weather-recap').props.style))
    .toMatchObject({ backgroundColor: lightTheme.atmosphere[loadedPresentation().atmosphere] });
});

test('a similar piece with a wanted record in its own colour opens that record, so no second one is added', async () => {
  const { similarPiece, similarFamily, items } = closetFor();
  const wanted: WardrobeItem = { ...items[1], id: 'wanted-same-colour', entryState: 'wanted', colorFamily: similarFamily };
  const onEditPiece = jest.fn();
  const result = await render(providers(
    <OutfitDetailScreen
      language="en"
      onEditPiece={onEditPiece}
      state={todayScreenState}
      suggestionId={todayOutfitId(1)}
      wardrobeItems={[...items, wanted]}
    />,
  ));
  await fireEvent(result.getByTestId('outfit-detail-content'), 'layout', {
    nativeEvent: { layout: { width: 358, height: 1000, x: 0, y: 0 } },
  });

  // The row still says the person has a similar one; the sheet edits the wanted record.
  expect(result.getByTestId(`outfit-detail-piece-yours-${similarPiece.garmentTypeId}`, { includeHiddenElements: true }))
    .toBeTruthy();
  await fireEvent.press(result.getByTestId(`outfit-detail-piece-${similarPiece.garmentTypeId}`));
  expect(onEditPiece.mock.calls[0][0]).toMatchObject({ match: { kind: 'wanted', item: wanted } });
});

// O8: the similar row's "Yours" draws the user's own piece in its saved pattern and names it
// by its palette option, in words and in the row's spoken label; a family-only record keeps
// its family dot and name (the test above).
test('the similar row draws and names the user\u2019s own palette pattern', async () => {
  const { similarPiece, similarFamily, items } = closetFor();
  // A patterned record in a family other than the one the outfit draws the piece in.
  const pattern = closetColorOptions.find((option) => option.kind === 'pattern' && option.family !== similarFamily)!;
  const record: WardrobeItem = {
    ...items[1], colorFamily: pattern.family, colorChoice: { kind: 'option', id: pattern.id },
  };
  const similarItems = [items[0], record, items[2]];
  const result = await render(providers(
    <OutfitDetailScreen language="en" onEditPiece={jest.fn()} state={todayScreenState}
      suggestionId={todayOutfitId(1)} wardrobeItems={similarItems} />,
  ));
  const id = similarPiece.garmentTypeId;
  const hidden = { includeHiddenElements: true };
  const row = result.getByTestId(`outfit-detail-piece-yours-${id}`, hidden);
  const name = messages.en.wardrobe.colorOptionNames[pattern.id];
  expect(row).toHaveTextContent(messages.en.today.ownershipYours(name));
  expect(result.getByTestId(`outfit-detail-piece-${id}`).props.accessibilityLabel)
    .toContain(messages.en.today.ownershipYours(name));
  expect(result.getByTestId(`outfit-detail-yours-swatch-${id}`, hidden)).toBeOnTheScreen();
  type HostNode = { type: unknown; props: Record<string, unknown>; children: readonly (HostNode | string)[] };
  const patterned = (node: HostNode): boolean =>
    (String(node.type).includes('Path') && (node.props.fill as { brushRef?: string } | undefined)?.brushRef != null)
    || (node.children ?? []).some((child) => typeof child !== 'string' && patterned(child));
  expect(patterned(result.getByTestId(`outfit-detail-yours-silhouette-${id}`, hidden) as never)).toBe(true);
});

// ADR 0038: one worn record per dressing day. The action writes, the saved state says so in
// ink, glyph and words, and a failed write says that too.
describe.each(['en', 'tr'] as const)('%s wore this today', (language) => {
  // The day's worn looks answer the same whatever colours the outfit is drawn in.
  const detail = ({ worn, ...props }: Partial<Omit<React.ComponentProps<typeof OutfitDetailScreen>, 'worn'>
    & { worn: OutfitWornState }>) => providers(
    <OutfitDetailScreen
      language={language}
      onEditPiece={() => undefined}
      state={todayScreenState}
      suggestionId={todayOutfitId(1)}
      wardrobeItems={[]}
      worn={worn && (() => worn)}
      {...props}
    />,
    lightTheme,
    language,
  );

  test('records from the button, shows the worn state, and reports a failed save', async () => {
    const copy = messages[language].today;
    const onWoreThis = jest.fn();
    const result = await render(detail({ onWoreThis, worn: 'none' }));
    await fireEvent.press(result.getByRole('button', { name: copy.wornAction }));
    expect(onWoreThis).toHaveBeenCalledTimes(1);
    expect(result.queryByTestId('outfit-detail-worn')).toBeNull();

    await result.rerender(detail({ onWoreThis, worn: 'this' }));
    expect(result.getByTestId('outfit-detail-worn')).toHaveProp('accessibilityLabel', copy.wornToday);
    expect(result.queryByTestId('outfit-detail-wore-this')).toBeNull();

    await result.rerender(detail({ onWoreThis, worn: 'other', wornError: copy.wornSaveError }));
    expect(result.getByTestId('outfit-detail-wore-this')).toBeOnTheScreen();
    expect(result.getByRole('alert')).toHaveTextContent(copy.wornSaveError);
    // The failed-save line opens and closes in place rather than snapping.
    expect(within(result.getByTestId('outfit-detail-worn-error')).getByRole('alert')).toBeOnTheScreen();
  });

  // The tour's step 4 names the control the detail shows, so it never points at a missing button.
  test('offers the tour the worn control by the words it shows', async () => {
    const copy = messages[language].today;
    const registry = new TourTargetRegistry();
    const tour = (worn: OutfitWornState) => (
      <TourTargetsContext value={registry}>{detail({ onWoreThis: jest.fn(), worn })}</TourTargetsContext>
    );
    const result = await render(tour('none'));
    expect(registry.get('worn')?.name()).toBe(copy.wornAction);
    await result.rerender(tour('this'));
    expect(registry.get('worn')?.name()).toBe(copy.wornToday);
  });

  // Law 7's second moment and Law 8: recording the outfit settles the board once, with the
  // success notification in place of the press's own impact. A worn record read on opening
  // is not a moment.
  test('recording the outfit settles the board once with the success notification', async () => {
    const success = jest.spyOn(haptics, 'success').mockImplementation(() => undefined);
    const impact = jest.spyOn(haptics, 'impactLight').mockImplementation(() => undefined);
    const withSequence = jest.spyOn(Reanimated, 'withSequence');
    const copy = messages[language].today;
    try {
      const opened = await render(detail({ onWoreThis: jest.fn(), worn: 'unknown' }));
      await opened.rerender(detail({ onWoreThis: jest.fn(), worn: 'this' }));
      expect(success).not.toHaveBeenCalled();

      const result = await render(detail({ onWoreThis: jest.fn(), worn: 'none' }));
      const button = result.getByRole('button', { name: copy.wornAction });
      await fireEvent(button, 'pressIn');
      await fireEvent.press(button);
      expect(impact).not.toHaveBeenCalled();
      // A failed save is not a moment.
      await result.rerender(detail({ onWoreThis: jest.fn(), worn: 'none', wornError: copy.wornSaveError }));
      expect(success).not.toHaveBeenCalled();
      // A save that ends without this outfit (a declined replacement) forgets the ask.
      await fireEvent.press(result.getByRole('button', { name: copy.wornAction }));
      await result.rerender(detail({ onWoreThis: jest.fn(), worn: 'none', wornBusy: true }));
      await result.rerender(detail({ onWoreThis: jest.fn(), worn: 'other' }));
      await result.rerender(detail({ onWoreThis: jest.fn(), worn: 'this' }));
      expect(success).not.toHaveBeenCalled();
      await result.rerender(detail({ onWoreThis: jest.fn(), worn: 'none' }));
      await fireEvent.press(result.getByRole('button', { name: copy.wornAction }));
      await result.rerender(detail({ onWoreThis: jest.fn(), worn: 'none', wornBusy: true }));
      expect(withSequence).not.toHaveBeenCalled();
      await result.rerender(detail({ onWoreThis: jest.fn(), worn: 'this' }));
      expect(success).toHaveBeenCalledTimes(1);
      // The board's settle (the test mock remakes shared values on every render, so how often
      // later renders call it says nothing).
      expect(withSequence).toHaveBeenCalled();
      // A later render of the same record is not a second moment.
      await result.rerender(detail({ onWoreThis: jest.fn(), worn: 'this' }));
      expect(success).toHaveBeenCalledTimes(1);
    } finally {
      success.mockRestore();
      impact.mockRestore();
      withSequence.mockRestore();
    }
  });

  // A replacement that is confirmed: the first read ends without this outfit (busy drops, the
  // other look is shown), then the confirmed save runs. That save settles the board once; a
  // declined replacement plays nothing.
  test('a confirmed replacement settles the board once, a declined one never does', async () => {
    const success = jest.spyOn(haptics, 'success').mockImplementation(() => undefined);
    try {
      const onWoreThis = jest.fn();
      const result = await render(detail({ onWoreThis, worn: 'unknown' }));
      await result.rerender(detail({ onWoreThis, worn: 'other' }));
      await result.rerender(detail({ onWoreThis, worn: 'other', wornBusy: true }));
      await result.rerender(detail({ onWoreThis, worn: 'other' }));
      expect(success).not.toHaveBeenCalled();
      // The reader confirms: the replacement save starts, then lands.
      await result.rerender(detail({ onWoreThis, worn: 'other', wornBusy: true }));
      await result.rerender(detail({ onWoreThis, worn: 'this', wornBusy: true }));
      await result.rerender(detail({ onWoreThis, worn: 'this' }));
      expect(success).toHaveBeenCalledTimes(1);
    } finally {
      success.mockRestore();
    }
  });

  // Law 7: the button and the worn state replace each other in place. The arriving one
  // starts transparent; the leaving one is out of the reading order at once.
  test('the worn state fades in over the leaving button', async () => {
    const copy = messages[language].today;
    const hidden = { includeHiddenElements: true };
    // The test mock finishes every fade at once; hold it to read the swap's first frame.
    const withTiming = jest.spyOn(Reanimated, 'withTiming').mockImplementation((toValue) => toValue);
    const result = await render(detail({ onWoreThis: jest.fn(), worn: 'none' }));
    expect(StyleSheet.flatten(result.getByTestId('outfit-detail-wore-this').parent!.props.style).opacity).toBe(1);

    await result.rerender(detail({ onWoreThis: jest.fn(), worn: 'this' }));
    expect(StyleSheet.flatten(result.getByTestId('outfit-detail-worn').parent!.props.style).opacity).toBe(0);
    expect(result.queryByRole('button', { name: copy.wornAction })).toBeNull();
    expect(result.getAllByText(copy.wornAction, hidden).length).toBeGreaterThan(0);
    withTiming.mockRestore();
  });

  // The pill takes the button's box, so nothing below moves when one replaces the other.
  test.each([false, true])('the worn state is as tall as the button it replaces (larger controls %s)', async (large) => {
    const box = (element: ReturnType<typeof result.getByTestId>) => {
      const style = StyleSheet.flatten(element.props.style);
      return { minHeight: style.minHeight, paddingVertical: style.paddingVertical };
    };
    const screen = (worn: 'none' | 'this') => (
      <EasierToSeeContext value={large}>{detail({ onWoreThis: jest.fn(), worn })}</EasierToSeeContext>
    );
    const result = await render(screen('none'));
    const button = box(result.getByTestId('outfit-detail-wore-this'));
    await result.rerender(screen('this'));
    expect(box(result.getByTestId('outfit-detail-worn'))).toEqual(button);
  });

  // The `alert` role is silent on iOS, so a failed save is spoken once, as the other error
  // lines are (`useErrorAnnouncement`); Android keeps the role's own announcement.
  test('iOS hears a failed save once when it appears; Android hears nothing extra', async () => {
    const copy = messages[language].today;
    const announce = jest.spyOn(AccessibilityInfo, 'announceForAccessibility').mockImplementation(() => undefined);
    announce.mockClear();
    const originalOS = Platform.OS;
    try {
      const result = await render(detail({ onWoreThis: jest.fn(), worn: 'none' }));
      expect(announce).not.toHaveBeenCalled();
      await result.rerender(detail({ onWoreThis: jest.fn(), worn: 'none', wornError: copy.wornSaveError }));
      expect(announce).toHaveBeenCalledTimes(1);
      expect(announce).toHaveBeenCalledWith(copy.wornSaveError);

      announce.mockClear();
      Object.defineProperty(Platform, 'OS', { configurable: true, value: 'android' });
      await result.rerender(detail({ onWoreThis: jest.fn(), worn: 'none' }));
      await result.rerender(detail({ onWoreThis: jest.fn(), worn: 'none', wornError: copy.wornSaveError }));
      expect(announce).not.toHaveBeenCalled();
    } finally {
      Object.defineProperty(Platform, 'OS', { configurable: true, value: originalOS });
      announce.mockRestore();
    }
  });
});

// N18, item 13 A: the detail's coverage line lives inside the weather recap it describes.
test('outfit detail carries the coverage line inside the weather recap', async () => {
  const covered: TodayScreenState = { ...todayScreenState, snapshot: { ...todayScreenState.snapshot,
    coverageStart: '2026-08-13T06:30:00.000Z', coverageEnd: '2026-08-13T16:00:00.000Z' } };
  const result = await render(providers(
    <OutfitDetailScreen
      language="en"
      onEditPiece={() => undefined}
      wardrobeItems={[]}
      state={covered}
      suggestionId={todayOutfitId(1)}
    />,
  ));
  const recap = result.getByTestId('outfit-detail-weather-recap');
  // The fixture's forecast stops at 11:00 local, so the promise ends there too.
  const line = messages.en.today.coverage.chosen('09:30', '11:00');
  expect(within(recap).getByTestId('outfit-detail-coverage')).toHaveTextContent(line);
  expect(rowAlignment(within(recap).getByTestId('outfit-detail-coverage'))).toBe('flex-start');
  expect(recap.props.accessibilityLabel).toContain(line);
});

// Every piece, with its shadow, rises on its own layer under the hero board.
function heroRiseLayers(result: Awaited<ReturnType<typeof render>>) {
  return result.getByTestId(`today-primary-board-${todayOutfitId(1)}`, { includeHiddenElements: true }).children
    .filter((child) => typeof child !== 'string')
    .map((layer) => StyleSheet.flatten(layer.props.style) ?? {});
}

test('the hero board rises into a stage that stays still', async () => {
  // The test mock lands every spring at once; hold the landing to read the first frame.
  const withSpring = jest.spyOn(Reanimated, 'withSpring').mockImplementation((toValue) => toValue);
  const result = await render(providers(
    <TodayScreen language="en" onOpenOutfitDetail={jest.fn()} onRefresh={jest.fn()}
    onAskAgain={jest.fn()} state={todayScreenState} />,
  ));
  await fireEvent(result.getByTestId('today-content'), 'layout', {
    nativeEvent: { layout: { width: 358, height: 1000, x: 0, y: 0 } },
  });
  const hidden = { includeHiddenElements: true };

  // Law 7: the garment pieces arrive; the stage plate they land on never moves.
  expect(heroRiseLayers(result).length).toBeGreaterThan(0);
  for (const layer of heroRiseLayers(result)) {
    expect(layer).toMatchObject({ opacity: 0, transform: [{ translateY: spacing.xl }] });
  }
  expect(StyleSheet.flatten(result.getByTestId('today-stage', hidden).props.style))
    .not.toHaveProperty('transform');
  withSpring.mockRestore();
});

// The first-run runway covers Today while the outfit lands behind it; the rise waits until
// the runway has left, so the arrival is the thing people see.
test('the hero board holds its rise while the first-run runway covers it, then rises', async () => {
  // On the real clock a busy machine can outlast the wait for the runway to leave.
  jest.useFakeTimers();
  const withRunway = (showFirstGenerationOverlay: boolean) => ({
    state: { status: 'ready', snapshot: null, isRefreshing: false, lastFailure: null, phase: null,
      exhausted: false, showFirstGenerationOverlay },
    skipWait: jest.fn(async () => null),
  }) as unknown as RecommendationApplicationValue;
  const screen = (overlay: boolean) => providers(
    <RecommendationApplicationContext value={withRunway(overlay)}>
      <TodayScreen language="en" onOpenOutfitDetail={jest.fn()} onRefresh={jest.fn()}
        onAskAgain={jest.fn()} state={todayScreenState} />
    </RecommendationApplicationContext>,
  );
  const hidden = { includeHiddenElements: true };
  const result = await render(screen(true));
  await fireEvent(result.getByTestId('today-content', hidden), 'layout', {
    nativeEvent: { layout: { width: 358, height: 1000, x: 0, y: 0 } },
  });
  await fireEvent(result.getByTestId('today-stage', hidden), 'layout', {
    nativeEvent: { layout: { width: 358, height: 400, x: 0, y: 0 } },
  });
  expect(result.getByTestId('first-generation-runway')).toBeOnTheScreen();
  expect(heroRiseLayers(result).length).toBeGreaterThan(0);
  for (const layer of heroRiseLayers(result)) {
    expect(layer).toMatchObject({ opacity: 0, transform: [{ translateY: spacing.xl }] });
  }

  await result.rerender(screen(false));
  await waitFor(() => expect(result.queryByTestId('first-generation-runway', hidden)).toBeNull());
  await waitFor(() => expect(heroRiseLayers(result).every((layer) => (layer.opacity ?? 1) === 1)).toBe(true));
});

// ADR 0038: the look worn today leads Today until the dressing day turns at 04:00, drawn in the
// colours it was recorded in, with one text button back to kuyara's pick and one to return.
describe('the look worn today', () => {
  const hidden = { includeHiddenElements: true };
  const lookOf = (outfit: WornOutfit, pieceColors: WornPieceColors | null = null) => ({
    id: 'look-1', localProfileId: 'profile-1', dayKey: '2026-08-13', outfit, pieceColors,
    photoPath: null, wornAt: '2026-08-13T07:00:00.000Z', createdAt: '2026-08-13T07:00:00.000Z',
    updatedAt: '2026-08-13T07:00:00.000Z', deletedAt: null,
  });
  const withWorn = (outfit: WornOutfit, pieceColors: WornPieceColors | null = null) => ({
    state: { status: 'ready', snapshot: null, isRefreshing: false, lastFailure: null, phase: null,
      exhausted: false, showFirstGenerationOverlay: false },
    skipWait: jest.fn(async () => null),
    dressingDayKey: '2026-08-13',
    outfitHistory: { list: jest.fn(async () => []), day: jest.fn(async () => [lookOf(outfit, pieceColors)]),
      log: jest.fn() },
  }) as unknown as RecommendationApplicationValue;
  async function renderWorn(outfit: WornOutfit, onOpenOutfitDetail = jest.fn(),
    pieceColors: WornPieceColors | null = null) {
    const result = await render(providers(
      <RecommendationApplicationContext value={withWorn(outfit, pieceColors)}>
        <TodayScreen language="en" onOpenOutfitDetail={onOpenOutfitDetail} onRefresh={jest.fn()}
          onAskAgain={jest.fn()} state={todayScreenState} />
      </RecommendationApplicationContext>,
    ));
    await fireEvent(result.getByTestId('today-content'), 'layout', {
      nativeEvent: { layout: { width: 358, height: 1000, x: 0, y: 0 } },
    });
    return result;
  }
  const copy = messages.en.today.wornLook;

  test('a look worn as offered leads, opens its detail from the band, and gives way to kuyara\'s pick', async () => {
    if (todayScreenState.snapshot.recommendation.status !== 'recommended') throw new Error('fixture');
    const [first, second, third] = loadedPresentation().suggestions;
    const onOpenOutfitDetail = jest.fn();
    const result = await renderWorn(wornOutfitFrom(todayScreenState.snapshot.recommendation.outfits[1]),
      onOpenOutfitDetail);

    expect(await result.findByTestId(`today-primary-board-${second.id}`, hidden)).toBeOnTheScreen();
    expect(result.getByTestId('today-wearing')).toHaveTextContent(copy.wearing);
    expect(result.getByTestId('today-worn-stays')).toHaveTextContent(copy.staysUntilTomorrow);
    expect(result.getByTestId('today-archetype', hidden)).toHaveTextContent(second.title);
    // The alternates are the snapshot's other outfits: kuyara's pick and the third, nothing twice.
    const alternateIds = () => result.getAllByTestId(/^today-alternate-outfit:[^-]+$/).map(({ props }) => props.testID);
    expect(alternateIds()).toEqual([`today-alternate-${first.id}`, `today-alternate-${third.id}`]);
    await fireEvent.press(result.getByTestId('today-archetype', hidden));
    expect(onOpenOutfitDetail).toHaveBeenLastCalledWith(second.id, true, undefined);

    // The switch is a plain button in the accent ink, a full 44-point target, its words on the content edge.
    const toggle = result.getByTestId('today-worn-switch');
    expect(StyleSheet.flatten(toggle.props.style)).toMatchObject({
      minHeight: layout.minimumTouchTarget, marginLeft: -buttonGeometry.medium.paddingHorizontal,
    });
    expect(within(toggle).getByText(copy.showPick, hidden)).toHaveStyle({ color: lightTheme.colors.brandAccent });
    await fireEvent.press(result.getByRole('button', { name: copy.showPickAccessibilityLabel }));
    expect(await result.findByTestId(`today-primary-board-${first.id}`, hidden)).toBeOnTheScreen();
    expect(result.queryByTestId('today-wearing')).toBeNull();
    expect(result.queryByTestId('today-worn-stays')).toBeNull();
    expect(alternateIds()).toEqual([`today-alternate-${second.id}`, `today-alternate-${third.id}`]);
    await fireEvent.press(result.getByRole('button', { name: copy.showWornAccessibilityLabel }));
    expect(await result.findByTestId(`today-primary-board-${second.id}`, hidden)).toBeOnTheScreen();
    expect(result.getByTestId('today-wearing')).toBeOnTheScreen();
  });

  test('a look worn in other colours opens its outfit\'s detail in those colours', async () => {
    if (todayScreenState.snapshot.recommendation.status !== 'recommended') throw new Error('fixture');
    const second = loadedPresentation().suggestions[1];
    const onOpenOutfitDetail = jest.fn();
    const worn = wornOutfitFrom(todayScreenState.snapshot.recommendation.outfits[1], 'manual');
    const [slot] = Object.keys(worn.garments);
    const recorded = { ...garmentSwatchesBySlot(second.palette), [slot]: 'plum' };
    const result = await renderWorn(worn, onOpenOutfitDetail, recorded);
    expect(await result.findByTestId(`today-primary-board-${second.id}`, hidden)).toBeOnTheScreen();
    await fireEvent.press(result.getByTestId('today-archetype', hidden));
    expect(onOpenOutfitDetail).toHaveBeenLastCalledWith(second.id, true, recorded);
  });

  // The other pieces' colours resolve around the painted ones, so a look that differs anywhere
  // travels whole: the jumpsuit's black would otherwise resolve to navy beside the forest jacket.
  test('a look that differs in one colour opens its detail in every recorded colour', async () => {
    if (todayScreenState.snapshot.recommendation.status !== 'recommended') throw new Error('fixture');
    const third = loadedPresentation().suggestions[2];
    const onOpenOutfitDetail = jest.fn();
    const recorded = { ...garmentSwatchesBySlot(third.palette), one_piece: 'black', outer_layer: 'forest',
      footwear: 'black' } as const;
    const result = await renderWorn(wornOutfitFrom(todayScreenState.snapshot.recommendation.outfits[2], 'manual'),
      onOpenOutfitDetail, recorded);
    expect(await result.findByTestId(`today-primary-board-${third.id}`, hidden)).toBeOnTheScreen();
    await fireEvent.press(result.getByTestId('today-archetype', hidden));
    expect(onOpenOutfitDetail).toHaveBeenLastCalledWith(third.id, true, recorded);
  });

  test('a look the reader changed leads as their outfit and is not a control', async () => {
    if (coldTodayScreenState.kind !== 'loaded'
      || coldTodayScreenState.snapshot.recommendation.status !== 'recommended') throw new Error('fixture');
    const onOpenOutfitDetail = jest.fn();
    const result = await renderWorn(wornOutfitFrom(coldTodayScreenState.snapshot.recommendation.outfits[0], 'manual'),
      onOpenOutfitDetail);

    expect(await result.findByTestId('today-primary-board-worn-look-1', hidden)).toBeOnTheScreen();
    expect(result.getByTestId('today-archetype', hidden)).toHaveTextContent(messages.en.today.manualMix.title);
    await fireEvent.press(result.getByTestId('today-archetype', hidden));
    expect(onOpenOutfitDetail).not.toHaveBeenCalled();
    expect(result.queryByRole('button', { name: new RegExp(messages.en.today.manualMix.title) })).toBeNull();
  });
});

// A cold launch swaps the placeholder for the loaded screen while that screen is still being
// drawn; the hero's rise waits for its stage to be laid out, so it is seen rather than spent.
test('the first hero rise waits until its stage has laid out', async () => {
  const hidden = { includeHiddenElements: true };
  const result = await render(providers(
    <TodayScreen language="en" onOpenOutfitDetail={jest.fn()} onRefresh={jest.fn()}
      onAskAgain={jest.fn()} state={todayScreenState} />,
  ));
  expect(heroRiseLayers(result).length).toBeGreaterThan(0);
  for (const layer of heroRiseLayers(result)) {
    expect(layer).toMatchObject({ opacity: 0, transform: [{ translateY: spacing.xl }] });
  }

  await fireEvent(result.getByTestId('today-stage', hidden), 'layout', {
    nativeEvent: { layout: { width: 358, height: 400, x: 0, y: 0 } },
  });
  await waitFor(() => expect(heroRiseLayers(result).every((layer) => (layer.opacity ?? 1) === 1)).toBe(true));
});

// A cold launch draws Today under the launch curtain; the hero rises as the curtain lifts,
// so the arrival is seen rather than spent behind it.
test('the hero rise waits for the launch curtain to start lifting', async () => {
  const hidden = { includeHiddenElements: true };
  const screen = (revealing: boolean) => providers(
    <LaunchRevealContext value={{ revealing, done: false }}>
      <TodayScreen language="en" onOpenOutfitDetail={jest.fn()} onRefresh={jest.fn()}
        onAskAgain={jest.fn()} state={todayScreenState} />
    </LaunchRevealContext>,
  );
  const result = await render(screen(false));
  await fireEvent(result.getByTestId('today-stage', hidden), 'layout', {
    nativeEvent: { layout: { width: 358, height: 400, x: 0, y: 0 } },
  });
  expect(heroRiseLayers(result).length).toBeGreaterThan(0);
  for (const layer of heroRiseLayers(result)) {
    expect(layer).toMatchObject({ opacity: 0, transform: [{ translateY: spacing.xl }] });
  }

  await result.rerender(screen(true));
  await waitFor(() => expect(heroRiseLayers(result).every((layer) => (layer.opacity ?? 1) === 1)).toBe(true));
});

// ADR 0020's hand-off: while the first-run runway covers Today, the words around the stage
// wait unseen, and they arrive in reading order once it leaves. With no runway they are
// drawn at rest, as they always are.
test('the words around the stage wait under the first-run runway and arrive once it leaves', async () => {
  // On the real clock a busy machine can outlast the wait for the runway to leave.
  jest.useFakeTimers();
  const withRunway = (showFirstGenerationOverlay: boolean) => ({
    state: { status: 'ready', snapshot: null, isRefreshing: false, lastFailure: null, phase: null,
      exhausted: false, showFirstGenerationOverlay },
    skipWait: jest.fn(async () => null),
  }) as unknown as RecommendationApplicationValue;
  const screen = (overlay: boolean) => providers(
    <RecommendationApplicationContext value={withRunway(overlay)}>
      <TodayScreen language="en" onOpenOutfitDetail={jest.fn()} onRefresh={jest.fn()}
        onAskAgain={jest.fn()} state={todayScreenState} />
    </RecommendationApplicationContext>,
  );
  const hidden = { includeHiddenElements: true };
  // The nearest wrapper that carries an arrival's opacity.
  const words = (testID: string) => {
    for (let node = result.getByTestId(testID, hidden).parent; node; node = node.parent) {
      const style = StyleSheet.flatten(node.props.style) ?? {};
      if ('opacity' in style) return style;
    }
    return {};
  };
  const result = await render(screen(true));
  for (const testID of ['today-top-row', 'today-title', 'today-provenance', 'today-alternates-heading']) {
    expect(words(testID)).toMatchObject({ opacity: 0 });
  }

  await result.rerender(screen(false));
  await waitFor(() => expect(result.queryByTestId('first-generation-runway', hidden)).toBeNull());
  await waitFor(() => expect(words('today-title').opacity ?? 1).toBe(1));

  const plain = await render(providers(
    <TodayScreen language="en" onOpenOutfitDetail={jest.fn()} onRefresh={jest.fn()}
      onAskAgain={jest.fn()} state={todayScreenState} />,
  ));
  // At rest no arrival wraps the header: only the scroll depth (S23) stands between it and the content.
  expect(plain.getByTestId('today-top-row').parent!.parent!.props.testID).toBe('today-content');
});

test('a new suggestion re-mounts the hero board, and the same one back leaves it still', async () => {
  const { recommendation } = todayScreenState.snapshot;
  if (recommendation.status !== 'recommended') {
    throw new Error('Expected the Today fixture to contain a recommendation.');
  }
  // One dimension changes: the primary option's identity. The alternates keep their own
  // keys, so anything that mounts a second time did so because the primary key changed.
  const renewed: TodayScreenState = {
    ...todayScreenState,
    snapshot: {
      ...todayScreenState.snapshot,
      recommendation: {
        ...recommendation,
        outfits: [
          { ...recommendation.outfits[0], optionId: 'renewed-outfit' },
          ...recommendation.outfits.slice(1),
        ],
      },
    },
  };
  const screen = (state: TodayScreenState) => providers(
    <TodayScreen language="en" onOpenOutfitDetail={jest.fn()} onRefresh={jest.fn()}
    onAskAgain={jest.fn()} state={state} />,
  );
  const heroMounts = () => mockBoardMounts.filter((id) => id.startsWith('today-primary-board-'));

  mockBoardMounts.length = 0;
  const result = await render(screen(todayScreenState));
  expect(heroMounts()).toEqual([`today-primary-board-${todayOutfitId(1)}`]);

  // A refresh that returns the same outfit must not replay the rise.
  await result.rerender(screen(todayScreenState));
  expect(heroMounts()).toEqual([`today-primary-board-${todayOutfitId(1)}`]);

  await result.rerender(screen(renewed));
  expect(heroMounts()).toEqual([
    `today-primary-board-${todayOutfitId(1)}`,
    'today-primary-board-renewed-outfit',
  ]);
});

// Law 7's exit: a new outfit takes the old one off the stage first. The old board drops one
// small step and fades on `fast` as one view, and the new pieces rise once that has played.
test('a new outfit rises once the outfit it replaces has dropped away', async () => {
  const { recommendation } = todayScreenState.snapshot;
  if (recommendation.status !== 'recommended') throw new Error('Expected a recommendation.');
  const renewed: TodayScreenState = {
    ...todayScreenState,
    snapshot: {
      ...todayScreenState.snapshot,
      recommendation: {
        ...recommendation,
        outfits: [{ ...recommendation.outfits[0], optionId: 'renewed-outfit' }, ...recommendation.outfits.slice(1)],
      },
    },
  };
  const screen = (state: TodayScreenState) => providers(
    <TodayScreen language="en" onOpenOutfitDetail={jest.fn()} onRefresh={jest.fn()}
      onAskAgain={jest.fn()} state={state} />,
  );
  const hidden = { includeHiddenElements: true };
  const { fast, stagger } = lightTheme.motion;
  const withDelay = jest.spyOn(Reanimated, 'withDelay');
  try {
    const result = await render(screen(todayScreenState));
    await fireEvent(result.getByTestId('today-stage', hidden), 'layout', {
      nativeEvent: { layout: { width: 358, height: 400, x: 0, y: 0 } },
    });
    const delays = () => withDelay.mock.calls.map(([delay]) => delay);
    // The first outfit rises at once.
    await waitFor(() => expect(delays().length).toBeGreaterThan(0));
    expect(Math.min(...delays())).toBe(0);
    expect(result.queryByTestId('today-leaving-board', hidden)).toBeNull();

    withDelay.mockClear();
    // Hold the fade without reporting completion, to read the leaving board: whole in its
    // first frame, at rest, then one fade on `fast`.
    const withTiming = jest.spyOn(Reanimated, 'withTiming').mockImplementation((toValue) => toValue);
    try {
      await result.rerender(screen(renewed));
      const leaving = result.getByTestId('today-leaving-board', hidden);
      expect(withTiming).toHaveBeenCalledWith(1, { duration: fast, easing: expect.anything() }, expect.any(Function));
      expect(StyleSheet.flatten(leaving.parent!.props.style)).toMatchObject({
        opacity: 1, transform: [{ translateY: 0 }],
      });
    } finally {
      withTiming.mockRestore();
    }
    await waitFor(() => expect(delays().length).toBeGreaterThan(0));
    expect(Math.min(...delays())).toBe(fast);
    for (const delay of delays()) expect((delay - fast) % stagger).toBe(0);
  } finally {
    withDelay.mockRestore();
  }
});

describe('the leaving board on a re-ask', () => {
  const { recommendation } = todayScreenState.snapshot;
  if (recommendation.status !== 'recommended') throw new Error('Expected a recommendation.');
  const withPrimary = (optionId: string): TodayScreenState => ({
    ...todayScreenState,
    snapshot: {
      ...todayScreenState.snapshot,
      recommendation: {
        ...recommendation,
        outfits: [{ ...recommendation.outfits[0], optionId }, ...recommendation.outfits.slice(1)],
      },
    },
  });
  const screen = (state: TodayScreenState) => providers(
    <TodayScreen language="en" onOpenOutfitDetail={jest.fn()} onRefresh={jest.fn()}
      onAskAgain={jest.fn()} state={state} />,
  );
  const hidden = { includeHiddenElements: true };
  const leavingMounts = () => mockBoardMounts.filter((id) => id === 'today-leaving-board');

  // The board that is leaving never reports that it has left while a loading or error screen
  // stands in for Today, so it must not wait there to drop in again.
  test.each(['loading', 'unavailable'] as const)(
    'a %s interlude forgets the outfit that was leaving',
    async (kind) => {
      const interlude: TodayScreenState = kind === 'loading' ? { kind } : unavailableTodayState(null);
      const withTiming = jest.spyOn(Reanimated, 'withTiming').mockImplementation((toValue) => toValue);
      try {
        const result = await render(screen(todayScreenState));
        await result.rerender(screen(withPrimary('renewed-outfit')));
        expect(result.getByTestId('today-leaving-board', hidden)).toBeOnTheScreen();

        await result.rerender(providers(
          <TodayScreen language="en" onOpenOutfitDetail={jest.fn()} onRefresh={jest.fn()}
            onAskAgain={jest.fn()} state={interlude} />,
        ));
        await result.rerender(screen(withPrimary('renewed-outfit')));
        expect(result.queryByTestId('today-leaving-board', hidden)).toBeNull();
      } finally {
        withTiming.mockRestore();
      }
    },
  );

  // The interlude unmounted the board, so the outfit before it is not on screen to drop away:
  // a new outfit after it rises on its own, with no leaving board above it.
  test.each(['loading', 'unavailable'] as const)(
    'a new outfit after a %s interlude drops nothing away',
    async (kind) => {
      const interlude: TodayScreenState = kind === 'loading' ? { kind } : unavailableTodayState(null);
      const withTiming = jest.spyOn(Reanimated, 'withTiming').mockImplementation((toValue) => toValue);
      try {
        const result = await render(screen(todayScreenState));
        await result.rerender(providers(
          <TodayScreen language="en" onOpenOutfitDetail={jest.fn()} onRefresh={jest.fn()}
            onAskAgain={jest.fn()} state={interlude} />,
        ));
        await result.rerender(screen(withPrimary('after-interlude')));
        expect(result.queryByTestId('today-leaving-board', hidden)).toBeNull();
      } finally {
        withTiming.mockRestore();
      }
    },
  );

  // B arrives while A is still leaving, so B was never drawn: it must not appear at full
  // opacity only to drop away again. A keeps leaving and C rises after it.
  test('an outfit replaced before it was drawn never becomes the leaving board', async () => {
    const withTiming = jest.spyOn(Reanimated, 'withTiming').mockImplementation((toValue) => toValue);
    try {
      mockBoardMounts.length = 0;
      const result = await render(screen(todayScreenState));
      await result.rerender(screen(withPrimary('second-outfit')));
      expect(leavingMounts()).toHaveLength(1);
      await result.rerender(screen(withPrimary('third-outfit')));
      expect(leavingMounts()).toHaveLength(1);
      expect(mockBoardMounts).toContain('today-primary-board-third-outfit');
      expect(mockBoardMounts).toContain('today-primary-board-second-outfit');
    } finally {
      withTiming.mockRestore();
    }
  });

  test('the leaving board takes the frame of the stage it leaves, not its own height', async () => {
    const withTiming = jest.spyOn(Reanimated, 'withTiming').mockImplementation((toValue) => toValue);
    try {
      const result = await render(screen(todayScreenState));
      await fireEvent(result.getByTestId('today-content'), 'layout', {
        nativeEvent: { layout: { width: 358, height: 900, x: 0, y: 0 } },
      });
      await result.rerender(screen(withPrimary('renewed-outfit')));
      const stage = StyleSheet.flatten(result.getByTestId('today-stage', hidden).props.style);
      const frame = StyleSheet.flatten(result.getByTestId('today-leaving-board', hidden).parent!.parent!.props.style);
      expect(frame).toMatchObject({ height: stage.height, width: stage.width, justifyContent: 'center' });
    } finally {
      withTiming.mockRestore();
    }
  });
});

test('a new outfit crossfades its title rather than snapping it', async () => {
  const { recommendation } = todayScreenState.snapshot;
  if (recommendation.status !== 'recommended') throw new Error('Expected a recommendation.');
  const [first, second, ...rest] = recommendation.outfits;
  const renewed: TodayScreenState = {
    ...todayScreenState,
    snapshot: {
      ...todayScreenState.snapshot,
      recommendation: { ...recommendation, outfits: [second, first, ...rest] },
    },
  };
  const title = (state: TodayScreenState) => {
    const presentation = createTodayPresentation(state, 'en', false, 'celsius', fixtureNow);
    if (presentation.kind !== 'loaded') throw new Error('Expected loaded Today presentation.');
    return presentation.suggestions[0].title;
  };
  expect(title(renewed)).not.toBe(title(todayScreenState));
  const screen = (state: TodayScreenState) => providers(
    <TodayScreen language="en" onOpenOutfitDetail={jest.fn()} onRefresh={jest.fn()}
      onAskAgain={jest.fn()} state={state} />,
  );
  const withTiming = jest.spyOn(Reanimated, 'withTiming');
  const result = await render(screen(todayScreenState));
  withTiming.mockClear();

  await result.rerender(screen(renewed));
  expect(withTiming).toHaveBeenCalledWith(0, { duration: lightTheme.motion.fast, easing: expect.anything() }, expect.any(Function));
  expect(withTiming).toHaveBeenCalledWith(1, { duration: lightTheme.motion.normal, easing: expect.anything() });
  expect(result.getByTestId('today-archetype', { includeHiddenElements: true }))
    .toHaveTextContent(title(renewed));
  withTiming.mockRestore();
});

test('the save that owns the last piece fires success once and settles the board', async () => {
  const success = jest.spyOn(haptics, 'success').mockImplementation(() => undefined);
  const { pieces } = loadedPresentation().suggestions[0];
  // No colour family on a record matches on type alone, so each record owns its piece.
  const owned = (count: number): WardrobeItem[] => pieces.slice(0, count).map(({ garmentTypeId }, index) => ({
    ...todayWardrobeItems[0], id: `owned-${index}`, entryState: 'owned', colorFamily: null,
    garmentTypeId: garmentTypeId as WardrobeItem['garmentTypeId'],
  }));
  const detail = (items: readonly WardrobeItem[]) => providers(
    <OutfitDetailScreen
      language="en"
      onEditPiece={() => undefined}
      state={todayScreenState}
      suggestionId={todayOutfitId(1)}
      wardrobeItems={items}
    />,
  );

  const result = await render(detail(owned(pieces.length - 1)));
  expect(success).not.toHaveBeenCalled();
  await result.rerender(detail(owned(pieces.length)));
  expect(success).toHaveBeenCalledTimes(1);
  // A later render with the same Closet is not a second moment.
  await result.rerender(detail(owned(pieces.length)));
  expect(success).toHaveBeenCalledTimes(1);

  success.mockRestore();
});

test('Today keeps outfit ownership state and actions hidden', async () => {
  const result = await render(providers(
    <WardrobeApplicationContext value={{
      state: {
        status: 'ready',
        items: todayWardrobeItems,
        isRefreshing: false,
        isMutating: false,
        refreshFailure: null,
      },
      refresh: async () => undefined,
      getItem: async () => null,
      preparePhoto: async () => null,
      discardStagedPhoto: async () => undefined,
      resolvePhotoUri: () => null,
      createItem: jest.fn(),
      updateItem: jest.fn(),
      softDeleteItem: jest.fn(),
      seedEmptyCloset: jest.fn(),
    }}>
      <TodayScreen
        language="en"
        onOpenOutfitDetail={() => undefined}

        onRefresh={() => undefined} onAskAgain={jest.fn()}
        state={todayScreenState}
      />
    </WardrobeApplicationContext>,
  ));

  expect(result.queryByRole('button', {
    name: messages.en.today.ownershipOwnedAction,
  })).not.toBeOnTheScreen();
  expect(result.queryByRole('button', {
    name: messages.en.today.ownershipWantedAction,
  })).not.toBeOnTheScreen();
  expect(result.queryAllByTestId(/^outfit-detail-ownership-/)).toHaveLength(0);
});

test('an unavailable recommendation keeps header and weather while replacing suggestions with local copy', async () => {
  const recommendation = todayScreenState.snapshot.recommendation;
  if (recommendation.status !== 'recommended') throw new Error('Expected fixture recommendation.');
  const state = {
    kind: 'loaded' as const,
    isRefreshing: false,
    refreshFailed: false,
    snapshot: {
      ...todayScreenState.snapshot,
      recommendation: {
        status: 'unavailable' as const,
        requirements: recommendation.requirements,
        failure: {
          status: 'failure' as const,
          reasonCodes: ['no_valid_composition'] as const,
          missingSlots: [],
          unmetRequirements: [],
          bestObservedEvidence: [],
          consideredCandidateKeys: [],
        },
      },
    },
  };
  const result = await render(providers(
    <TodayScreen
      language="en"
      onOpenOutfitDetail={() => undefined}

      onRefresh={() => undefined} onAskAgain={jest.fn()}
      state={state}
    />,
  ));

  expect(result.getByText('Istanbul')).toBeOnTheScreen();
  expect(result.getByTestId('today-title')).toBeOnTheScreen();
  expect(result.queryByTestId('today-weather-card')).not.toBeOnTheScreen();
  expect(result.getByRole('alert', {
    name: `${messages.en.today.noOutfitTitle}. ${messages.en.today.noOutfitBody}`,
  })).toBeOnTheScreen();
  expect(result.queryByTestId('today-outfit-list')).not.toBeOnTheScreen();
  // A day with nothing to show cannot offer to show another of it.
  expect(result.queryByTestId('today-regenerate')).not.toBeOnTheScreen();
});

describe.each(['en', 'tr'] as const)('%s first generation', (language: SupportedLanguage) => {
  test('waits on a skeleton garment board whose status line, not its motion, is the state', async () => {
    const result = await render(providers(
      <TodayScreen
        language={language}
        onOpenOutfitDetail={() => undefined}
        onRefresh={() => undefined} onAskAgain={jest.fn()}
        state={{ kind: 'loading' }}
      />,
      lightTheme,
      language,
    ));
    await fireEvent(result.getByTestId('today-loading-screen'), 'layout', {
      nativeEvent: { layout: { width: 358, height: 1000, x: 0, y: 0 } },
    });
    const hidden = { includeHiddenElements: true };

    expect(result.getByTestId('today-loading-screen')).toBeOnTheScreen();
    expect(result.queryByTestId('today-stretchy-header')).not.toBeOnTheScreen();
    // The wait says what is being prepared, above the placeholders.
    const intro = within(result.getByTestId('today-loading-intro'));
    expect(intro.getByRole('header', { name: messages[language].today.loadingTitle }))
      .toBeOnTheScreen();
    expect(intro.getByText(messages[language].today.loadingBody)).toBeOnTheScreen();
    expect(StyleSheet.flatten(result.getByTestId('today-skeleton-stage', hidden).props.style))
      .toMatchObject({ backgroundColor: lightTheme.colors.stage, borderRadius: 26 });

    // The placeholders stand in for a hero that does not exist yet, so assistive
    // technology is given the status line alone.
    const board = result.getByTestId('today-skeleton-board', hidden);
    const boardStyle = StyleSheet.flatten(board.props.style);
    expect(boardStyle).toMatchObject({ width: 358 });
    expect(boardStyle.height).toBeGreaterThan(0);
    expect(isHiddenFromAccessibility(board)).toBe(true);
    const status = result.getByTestId('today-generating-status');
    expect(status).toHaveTextContent(messages[language].today.generatingStatus);
    expect(status.props.accessibilityLiveRegion).toBe('polite');
    expect(messages[language].today.generatingStatus).not.toContain('!');
  });

  test('says the wait is taking longer once it passes the threshold, and only then', async () => {
    jest.useFakeTimers();
    try {
      const result = await render(providers(
        <TodayScreen
          language={language}
          onOpenOutfitDetail={() => undefined}
          onRefresh={() => undefined} onAskAgain={jest.fn()}
          state={{ kind: 'loading' }}
        />,
        lightTheme,
        language,
      ));
      const copy = messages[language].today;

      await act(async () => { jest.advanceTimersByTime(7_000); });
      expect(result.getByTestId('today-generating-status')).toHaveTextContent(copy.generatingStatus);

      await act(async () => { jest.advanceTimersByTime(2_000); });
      const status = result.getByTestId('today-generating-status');
      expect(status).toHaveTextContent(copy.generatingLongWaitStatus);
      expect(copy.generatingLongWaitStatus.startsWith(copy.generatingStatus)).toBe(true);
      expect(copy.generatingLongWaitStatus).not.toContain('!');
    } finally {
      jest.useRealTimers();
    }
  });

  test('never calls the wait for the day question a long generation, and times one from the answer', async () => {
    jest.useFakeTimers();
    try {
      const screen = (awaitingDayQuestion: boolean) => providers(
        <TodayScreen
          awaitingDayQuestion={awaitingDayQuestion}
          language={language}
          onOpenOutfitDetail={() => undefined}
          onRefresh={() => undefined} onAskAgain={jest.fn()}
          state={{ kind: 'loading' }}
        />,
        lightTheme,
        language,
      );
      const result = await render(screen(true));
      const copy = messages[language].today;

      // Nothing is generating while the sheet waits for the person's answer.
      await act(async () => { jest.advanceTimersByTime(30_000); });
      expect(result.getByTestId('today-generating-status')).toHaveTextContent(copy.generatingStatus);
      expect(result.getByTestId('today-generating-status'))
        .not.toHaveTextContent(copy.generatingLongWaitStatus);

      // The answer starts the generation, and the long wait is timed from that point.
      await result.rerender(screen(false));
      await act(async () => { jest.advanceTimersByTime(7_000); });
      expect(result.getByTestId('today-generating-status'))
        .not.toHaveTextContent(copy.generatingLongWaitStatus);
      await act(async () => { jest.advanceTimersByTime(2_000); });
      expect(result.getByTestId('today-generating-status'))
        .toHaveTextContent(copy.generatingLongWaitStatus);
    } finally {
      jest.useRealTimers();
    }
  });
});

// Law 7's press feedback reaches the hero board as it reaches the alternates below it: a
// held board scales on the fast role, and the pressed dim stays the non-motion signal.
test('the hero board answers a press with the press scale on the fast role', async () => {
  const hidden = { includeHiddenElements: true };
  const withTiming = jest.spyOn(jest.requireMock('react-native-reanimated'), 'withTiming');
  const result = await render(providers(
    <TodayScreen language="en" onOpenOutfitDetail={jest.fn()}
      onRefresh={jest.fn()} onAskAgain={jest.fn()} state={todayScreenState} />,
  ));
  withTiming.mockClear();

  fireEvent(result.getByTestId('today-stage', hidden), 'pressIn');

  expect(withTiming).toHaveBeenCalledWith(0.97, { duration: lightTheme.motion.fast });
  withTiming.mockRestore();
});

test('the skeleton placeholders breathe on the ambient moderate step', async () => {
  const hidden = { includeHiddenElements: true };
  const timing = jest.spyOn(Animated, 'timing');
  const skeletonOpacity = async (theme: KuyaraTheme) => {
    const result = await render(providers(
      <TodayScreen
        language="en"
        onOpenOutfitDetail={() => undefined}
        onRefresh={() => undefined} onAskAgain={jest.fn()}
        state={{ kind: 'loading' }}
      />,
      theme,
    ));
    return StyleSheet.flatten(result.getByTestId('today-skeleton-board', hidden).props.style).opacity;
  };

  const breathing = await skeletonOpacity(lightTheme);

  expect(lightTheme.motion.ambient.moderate).toBeGreaterThan(0);
  // Each leg of the wait breath is the moderate step, a 2000 ms breath, the cycle band
  // Ding and Kyung (JCR 2026) measured as the shortest perceived wait. One native timing
  // plays both legs.
  const breaths = timing.mock.calls.map(([, config]) => config.duration);
  expect(breaths.length).toBeGreaterThan(0);
  expect(new Set(breaths)).toEqual(new Set([2 * lightTheme.motion.ambient.moderate]));
  timing.mockRestore();
  expect(breathing).toBeCloseTo(AMBIENT_PULSE_FLOOR * PLACEHOLDER_REST);
});

test('accessibility XXXL keeps the whole generating status line and the skeleton board', async () => {
  Dimensions.set({ window: { ...originalDimensions, width: 390, fontScale: 3.1 } });
  const result = await render(providers(
    <TodayScreen
      language="en"
      onOpenOutfitDetail={() => undefined}
      onRefresh={() => undefined} onAskAgain={jest.fn()}
      state={{ kind: 'loading' }}
    />,
  ));
  await fireEvent(result.getByTestId('today-loading-screen'), 'layout', {
    nativeEvent: { layout: { width: 358, height: 1000, x: 0, y: 0 } },
  });

  const status = result.getByTestId('today-generating-status');
  expect(status).toHaveTextContent(messages.en.today.generatingStatus);
  expect(status.props.numberOfLines).toBeUndefined();
  // The board is drawn, not typeset, so the largest text size never shrinks or clips it.
  const board = StyleSheet.flatten(
    result.getByTestId('today-skeleton-board', { includeHiddenElements: true }).props.style,
  );
  expect(board).toMatchObject({ width: 358 });
  expect(board.height).toBeGreaterThan(0);
  expect(StyleSheet.flatten(result.getByTestId('today-generating-status-row').props.style))
    .toMatchObject({ marginTop: spacing.md });
});

test('Today explains a missing active location and opens the existing location picker', async () => {
  mockPush.mockClear();
  const result = await render(providers(
    <TodayScreen
      language="en"
      onOpenOutfitDetail={() => undefined}

      onRefresh={() => undefined} onAskAgain={jest.fn()}
      state={{ kind: 'unavailable' }}
    />,
    lightTheme,
    'en',
    null,
  ));

  expect(result.getByTestId('today-no-location')).toBeOnTheScreen();
  expect(result.getByText(messages.en.today.noLocationTitle)).toBeOnTheScreen();
  expect(result.getByText(messages.en.today.noLocationBody)).toBeOnTheScreen();
  const chooseLocation = result.getByRole('button', {
    name: messages.en.today.chooseLocationAction,
  });
  await fireEvent.press(chooseLocation);
  // A quick double tap opens one picker.
  await fireEvent.press(chooseLocation);
  expect(mockPush).toHaveBeenCalledTimes(1);
  expect(mockPush).toHaveBeenCalledWith('/weather/location');
});

test('Today keeps the generic unavailable copy for failures with an active location', async () => {
  const result = await render(providers(
    <TodayScreen
      language="en"
      onOpenOutfitDetail={() => undefined}

      onRefresh={() => undefined} onAskAgain={jest.fn()}
      state={{ kind: 'unavailable' }}
    />,
  ));

  expect(result.getByTestId('today-unavailable-screen')).toBeOnTheScreen();
  expect(result.getByText(messages.en.today.unavailableTitle)).toBeOnTheScreen();
  expect(result.getByText(messages.en.today.unavailableBody)).toBeOnTheScreen();
  expect(result.queryByTestId('today-no-location')).not.toBeOnTheScreen();
});

// Law 7: the unavailable card arrives once, the way the loaded content does, never cutting in.
test('the unavailable card enters rather than appearing mid-screen', async () => {
  // The test mock lands every spring at once; hold the landing to read the first frame.
  const withSpring = jest.spyOn(Reanimated, 'withSpring').mockImplementation((toValue) => toValue);
  const result = await render(providers(
    <TodayScreen language="en" onOpenOutfitDetail={() => undefined}
      onRefresh={() => undefined} onAskAgain={jest.fn()} state={{ kind: 'unavailable' }} />,
  ));
  expect(StyleSheet.flatten(result.getByTestId('today-unavailable-screen').parent!.props.style))
    .toMatchObject({ opacity: 0, transform: [{ translateY: spacing.md }] });
  withSpring.mockRestore();
});

// The route composes the cause into the state. Being offline is the one cause the user can
// act on differently and says so; every other cause keeps the generic copy, and all of them
// reach the same screen with the same retry.
test('a classified unavailable state keeps the generic copy unless the cause is being offline', async () => {
  for (const failure of failureCategories) {
    const offline = failure === 'offline';
    const result = await render(providers(
      <TodayScreen
        language="en"
        onOpenOutfitDetail={() => undefined}

        onRefresh={() => undefined} onAskAgain={jest.fn()}
        state={{ kind: 'unavailable', failure }}
      />,
    ));

    expect(result.getByTestId('today-unavailable-screen')).toBeOnTheScreen();
    expect(result.getByText(
      offline ? messages.en.weather.offlineTitle : messages.en.today.unavailableTitle,
    )).toBeOnTheScreen();
    expect(result.getByText(
      offline ? messages.en.weather.offlineBody : messages.en.today.unavailableBody,
    )).toBeOnTheScreen();
    expect(
      result.getByRole('button', { name: messages.en.today.refreshAction }),
    ).toBeOnTheScreen();
    expect(result.queryByTestId('today-no-location')).not.toBeOnTheScreen();
  }
});

// Without it the failure screen is a dead end: it states the failure and offers nothing.
test('the unavailable retry refreshes in place instead of opening the location picker', async () => {
  mockPush.mockClear();
  const onRefresh = jest.fn();
  const result = await render(providers(
    <TodayScreen
      language="en"
      onOpenOutfitDetail={() => undefined}
      onRefresh={onRefresh} onAskAgain={jest.fn()}
      state={{ kind: 'unavailable', failure: 'unavailable' }}
    />,
  ));

  await fireEvent.press(
    result.getByRole('button', { name: messages.en.today.refreshAction }),
  );
  expect(onRefresh).toHaveBeenCalledTimes(1);
  expect(mockPush).not.toHaveBeenCalled();
});

test('the route composition omits the cause when there is none to report', () => {
  expect(unavailableTodayState(null)).toEqual({ kind: 'unavailable' });
  expect(unavailableTodayState('offline')).toEqual({ kind: 'unavailable', failure: 'offline' });
});

// The end-to-end flows assert that onboarding lands on Today, so the container id
// has to survive every branch. It previously existed only on the populated path,
// and a fresh install with no location selected renders the unavailable one.
test('every Today state carries the stable today-screen container id', async () => {
  for (const state of [
    { kind: 'loading' },
    { kind: 'unavailable' },
  ] as const) {
    const result = await render(providers(
      <TodayScreen
        language="en"
        onOpenOutfitDetail={() => undefined}

        onRefresh={() => undefined} onAskAgain={jest.fn()}
        state={state}
      />,
    ));

    expect(result.getByTestId('today-screen')).toBeOnTheScreen();
    expect(result.getByTestId(`today-${state.kind}-screen`)).toBeOnTheScreen();
  }
});

// On iOS an `accessible` view is one accessibility element and nothing inside it can be
// focused, so a card that reads its text as one element keeps its action beside that element.
const insideAccessibleElement = (node: { parent: unknown }): boolean => {
  type Node = { props?: { accessible?: boolean }; parent: unknown };
  for (let at = node.parent as Node | null; at; at = at.parent as Node | null) {
    if (at.props?.accessible === true) return true;
  }
  return false;
};

test.each([
  ['no-location', null, 'noLocationTitle', 'noLocationBody', 'chooseLocationAction', 'today-no-location'],
  ['unavailable', todayScreenState.snapshot.activeLocation, 'unavailableTitle', 'unavailableBody', 'refreshAction',
    'today-unavailable-screen'],
] as const)('the %s card reads its text as one element and its action as another', async (
  _kind, activeLocation, titleKey, bodyKey, actionKey, cardTestID,
) => {
  const copy = messages.en.today;
  const result = await render(providers(
    <TodayScreen
      language="en"
      onOpenOutfitDetail={() => undefined}
      onRefresh={() => undefined} onAskAgain={jest.fn()}
      state={{ kind: 'unavailable' }}
    />,
    lightTheme,
    'en',
    activeLocation,
  ));

  const text = result.getByRole('alert');
  expect(text).toHaveProp('accessible', true);
  expect(text).toHaveProp('accessibilityLabel', `${copy[titleKey]}. ${copy[bodyKey]}`);
  expect(within(text).queryByRole('button')).toBeNull();

  const action = result.getByRole('button', { name: copy[actionKey] });
  expect(action).toHaveProp('accessibilityLabel', copy[actionKey]);
  expect(insideAccessibleElement(action)).toBe(false);
  // Both stay on the one card.
  expect(within(result.getByTestId(cardTestID)).getByRole('button', { name: copy[actionKey] })).toBe(action);
});

describe.each(['en', 'tr'] as const)('%s Today section headings', (language: SupportedLanguage) => {
  test('uses localized sentence-case bodyStrong headers', async () => {
    const result = await render(providers(
      <TodayScreen
        language={language}
        onOpenOutfitDetail={() => undefined}

        onRefresh={() => undefined} onAskAgain={jest.fn()}
        state={todayScreenState}
      />,
      lightTheme,
      language,
    ));

    // The mockup's Today has one section heading, over the alternates; the primary
    // outfit is introduced by the stage itself, not by a "Recommended today" header.
    for (const heading of [messages[language].today.otherOptionsHeading]) {
      const element = result.getByRole('header', { name: heading });
      expect(StyleSheet.flatten(element.props.style)).toMatchObject({
        color: lightTheme.colors.textPrimary,
        fontSize: typography.bodyStrong.fontSize,
        fontWeight: typography.bodyStrong.fontWeight,
      });
    }
  });
});

test('pull-to-refresh invokes refresh with haptic feedback and preserves Screen inset ownership', async () => {
  const onRefresh = jest.fn();
  const impact = jest.spyOn(haptics, 'impactLight').mockImplementation(() => undefined);
  const result = await render(providers(
    <TodayScreen language="en" onOpenOutfitDetail={jest.fn()} onRefresh={onRefresh}
    onAskAgain={jest.fn()} state={todayScreenState} />,
  ));
  const refreshControl = result.getByTestId('today-screen').props.refreshControl;
  expect(refreshControl.props.refreshing).toBe(false);
  expect(refreshControl.props.progressViewOffset).toBeUndefined();
  refreshControl.props.onRefresh();
  expect(onRefresh).toHaveBeenCalledTimes(1);
  expect(impact).toHaveBeenCalledTimes(1);
  impact.mockRestore();
});

test('unavailable Today supports pull retry and the refresh accessibility action', async () => {
  const onRefresh = jest.fn();
  const impact = jest.spyOn(haptics, 'impactLight').mockImplementation(() => undefined);
  const result = await render(providers(
    <TodayScreen
      pullRefreshing
      language="en"
      onOpenOutfitDetail={jest.fn()}
      onRefresh={onRefresh} onAskAgain={jest.fn()}
      state={{ kind: 'unavailable', failure: 'offline' }}
    />,
  ));
  const screen = result.getByTestId('today-screen');
  expect(screen.props.refreshControl.props.refreshing).toBe(true);
  screen.props.refreshControl.props.onRefresh();
  expect(onRefresh).toHaveBeenCalledTimes(1);
  expect(impact).toHaveBeenCalledTimes(1);

  await fireEvent(screen, 'accessibilityAction', { nativeEvent: { actionName: 'refresh' } });
  expect(onRefresh).toHaveBeenCalledTimes(2);
  expect(screen.props.accessibilityActions).toEqual([
    { name: 'refresh', label: messages.en.today.refreshAction },
  ]);
  impact.mockRestore();
});

test('refreshing, failure and staleness announce freshness while retaining the last valid outfit', async () => {
  const onOpenOutfitDetail = jest.fn();
  const screen = (isRefreshing: boolean, refreshFailed: boolean, stale = false) => providers(
    <TodayScreen language="en" onOpenOutfitDetail={onOpenOutfitDetail} onRefresh={jest.fn()}
    onAskAgain={jest.fn()}
      state={{ ...todayScreenState, isRefreshing, refreshFailed,
        snapshot: { ...todayScreenState.snapshot, freshness: stale ? 'stale' : 'fresh' } }} />,
  );
  const result = await render(screen(true, false));
  expect(result.getByTestId('today-freshness')).toHaveTextContent('Refreshing…');
  expect(result.getByTestId('today-freshness')).toHaveProp('accessibilityLiveRegion', 'polite');
  // A refresh nobody pulled is told by the line alone; the control spins only for a pull.
  expect(result.getByTestId('today-screen').props.refreshControl.props.refreshing).toBe(false);
  await result.rerender(screen(false, true));
  expect(result.getByTestId('today-freshness')).toHaveTextContent(/Couldn’t refresh/);
  expect(result.getByTestId('today-freshness')).toHaveProp('accessibilityLiveRegion', 'polite');
  expect(result.getByTestId('today-archetype')).toHaveTextContent('Rain Ready');
  await fireEvent.press(result.getByTestId('today-archetype'));
  expect(onOpenOutfitDetail).toHaveBeenCalledWith(todayOutfitId(1), true, undefined);
  await result.rerender(screen(false, false, true));
  expect(result.getByTestId('today-freshness')).toHaveProp('accessibilityLiveRegion', 'polite');
  await result.rerender(screen(false, false));
  expect(result.getByTestId('today-freshness')).toHaveProp('accessibilityLiveRegion', 'none');
});

// docs/product-decisions.md: refresh status is announced, not only shown. VoiceOver ignores
// the line's live region, so iOS speaks each move of the line once; Android keeps the region.
describe.each(['en', 'tr'] as const)('%s Today refresh status announcement', (language) => {
  let announce: jest.SpiedFunction<typeof AccessibilityInfo.announceForAccessibility>;
  const originalOS = Platform.OS;
  beforeEach(() => {
    // The React Native preset already mocks it, so the spy is that shared mock: clear it.
    announce = jest.spyOn(AccessibilityInfo, 'announceForAccessibility').mockImplementation(() => undefined);
    announce.mockClear();
  });
  afterEach(() => {
    announce.mockRestore();
    Object.defineProperty(Platform, 'OS', { configurable: true, value: originalOS });
  });
  const state = (isRefreshing: boolean, refreshFailed: boolean): TodayScreenState =>
    ({ ...todayScreenState, isRefreshing, refreshFailed });
  const freshness = (isRefreshing: boolean, refreshFailed: boolean) => {
    const presentation = createTodayPresentation(state(isRefreshing, refreshFailed), language, false, 'celsius', fixtureNow);
    if (presentation.kind !== 'loaded') throw new Error('Expected loaded Today presentation.');
    return presentation.header.freshness;
  };
  const screen = (isRefreshing: boolean, refreshFailed: boolean) => providers(
    <TodayScreen language={language} onOpenOutfitDetail={jest.fn()} onRefresh={jest.fn()}
      onAskAgain={jest.fn()} state={state(isRefreshing, refreshFailed)} />,
    lightTheme,
    language,
  );

  test('iOS hears the move to refreshing, to refresh failed and back to updated, once each', async () => {
    const result = await render(screen(false, false));
    await result.rerender(screen(false, false));
    expect(announce).not.toHaveBeenCalled();

    await result.rerender(screen(true, false));
    await result.rerender(screen(true, false));
    await result.rerender(screen(false, true));
    await result.rerender(screen(true, true));
    await result.rerender(screen(false, false));
    expect(announce.mock.calls).toEqual([
      [freshness(true, false)],
      [freshness(false, true)],
      [freshness(true, true)],
      [freshness(false, false)],
    ]);
    expect(result.getByTestId('today-freshness')).toHaveTextContent(freshness(false, false));
  });

  test('a blurred Today stays silent, and focus does not replay the move it missed', async () => {
    const result = await render(screen(false, false));
    mockFocused = false;
    await result.rerender(screen(false, false));
    await result.rerender(screen(true, false));
    mockFocused = true;
    await result.rerender(screen(true, false));
    expect(announce).not.toHaveBeenCalled();

    await result.rerender(screen(false, false));
    expect(announce.mock.calls).toEqual([[freshness(false, false)]]);
  });

  test('Android leaves the announcement to the live region', async () => {
    Object.defineProperty(Platform, 'OS', { configurable: true, value: 'android' });
    const result = await render(screen(false, false));
    await result.rerender(screen(true, false));
    expect(result.getByTestId('today-freshness')).toHaveProp('accessibilityLiveRegion', 'polite');
    await result.rerender(screen(false, true));
    expect(announce).not.toHaveBeenCalled();
  });
});

describe.each(['en', 'tr'] as const)('%s Today refresh action', (language) => {
  // The visible pull gesture cannot be performed by a screen reader.
  test('exposes one localized custom action that refreshes without a visible control', async () => {
    const onRefresh = jest.fn();
    const impact = jest.spyOn(haptics, 'impactLight').mockImplementation(() => undefined);
    const result = await render(providers(
      <TodayScreen language={language} onOpenOutfitDetail={jest.fn()} onRefresh={onRefresh}
      onAskAgain={jest.fn()}
        state={todayScreenState} />,
      lightTheme,
      language,
    ));

    const screen = result.getByTestId('today-screen');
    expect(screen.props.accessibilityActions).toEqual([
      { name: 'refresh', label: messages[language].today.refreshAction },
    ]);
    expect(result.queryByText(messages[language].today.refreshAction)).not.toBeOnTheScreen();

    await fireEvent(screen, 'accessibilityAction', { nativeEvent: { actionName: 'refresh' } });
    expect(onRefresh).toHaveBeenCalledTimes(1);
    // The haptic belongs to the pull gesture, not to the assistive-technology action.
    expect(impact).not.toHaveBeenCalled();

    await fireEvent(screen, 'accessibilityAction', { nativeEvent: { actionName: 'magicTap' } });
    expect(onRefresh).toHaveBeenCalledTimes(1);
    impact.mockRestore();
  });
});

// ADR 0034 section 4: Today leaves a deterministic result unmarked, so the detail is where
// the generation source is said in words, in all three modes, naming no provider and no model.
describe.each(['en', 'tr'] as const)('%s outfit detail generation source', (language) => {
  test.each([
    ['on-device-ai', 'generationSourceOnDeviceAi'],
    ['ai-assisted', 'generationSourceAiAssisted'],
    ['deterministic-fallback', 'generationSourceDeterministic'],
  ] as const)('%s reads its own sentence', async (generationMode, key) => {
    const result = await render(providers(
      <OutfitDetailScreen
        language={language}
        onEditPiece={() => undefined}
        wardrobeItems={[]}
        state={stateWithGenerationMode(generationMode)}
        suggestionId={todayOutfitId(1)}
      />,
      lightTheme,
      language,
    ));

    expect(result.getByTestId('outfit-detail-generation-source'))
      .toHaveTextContent(messages[language].today[key]);
  });
});

// Milestone 7 found the in-place captions breaking by character and overlapping the shoe at
// the largest accessibility sizes. Above 1.5 they leave the board, and the piece rows under
// it name every piece in board order (ADR 0026 section 3).
describe.each(['en', 'tr'] as const)('%s outfit detail names at any text size', (language) => {
  const detail = async (fontScale: number) => {
    Dimensions.set({ window: { ...originalDimensions, width: 390, fontScale } });
    const result = await render(providers(
      <OutfitDetailScreen
        language={language}
        onEditPiece={() => undefined}
        state={todayScreenState}
        suggestionId={todayOutfitId(1)}
        wardrobeItems={[]}
      />,
      lightTheme,
      language,
    ));
    await fireEvent(result.getByTestId('outfit-detail-content'), 'layout', {
      nativeEvent: { layout: { width: 358, height: 1000, x: 0, y: 0 } },
    });
    return result;
  };

  // The names wrap in their own row under the board, so they stay at every size and never
  // cover a garment.
  test('keeps one name button per piece under the board and each piece a labelled row', async () => {
    const nameId = /^outfit-detail-name-[a-z_]+$/;
    const { pieces, boardPieces } = loadedPresentation(language).suggestions[0];
    const hidden = { includeHiddenElements: true };
    const board = layoutGarmentBoard(boardPieces, 358, 'detail', 'womens', false, 'detail');
    for (const scale of [1, 3]) {
      const result = await detail(scale);
      expect(result.getAllByTestId(nameId, hidden)).toHaveLength(pieces.length);
      expect(StyleSheet.flatten(result.getByTestId('outfit-detail-names', hidden).props.style).top)
        .toBeGreaterThanOrEqual(board.height);
      for (const { garmentTypeId, item, slot } of pieces) {
        const row = result.getByTestId(`outfit-detail-piece-${garmentTypeId}`);
        expect(row).toHaveProp('accessibilityRole', 'button');
        expect(row).toHaveProp('accessibilityHint', messages[language].today.editPieceAccessibilityHint);
        expect(row.props.accessibilityLabel).toContain(`${item}, ${slot}`);
      }
    }
  });
});

test.each([1, 1.5, 3])('at font scale %s the detail title carries no emphasis pill and piece rows stay controls', async (fontScale) => {
  Dimensions.set({ window: { ...originalDimensions, width: 390, fontScale } });
  const result = await render(providers(
    <OutfitDetailScreen
      language="en"
      onEditPiece={() => undefined}
      wardrobeItems={[]}
      state={todayScreenState}
      suggestionId={todayOutfitId(1)}
    />,
  ));

  // R11-4 and ADR 0021: the first option is not singled out on its own detail.
  expect(result.queryByText('Recommended')).not.toBeOnTheScreen();
  expect(within(result.getByTestId('outfit-detail-heading-group')).getByText(loadedPresentation().suggestions[0].title))
    .toBeOnTheScreen();
  expect(result.getByTestId(
    `outfit-detail-piece-${loadedPresentation().suggestions[0].pieces[0].garmentTypeId}`,
  )).toHaveProp('accessibilityRole', 'button');
});

describe.each(['en', 'tr'] as const)('%s narrated wait', (language: SupportedLanguage) => {
  test('the loading status line says the phase and the mark beside it is not the state', async () => {
    const result = await render(providers(
      <TodayScreen
        language={language}
        onOpenOutfitDetail={() => undefined}
        onRefresh={() => undefined} onAskAgain={jest.fn()}
        state={{ kind: 'loading', phase: 'asking-stylist' }}
      />,
      lightTheme,
      language,
    ));
    const copy = messages[language].today;

    const status = result.getByTestId('today-generating-status');
    expect(status).toHaveTextContent(copy.phase['asking-stylist']);
    expect(status).not.toHaveTextContent(copy.generatingStatus);
    expect(status.props.accessibilityLiveRegion).toBe('polite');
    expect(copy.phase['asking-stylist']).not.toContain('!');

    const mark = result.getByTestId('today-generating-mark', { includeHiddenElements: true });
    expect(isHiddenFromAccessibility(mark)).toBe(true);
  });

  test('the loaded provenance row carries the phase line and the same mark while refreshing', async () => {
    const result = await render(providers(
      <TodayScreen
        language={language}
        onOpenOutfitDetail={() => undefined}
        onRefresh={() => undefined} onAskAgain={jest.fn()}
        state={{
          ...todayScreenState,
          isRefreshing: true,
          refreshFailed: false,
          phase: 'using-standard',
        }}
      />,
      lightTheme,
      language,
    ));
    const copy = messages[language].today;

    expect(result.getByTestId('today-freshness')).toHaveTextContent(copy.phase['using-standard']);
    expect(result.getByTestId('today-freshness').props.accessibilityLiveRegion).toBe('polite');
    const mark = result.getByTestId('today-phase-mark', { includeHiddenElements: true });
    expect(isHiddenFromAccessibility(mark)).toBe(true);
  });
});

test('an unnarrated refresh keeps the generic freshness line and shows no mark', async () => {
  const result = await render(providers(
    <TodayScreen
      language="en"
      onOpenOutfitDetail={() => undefined}
      onRefresh={() => undefined} onAskAgain={jest.fn()}
      state={{ ...todayScreenState, isRefreshing: true, refreshFailed: false }}
    />,
  ));

  expect(result.getByTestId('today-freshness'))
    .toHaveTextContent(messages.en.today.refreshingStatus);
  expect(result.queryByTestId('today-phase-mark', { includeHiddenElements: true }))
    .not.toBeOnTheScreen();
});

// Law 7: the mark breathes on the ambient moderate step; the line beside it is the state.
test('the phase mark breathes during generation', async () => {
  const markOpacity = async (theme: KuyaraTheme) => {
    const result = await render(providers(
      <TodayScreen
        language="en"
        onOpenOutfitDetail={() => undefined}
        onRefresh={() => undefined} onAskAgain={jest.fn()}
        state={{ kind: 'loading', phase: 'asking-stylist' }}
      />,
      theme,
    ));
    return StyleSheet.flatten(
      result.getByTestId('today-generating-mark', { includeHiddenElements: true }).props.style,
    ).opacity;
  };

  expect(await markOpacity(lightTheme)).toBeCloseTo(AMBIENT_PULSE_FLOOR);
});

// Provider attribution now lives in Settings > Service providers.
describe.each(['en', 'tr'] as const)('%s Today attribution absence', (language: SupportedLanguage) => {
  function stateFromSource(sourceId: string) {
    return {
      ...todayScreenState,
      snapshot: {
        ...todayScreenState.snapshot,
        weather: {
          ...todayScreenState.snapshot.weather,
          origin: { kind: 'live', sourceId },
        },
      },
    } as TodayScreenState;
  }

  test.each(['openweather', 'weatherkit'] as const)('omits %s attribution', async (sourceId) => {
    const result = await render(providers(
      <TodayScreen language={language} onOpenOutfitDetail={jest.fn()}
        onRefresh={jest.fn()} onAskAgain={jest.fn()} state={stateFromSource(sourceId)} />,
      lightTheme, language,
    ));

    expect(result.queryByTestId('today-attribution')).toBeNull();
    expect(result.queryByText(messages[language].weather.attributionOpenWeather)).toBeNull();
    expect(result.queryByText(messages[language].weather.attributionAppleWeather)).toBeNull();
  });

  test('omits attribution on a stale snapshot and for the sample source', async () => {
    const stale = {
      ...todayScreenState,
      snapshot: {
        ...todayScreenState.snapshot,
        freshness: 'stale',
        weather: {
          ...todayScreenState.snapshot.weather,
          origin: { kind: 'live', sourceId: 'openweather' },
        },
      },
    } as TodayScreenState;
    const staleResult = await render(providers(
      <TodayScreen language={language} onOpenOutfitDetail={jest.fn()}
        onRefresh={jest.fn()} onAskAgain={jest.fn()} state={stale} />,
      lightTheme, language,
    ));
    expect(staleResult.queryByText(messages[language].weather.attributionOpenWeather)).toBeNull();

    const sampleResult = await render(providers(
      <TodayScreen language={language} onOpenOutfitDetail={jest.fn()}
        onRefresh={jest.fn()} onAskAgain={jest.fn()} state={todayScreenState} />,
      lightTheme, language,
    ));
    expect(sampleResult.queryByRole('link')).toBeNull();
    expect(sampleResult.queryByTestId('today-attribution')).toBeNull();
  });
});

// Milestone B: the accessories the outfit finishes with. The garment board does not draw them
// (ADR 0025), so Today carries them as caption-sized silhouette badges and the detail as a
// "Finishing touches" row. Both disappear on a day that asks for none.
describe('finishing touches', () => {
  function accessoryNames(state: typeof coldTodayScreenState, language: 'en' | 'tr' = 'en') {
    const presentation = createTodayPresentation(state, language, false, 'celsius', fixtureNow);
    if (presentation.kind !== 'loaded') throw new Error('Expected a loaded presentation.');
    return presentation.suggestions[0].accessories;
  }

  test('a cold rainy day badges every accessory under the Today card', async () => {
    const accessories = accessoryNames(coldTodayScreenState);
    expect(accessories.map(({ accessorySlot }) => accessorySlot))
      .toEqual(['head', 'neck', 'hands', 'handheld']);

    const result = await render(providers(
      <TodayScreen language="en" onOpenOutfitDetail={jest.fn()} onRefresh={jest.fn()}
      onAskAgain={jest.fn()}
        state={coldTodayScreenState} />,
    ));
    await fireEvent(result.getByTestId('today-content'), 'layout', {
      nativeEvent: { layout: { width: 358, height: 1000, x: 0, y: 0 } },
    });

    const badges = result.getByTestId('today-accessory-badges');
    expect(badges.props.accessibilityLabel).toBe(
      messages.en.today.finishingTouchesAccessibilityLabel(
        accessories.map(({ item }) => item),
      ),
    );
    for (const accessory of accessories) {
      expect(within(badges).getByTestId(
        `today-accessory-${accessory.garmentTypeId}`,
        { includeHiddenElements: true },
      )).toBeOnTheScreen();
    }
    // Law 6: the row names itself in the same words its accessible label opens with, rather
    // than leaving four silhouettes to be recognised unaided.
    expect(within(badges).getByText(messages.en.today.finishingTouchesHeading))
      .toBeOnTheScreen();
    // M21: at the caption's 16 points the stroke scales with the drawing, about 1.1 points,
    // instead of the board's fixed 1.9.
    const drawing = within(badges).getByTestId(
      `today-accessory-${accessories[0].garmentTypeId}`,
      { includeHiddenElements: true },
    );
    expect(drawing.props.height).toBe(16);
    const { bounds } = silhouettes[garmentSilhouetteIds.womens[accessories[0].garmentTypeId]!];
    const scale = 16 / (Math.max(bounds.width, bounds.height) + 3);
    const [edge] = drawing.queryAll((node) => typeof node.props.d === 'string'
      && node.props.d === silhouettes[garmentSilhouetteIds.womens[accessories[0].garmentTypeId]!].groups[0].outline
      && node.props.strokeWidth != null && node.props.strokeOpacity == null);
    expect(edge.props.strokeWidth * scale).toBeCloseTo(1.9 * 16 / 28);
  });

  test('a day that asks for no accessory renders no badge row and no detail section', async () => {
    expect(accessoryNames(accessoryFreeTodayScreenState)).toEqual([]);

    const today = await render(providers(
      <TodayScreen language="en" onOpenOutfitDetail={jest.fn()} onRefresh={jest.fn()}
      onAskAgain={jest.fn()}
        state={accessoryFreeTodayScreenState} />,
    ));
    expect(today.queryByTestId('today-accessory-badges')).toBeNull();

    const detail = await render(providers(
      <OutfitDetailScreen
        language="en"
        onEditPiece={() => undefined}
        wardrobeItems={[]}
        state={accessoryFreeTodayScreenState}
        suggestionId={firstOutfitId(accessoryFreeTodayScreenState)}
      />,
    ));
    expect(detail.queryByTestId('outfit-detail-finishing-touches')).toBeNull();
  });

  test.each(['en', 'tr'] as const)('%s outfit detail lists each accessory with its name and slot', async (language) => {
    const accessories = accessoryNames(coldTodayScreenState, language);
    const result = await render(providers(
      <OutfitDetailScreen
        language={language}
        onEditPiece={() => undefined}
        wardrobeItems={[]}
        state={coldTodayScreenState}
        suggestionId={firstOutfitId(coldTodayScreenState)}
      />,
      lightTheme, language,
    ));
    await fireEvent(result.getByTestId('outfit-detail-content'), 'layout', {
      nativeEvent: { layout: { width: 358, height: 1000, x: 0, y: 0 } },
    });

    expect(result.getByRole('header', {
      name: messages[language].today.finishingTouchesHeading,
    })).toBeOnTheScreen();
    for (const accessory of accessories) {
      const row = result.getByTestId(`outfit-detail-accessory-${accessory.garmentTypeId}`);
      expect(row.props.accessibilityLabel).toBe(`${accessory.item}, ${accessory.slot}`);
      expect(within(row).getByText(accessory.item)).toBeOnTheScreen();
    }
    // The board is the six body slots and nothing else.
    const boardPieces = createTodayPresentation(coldTodayScreenState, language, false, 'celsius', fixtureNow);
    if (boardPieces.kind !== 'loaded') throw new Error('Expected a loaded presentation.');
    expect(
      boardPieces.suggestions[0].boardPieces.some(({ category }) => category === 'accessory'),
    ).toBe(false);
  });
});

// S23: Today's header recedes as the outfit scrolls over it, through Weather's own ScrollDepth.
test('the place row and the title recede together through the shared scroll depth', async () => {
  const result = await render(providers(
    <TodayScreen language="en" onOpenOutfitDetail={jest.fn()} onRefresh={jest.fn()}
      onAskAgain={jest.fn()} state={todayScreenState} />,
  ));
  let depth = result.getByTestId('today-top-row').parent;
  while (depth && StyleSheet.flatten(depth.props.style)?.pointerEvents === undefined) depth = depth.parent;
  expect(StyleSheet.flatten(depth?.props.style)).toMatchObject({
    opacity: 1, pointerEvents: 'auto', transform: [{ translateY: 0 }, { scale: 1 }],
  });
  expect(within(depth!).getByTestId('today-title')).toBeOnTheScreen();
  expect(within(depth!).queryByTestId('today-stage', { includeHiddenElements: true })).toBeNull();
});

describe('the contextual weather-alert offer', () => {
  function offerProps(overrides: Partial<TodayAlertOffer> = {}): TodayAlertOffer {
    return {
      ruleId: 'precipitation_onset',
      onAccept: jest.fn(async () => ({ outcome: 'enabled' } as const)),
      onDismiss: jest.fn(async () => undefined),
      onDismissBlocked: jest.fn(),
      onOpenSystemSettings: jest.fn(),
      ...overrides,
    };
  }

  // The briefing arrives at 07:00 on the wall clock, and the offer says so on the clock the
  // device is set to, as the alert bodies do, not in a fixed 24-hour text.
  test.each([[false, '07:00'], [true, '7:00 am']] as const)(
    'the morning briefing offer names its hour on the device clock (hour12 %s)', async (hour12, time) => {
    const result = await render(providers(
      <TodayScreen
        alertOffer={offerProps({ ruleId: 'morning_briefing' })}
        language="en"
        onOpenOutfitDetail={jest.fn()}
        onRefresh={jest.fn()} onAskAgain={jest.fn()}
        state={todayScreenState}
      />,
      lightTheme, 'en', undefined, 'celsius', hour12,
    ));

    expect(result.getByTestId('today-alert-offer-message'))
      .toHaveTextContent(messages.en.notifications.offer.morningBriefingSentence(time));
    expect(rowAlignment(result.getByTestId('today-alert-offer-message'))).toBe('flex-start');
  });

  test.each(['en', 'tr'] as const)('%s names the rule that would have fired and offers both actions', async (language) => {
    const copy = messages[language].notifications;
    const result = await render(providers(
      <TodayScreen
        alertOffer={offerProps({ ruleId: 'temperature_swing' })}
        language={language}
        onOpenOutfitDetail={jest.fn()}
        onRefresh={jest.fn()} onAskAgain={jest.fn()}
        state={todayScreenState}
      />,
      lightTheme, language,
    ));

    expect(result.getByTestId('today-alert-offer-message'))
      .toHaveTextContent(copy.offer.sentences.temperature_swing);
    const accept = result.getByTestId('today-alert-offer-accept');
    const dismiss = result.getByTestId('today-alert-offer-dismiss');
    expect(within(accept).getByText(copy.offer.acceptAction, { includeHiddenElements: true })).toHaveStyle({
      ...typography.label, color: lightTheme.colors.brandAccent,
    });
    // The dismissal is a small secondary-ink caption, not a second button
    // of the same size, and it still reaches the 44-point target with its own box.
    expect(within(dismiss).getByText(copy.offer.dismissAction, { includeHiddenElements: true })).toHaveStyle({
      ...typography.caption, color: lightTheme.colors.textSecondary,
    });
    // O5: a tonal Small offer, drawn at 36 and reaching the 44-point target through the slop.
    expect(StyleSheet.flatten(accept.props.style).backgroundColor)
      .toBe(lightTheme.colors.surfaceInteractive);
    expect(StyleSheet.flatten(accept.props.style)).toMatchObject({ minHeight: 36 });
    expect(accept.props.hitSlop).toBe(4);
    expect(StyleSheet.flatten(dismiss.props.style).backgroundColor).toBeUndefined();
    expect(StyleSheet.flatten(dismiss.props.style)).toMatchObject({ minHeight: 44, minWidth: 44 });
    for (const action of [accept, dismiss]) expect(action.props.accessibilityRole).toBe('button');
    expect(dismiss.props.accessibilityLabel).toBe(copy.offer.dismissAction);
    // S15: a quiet line on the ground plane, never a card.
    expect(StyleSheet.flatten(result.getByTestId('today-alert-offer').props.style).backgroundColor)
      .toBeUndefined();
  });

  test('scales the bell with the shared capped control scale', async () => {
    Dimensions.set({ window: { ...originalDimensions, width: 390, fontScale: 2 } });
    const symbolView = jest.mocked(
      (jest.requireMock('expo-symbols') as typeof import('expo-symbols')).SymbolView,
    );
    symbolView.mockClear();

    await render(providers(
      <TodayScreen alertOffer={offerProps()} language="en" onOpenOutfitDetail={jest.fn()} onRefresh={jest.fn()}
      onAskAgain={jest.fn()} state={todayScreenState} />,
    ));

    const bell = symbolView.mock.calls.find(([props]) =>
      typeof props.name === 'object' && props.name !== null && 'ios' in props.name
        && props.name.ios === 'bell.fill',
    );
    expect(bell?.[0].size).toBe(24);
  });

  // ADR 0020: content arrives in reading order. The offer is the last block, so it waits one
  // stagger step longer than the last alternate above it.
  test('the offer arrives after the alternatives in reading order', async () => {
    const withDelay = jest.spyOn(jest.requireMock('react-native-reanimated'), 'withDelay');
    const result = await render(providers(
      <TodayScreen alertOffer={offerProps()} language="en" onOpenOutfitDetail={jest.fn()} onRefresh={jest.fn()}
      onAskAgain={jest.fn()} state={todayScreenState} />,
    ));

    const delays = withDelay.mock.calls.map(([delay]) => delay as number);
    const alternates = result.getByTestId('today-outfit-list').children.length;
    expect(alternates).toBe(2);
    expect(delays).toContain(alternates * lightTheme.motion.stagger);
    expect(delays).toContain((alternates + 1) * lightTheme.motion.stagger);
    withDelay.mockRestore();
  });

  test('the offer arrives rather than appearing mid-screen', async () => {
    // The test mock lands every spring at once; hold the landing to read the first frame.
    const withSpring = jest.spyOn(Reanimated, 'withSpring').mockImplementation((toValue) => toValue);
    const result = await render(providers(
      <TodayScreen alertOffer={offerProps()} language="en" onOpenOutfitDetail={jest.fn()} onRefresh={jest.fn()}
      onAskAgain={jest.fn()} state={todayScreenState} />,
    ));

    // Law 7's "content arrives": `Entrance` fades the row in and travels it one rhythm
    // unit into place. The Reanimated test mock rebuilds shared values on every render,
    // so the wrapper is read at the state the entrance starts from.
    expect(StyleSheet.flatten(result.getByTestId('today-alert-offer').parent!.props.style))
      .toMatchObject({ opacity: 0, transform: [{ translateY: spacing.md }] });
    withSpring.mockRestore();
  });

  test('renders nothing when no alert would have fired', async () => {
    const result = await render(providers(
      <TodayScreen language="en" onOpenOutfitDetail={jest.fn()} onRefresh={jest.fn()}
      onAskAgain={jest.fn()} state={todayScreenState} />,
    ));

    expect(result.queryByTestId('today-alert-offer')).toBeNull();
  });

  test('accepting runs the opt-in flow and leaves the row behind', async () => {
    const offer = offerProps();
    const result = await render(providers(
      <TodayScreen alertOffer={offer} language="en" onOpenOutfitDetail={jest.fn()} onRefresh={jest.fn()}
      onAskAgain={jest.fn()} state={todayScreenState} />,
    ));

    await fireEvent.press(result.getByTestId('today-alert-offer-accept'));
    expect(offer.onAccept).toHaveBeenCalledTimes(1);
    expect(offer.onDismiss).not.toHaveBeenCalled();
    expect(result.queryByTestId('today-alert-offer')).toBeNull();
  });

  test('dismissing marks the offer spent and leaves the row behind', async () => {
    const offer = offerProps();
    const result = await render(providers(
      <TodayScreen alertOffer={offer} language="en" onOpenOutfitDetail={jest.fn()} onRefresh={jest.fn()}
      onAskAgain={jest.fn()} state={todayScreenState} />,
    ));

    await fireEvent.press(result.getByTestId('today-alert-offer-dismiss'));
    expect(offer.onDismiss).toHaveBeenCalledTimes(1);
    expect(offer.onAccept).not.toHaveBeenCalled();
    expect(result.queryByTestId('today-alert-offer')).toBeNull();
  });

  // Law 7: the answered row fades and closes in place rather than cutting out, so the
  // button under it glides up. While it leaves it is out of the reading order and inert.
  test('an answered offer closes in place, drawing its last words while it leaves', async () => {
    const offer = offerProps();
    const result = await render(providers(
      <TodayScreen alertOffer={offer} language="en" onOpenOutfitDetail={jest.fn()} onRefresh={jest.fn()}
      onAskAgain={jest.fn()} state={todayScreenState} />,
    ));
    const message = result.getByTestId('today-alert-offer-message').props.children;
    await layOut(result.getByTestId('today-alert-offer-message'));

    // Hold the collapse at its first frame to read it.
    const withTiming = jest.spyOn(Reanimated, 'withTiming').mockImplementation(
      ((toValue: number) => toValue) as typeof Reanimated.withTiming,
    );
    await fireEvent.press(result.getByTestId('today-alert-offer-dismiss'));
    const hidden = { includeHiddenElements: true };
    const row = result.getByTestId('today-alert-offer', hidden);
    expect(isHiddenFromAccessibility(row)).toBe(true);
    expect(result.getByTestId('today-alert-offer-message', hidden).props.children).toBe(message);
    let wrapper = row.parent;
    while (wrapper && wrapper.props.pointerEvents === undefined) wrapper = wrapper.parent;
    expect(wrapper?.props.pointerEvents).toBe('none');
    withTiming.mockRestore();
  });

  test('a failed durable write leaves the offer visible and answerable', async () => {
    const offer = offerProps({
      onDismiss: jest.fn(async () => {
        throw new Error('profile write failed');
      }),
    });
    const result = await render(providers(
      <TodayScreen alertOffer={offer} language="en" onOpenOutfitDetail={jest.fn()} onRefresh={jest.fn()}
      onAskAgain={jest.fn()} state={todayScreenState} />,
    ));

    await fireEvent.press(result.getByTestId('today-alert-offer-dismiss'));

    expect(result.getByTestId('today-alert-offer')).toBeOnTheScreen();
    await waitFor(() => {
      expect(result.getByTestId('today-alert-offer-dismiss').props.accessibilityState)
        .toMatchObject({ disabled: false });
    });
  });

  // The offer is spent before the OS answers, so a refusal arrives after the prop is gone.
  test('a pending refusal disables both actions, then announces the Settings copy', async () => {
    let resolveAccept!: (result: Awaited<ReturnType<TodayAlertOffer['onAccept']>>) => void;
    const pendingAccept = new Promise<Awaited<ReturnType<TodayAlertOffer['onAccept']>>>((resolve) => {
      resolveAccept = resolve;
    });
    const offer = offerProps({
      onAccept: jest.fn(() => pendingAccept),
    });
    const result = await render(providers(
      <TodayScreen alertOffer={offer} language="en" onOpenOutfitDetail={jest.fn()} onRefresh={jest.fn()}
      onAskAgain={jest.fn()} state={todayScreenState} />,
    ));

    const announce = jest.spyOn(AccessibilityInfo, 'announceForAccessibility').mockImplementation(() => undefined);
    announce.mockClear();
    await fireEvent.press(result.getByTestId('today-alert-offer-accept'));
    expect(result.getByTestId('today-alert-offer-accept').props.accessibilityState)
      .toMatchObject({ disabled: true });
    expect(result.getByTestId('today-alert-offer-dismiss').props.accessibilityState)
      .toMatchObject({ disabled: true });
    await fireEvent.press(result.getByTestId('today-alert-offer-dismiss'));
    expect(offer.onDismiss).not.toHaveBeenCalled();
    await act(async () => {
      resolveAccept({ outcome: 'blocked', canRequestAgain: false });
    });

    const deniedMessage = result.getByTestId('today-alert-offer-message');
    expect(deniedMessage).toHaveTextContent(messages.en.notifications.permissionDeniedHint);
    expect(deniedMessage.props.accessibilityLiveRegion).toBe('polite');
    // VoiceOver ignores the live region, so the refusal is spoken once.
    expect(announce.mock.calls.filter(([text]) => text === messages.en.notifications.permissionDeniedHint))
      .toHaveLength(1);
    announce.mockRestore();
    await fireEvent.press(result.getByTestId('today-alert-offer-accept'));
    expect(offer.onOpenSystemSettings).toHaveBeenCalledTimes(1);
    await fireEvent.press(result.getByTestId('today-alert-offer-dismiss'));
    expect(result.queryByTestId('today-alert-offer')).toBeNull();
    // Dismissing the refusal ends the wait for a later grant.
    expect(offer.onDismissBlocked).toHaveBeenCalledTimes(1);
  });

  test('a refused offer disappears once the accept is finished from system Settings', async () => {
    const offer = offerProps({
      onAccept: jest.fn(async () => ({ outcome: 'blocked' as const, canRequestAgain: false })),
    });
    const screen = (finished: boolean) => providers(
      <TodayScreen alertOffer={offer} alertOfferFinished={finished} language="en"
      onOpenOutfitDetail={jest.fn()} onRefresh={jest.fn()} onAskAgain={jest.fn()} state={todayScreenState} />,
    );
    const result = await render(screen(false));

    await fireEvent.press(result.getByTestId('today-alert-offer-accept'));
    expect(result.getByTestId('today-alert-offer-message'))
      .toHaveTextContent(messages.en.notifications.permissionDeniedHint);

    await result.rerender(screen(true));
    expect(result.queryByTestId('today-alert-offer')).toBeNull();
  });
});

// Every host test id in render order, to assert where an element sits on the page.
function hostTestIds(tree: unknown): string[] {
  const ids: string[] = [];
  const walk = (node: unknown) => {
    if (Array.isArray(node)) { node.forEach(walk); return; }
    if (!node || typeof node !== 'object') return;
    const { props, children } = node as { props?: { testID?: unknown }; children?: unknown };
    if (typeof props?.testID === 'string') ids.push(props.testID);
    walk(children);
  };
  walk(tree);
  return ids;
}

// O4: "Ask the stylist again" is one tonal Large capsule, the last element of Today's
// content, and its old caption is its accessibility hint.
describe.each(['en', 'tr'] as const)('%s ask-again control', (language) => {
  test('closes the outfit content above the offer, reads its localized keys and opens the sheet only', async () => {
    const onAskAgain = jest.fn();
    const onRefresh = jest.fn();
    const offer: TodayAlertOffer = {
      ruleId: 'precipitation_onset',
      onAccept: jest.fn(async () => ({ outcome: 'enabled' as const })),
      onDismiss: jest.fn(async () => undefined),
      onDismissBlocked: jest.fn(),
      onOpenSystemSettings: jest.fn(),
    };
    const result = await render(providers(
      <TodayScreen
        alertOffer={offer}
        language={language}
        onOpenOutfitDetail={jest.fn()}
        onRefresh={onRefresh} onAskAgain={onAskAgain}
        state={todayScreenState}
      />,
      lightTheme,
      language,
    ));

    const action = result.getByTestId('today-ask-again');
    const copy = messages[language].today.askAgain;
    expect(action).toHaveTextContent(copy.action);
    expect(action.props.accessibilityHint).toBe(copy.hint);
    expect(action.props.accessibilityRole).toBe('button');
    expect(action.props.accessibilityState?.disabled).toBeFalsy();
    expect(StyleSheet.flatten(action.props.style)).toMatchObject({
      backgroundColor: lightTheme.colors.surfaceInteractive,
      borderRadius: radii.pill,
      minHeight: 50,
    });
    // After the alternatives; only the notification offer follows it (S15).
    const ids = hostTestIds(result.toJSON());
    const askIndex = ids.indexOf('today-ask-again');
    for (const earlier of ['today-freshness', 'today-outfit-list']) {
      expect(ids.indexOf(earlier)).toBeGreaterThanOrEqual(0);
      expect(ids.indexOf(earlier)).toBeLessThan(askIndex);
    }
    expect(ids.indexOf('today-alert-offer')).toBeGreaterThan(askIndex);

    await fireEvent.press(action);
    expect(onAskAgain).toHaveBeenCalledTimes(1);
    // It opens the sheet only; the pull gesture still owns weather.
    expect(onRefresh).not.toHaveBeenCalled();
  });

  test('"Last updated" sits under the finishing touches, before the ask-again button', async () => {
    // A cold rainy day finishes its outfits; the shared fixture's strong wind carries no umbrella.
    const result = await render(providers(
      <TodayScreen language={language} onOpenOutfitDetail={jest.fn()}
        onRefresh={jest.fn()} onAskAgain={jest.fn()} state={coldTodayScreenState} />,
      lightTheme, language,
    ));
    const ids = hostTestIds(result.toJSON());
    const order = ['today-accessory-badges', 'today-freshness', 'today-ask-again']
      .map((id) => ids.indexOf(id));
    expect(order.every((index) => index >= 0)).toBe(true);
    expect([...order].sort((left, right) => left - right)).toEqual(order);
  });
});

// N18 and N15: the outfit's window and any protection the rest of it now needs sit directly
// under the board, each one whole sentence per language.
// A sentence that opens with the time gets it spoken: Turkish on a 24-hour clock says "saat 17:00".
const spokenTime = (language: SupportedLanguage, time: string) => (language === 'tr' ? `saat ${time}` : time);

describe.each(['en', 'tr'] as const)('%s coverage captions', (language) => {
  function coveredState(overrides: Readonly<Record<number, Partial<HourlyWeather>>> = {}): TodayScreenState {
    const base = insightState(overrides);
    if (base.kind !== 'loaded') throw new Error('loaded fixture required');
    return { ...base, snapshot: { ...base.snapshot,
      // 09:30 Istanbul, covering until 19:00.
      coverageStart: '2026-08-13T06:30:00.000Z', coverageEnd: '2026-08-13T16:00:00.000Z' } };
  }

  test('states the window with a clock glyph, the start on the quarter hour', async () => {
    const result = await render(providers(
      <TodayScreen language={language} onOpenOutfitDetail={jest.fn()}
        onRefresh={jest.fn()} onAskAgain={jest.fn()} state={coveredState()} />,
      lightTheme, language,
    ));
    expect(result.getByTestId('today-coverage-caption'))
      .toHaveTextContent(messages[language].today.coverage.chosen('09:30', '19:00'));
    expect(rowAlignment(result.getByTestId('today-coverage-caption'))).toBe('flex-start');
    expect(result.queryByTestId('today-drift-caption')).toBeNull();
    // Turkish never attaches a case suffix to a clock time.
    expect(messages.tr.today.coverage.chosen('13:00', '20:00'))
      .toBe('13:00 ile 20:00 arasındaki havaya göre seçildi.');
    expect(messages.en.today.coverage.chosen('13:00', '20:00'))
      .toBe('Chosen for the weather between 13:00 and 20:00.');
  });

  test('ends at the last forecast hour when the forecast stops short', async () => {
    const base = coveredState();
    if (base.kind !== 'loaded') throw new Error('loaded fixture required');
    const short: TodayScreenState = { ...base, snapshot: { ...base.snapshot, weather: {
      ...base.snapshot.weather,
      hourly: base.snapshot.weather.hourly.filter(({ forecastAt }) =>
        Date.parse(forecastAt) <= Date.parse('2026-08-13T12:00:00.000Z')),
    } } };
    const result = await render(providers(
      <TodayScreen language={language} onOpenOutfitDetail={jest.fn()}
        onRefresh={jest.fn()} onAskAgain={jest.fn()} state={short} />,
      lightTheme, language,
    ));
    expect(result.getByTestId('today-coverage-caption'))
      .toHaveTextContent(messages[language].today.coverage.chosen('09:30', '15:00'));
  });

  test('warns in ink, glyph and text when later cold was not chosen for', async () => {
    const cold = { apparentTemperatureCelsius: 10 };
    jest.mocked(SymbolView).mockClear();
    const result = await render(providers(
      <TodayScreen language={language} onOpenOutfitDetail={jest.fn()}
        onRefresh={jest.fn()} onAskAgain={jest.fn()}
        state={coveredState({ 17: cold, 18: cold })} />,
      lightTheme, language,
    ));
    const caption = result.getByTestId('today-drift-caption');
    expect(caption).toHaveTextContent(messages[language].today.drift.cold(spokenTime(language, '17:00')));
    expect(rowAlignment(caption)).toBe('flex-start');
    const text = within(caption).getByText(messages[language].today.drift.cold(spokenTime(language, '17:00')));
    expect(StyleSheet.flatten(text.props.style)).toMatchObject({ color: lightTheme.colors.warningInk });
    expect(jest.mocked(SymbolView).mock.calls.some(([props]) =>
      typeof props.name === 'object' && props.name !== null && 'ios' in props.name
        && props.name.ios === 'exclamationmark.triangle.fill')).toBe(true);
  });

  // N19: a later short cool spell is one finishing-touch line beside the cardigan, never a warning.
  test('a later short cool spell adds one take-a-layer line with the cardigan', async () => {
    const cool = { temperatureCelsius: 15, apparentTemperatureCelsius: 14 };
    const result = await render(providers(
      <TodayScreen language={language} onOpenOutfitDetail={jest.fn()}
        onRefresh={jest.fn()} onAskAgain={jest.fn()} state={coveredState({ 15: cool })} />,
      lightTheme, language,
    ));
    const line = result.getByTestId('today-cool-spell');
    expect(line).toHaveTextContent(messages[language].today.coolSpell(spokenTime(language, '15:00')));
    expect(line.props.accessibilityLabel).toBe(messages[language].today.coolSpell(spokenTime(language, '15:00')));
    // Law 6: the existing cardigan silhouette at the caption's 16 points.
    expect(within(line).getByTestId('today-cool-spell-cardigan', { includeHiddenElements: true })
      .props.height).toBe(16);
    expect(result.getAllByTestId('today-cool-spell')).toHaveLength(1);
    expect(result.queryByTestId('today-drift-caption')).toBeNull();
    const ids = hostTestIds(result.toJSON());
    expect(ids.indexOf('today-cool-spell')).toBeLessThan(ids.indexOf('today-freshness'));
    // Turkish never attaches a case suffix to a clock time, and the rule stays mandatory cold
    // when it lasts: two hours under 12 is the drift caption, not a layer.
    expect(messages.tr.today.coolSpell('saat 21:00')).toBe('Yanına ince bir kat al, saat 21:00 gibi hava serinliyor.');
    expect(messages.en.today.coolSpell('21:00')).toBe('Take a light layer for the cool spell around 21:00.');
    const cold = { apparentTemperatureCelsius: 10 };
    const coldResult = await render(providers(
      <TodayScreen language={language} onOpenOutfitDetail={jest.fn()}
        onRefresh={jest.fn()} onAskAgain={jest.fn()} state={coveredState({ 17: cold, 18: cold })} />,
      lightTheme, language,
    ));
    expect(coldResult.queryByTestId('today-cool-spell')).toBeNull();
    expect(coldResult.getByTestId('today-drift-caption')).toBeOnTheScreen();
  });

  test('says what it is choosing for while a re-ask runs, in place of the claim', async () => {
    const base = coveredState();
    if (base.kind !== 'loaded') throw new Error('loaded fixture required');
    const choosing: TodayScreenState = { ...base, isRefreshing: true,
      choosingWindow: { start: '2026-08-13T12:00:00.000Z', end: '2026-08-13T17:00:00.000Z' } };
    const result = await render(providers(
      <TodayScreen language={language} onOpenOutfitDetail={jest.fn()}
        onRefresh={jest.fn()} onAskAgain={jest.fn()} state={choosing} />,
      lightTheme, language,
    ));
    expect(result.getByTestId('today-choosing-caption'))
      .toHaveTextContent(messages[language].today.coverage.choosing('15:00', '20:00'));
    expect(rowAlignment(result.getByTestId('today-choosing-caption'))).toBe('flex-start');
    expect(result.queryByTestId('today-coverage-caption')).toBeNull();
  });

  // The re-ask is asked from the end of the screen; once confirmed, Today scrolls back to its
  // stage so the new outfit's rise is seen. A refresh alone never moves the screen.
  test('a confirmed re-ask scrolls back to the stage, once, and a refresh does not', async () => {
    const base = coveredState();
    if (base.kind !== 'loaded') throw new Error('loaded fixture required');
    const choosing: TodayScreenState = { ...base, isRefreshing: true,
      choosingWindow: { start: '2026-08-13T12:00:00.000Z', end: '2026-08-13T17:00:00.000Z' } };
    const screen = (state: TodayScreenState) => providers(
      <TodayScreen language={language} onOpenOutfitDetail={jest.fn()}
        onRefresh={jest.fn()} onAskAgain={jest.fn()} state={state} />,
      lightTheme, language,
    );
    const scrollTo = jest.mocked(ScrollView.prototype.scrollTo);
    const result = await render(screen(base));
    scrollTo.mockClear();

    await result.rerender(screen({ ...base, isRefreshing: true }));
    expect(scrollTo).not.toHaveBeenCalled();

    await result.rerender(screen(choosing));
    expect(scrollTo).toHaveBeenCalledTimes(1);
    expect(scrollTo).toHaveBeenCalledWith({ animated: true, y: 0 });
    await result.rerender(screen({ ...choosing, isRefreshing: false }));
    expect(scrollTo).toHaveBeenCalledTimes(1);
  });
});

// The day-insight line: one deterministic sentence under the board saying what the rest
// of the dressing day does. The shared fixture's snapshot stops four hours in, which is not a
// day anyone can describe, so these rows carry a snapshot that reaches local midnight.
const insightHour = {
  temperatureCelsius: 20,
  apparentTemperatureCelsius: 20,
  condition: 'clear',
  precipitationProbability: 0,
  windSpeedMetersPerSecond: 0,
  humidity: 0.5,
  uvIndex: 0,
} as const;

function insightState(
  overridesByLocalHour: Readonly<Record<number, Partial<HourlyWeather>>> = {},
): TodayScreenState {
  const hourly: HourlyWeather[] = [];
  // 10:00 through 23:00 in Europe/Istanbul, the hours the fixture clock still has ahead of it.
  for (let localHour = 10; localHour <= 23; localHour += 1) {
    hourly.push({
      forecastAt: new Date(Date.UTC(2026, 7, 13, localHour - 3)).toISOString(),
      ...insightHour,
      ...overridesByLocalHour[localHour],
    });
  }
  return {
    ...todayScreenState,
    snapshot: {
      ...todayScreenState.snapshot,
      coverageStart: new Date(fixtureNow).toISOString(),
      weather: { ...todayScreenState.snapshot.weather, hourly },
    },
  };
}

const rainHour: Partial<HourlyWeather> = { condition: 'rain' };

describe.each(['en', 'tr'] as const)('%s Today day insight', (language) => {
  const copy = messages[language].today.dayInsight;

  test('uses accepted persisted prose for the first line and otherwise keeps the deterministic line', async () => {
    const base = insightState();
    if (base.kind !== 'loaded' || base.snapshot.recommendation.status !== 'recommended') {
      throw new Error('loaded recommendation fixture required');
    }
    const sentence = language === 'tr' ? 'Bu kıyafet güne uygun.' : 'The outfit suits the day.';
    const withSentence: TodayScreenState = {
      ...base,
      snapshot: { ...base.snapshot, recommendation: {
        ...base.snapshot.recommendation, insightSentence: sentence, insightLocale: language,
      } },
    };
    const withResult = await render(providers(
      <TodayScreen language={language} onOpenOutfitDetail={jest.fn()}
        onRefresh={jest.fn()} onAskAgain={jest.fn()} state={withSentence} />,
      lightTheme, language,
    ));
    expect(withResult.getByTestId('today-day-insight')).toHaveTextContent(sentence);
    await withResult.rerender(providers(
      <TodayScreen language={language} onOpenOutfitDetail={jest.fn()}
        onRefresh={jest.fn()} onAskAgain={jest.fn()} state={base} />,
      lightTheme, language,
    ));
    expect(withResult.getByTestId('today-day-insight')).toHaveTextContent(copy.sentences.clear_day);
    const otherLanguage = language === 'en' ? 'tr' : 'en';
    await withResult.rerender(providers(
      <TodayScreen language={otherLanguage} onOpenOutfitDetail={jest.fn()}
        onRefresh={jest.fn()} onAskAgain={jest.fn()} state={withSentence} />,
      lightTheme, otherLanguage,
    ));
    expect(withResult.getByTestId('today-day-insight'))
      .toHaveTextContent(messages[otherLanguage].today.dayInsight.sentences.clear_day);
  });

  test.each([
    [
      'a sunny day with a very hot hour',
      insightState({ 15: { apparentTemperatureCelsius: 29 } }),
      copy.sentences.clear_day_veryHot,
    ],
    [
      'rain arriving at 11:00 and over by 16:00',
      insightState({ 11: rainHour, 12: rainHour, 13: rainHour, 14: rainHour, 15: rainHour }),
      copy.rainFromUntil({ from: '11:00', until: '16:00' }),
    ],
    [
      'a day wet in every remaining hour',
      insightState(Object.fromEntries(
        Array.from({ length: 14 }, (_, index) => [index + 10, rainHour]),
      )),
      copy.sentences.rain_day,
    ],
  ])('says %s in one whole sentence', async (_, state, sentence) => {
    const result = await render(providers(
      <TodayScreen language={language} onOpenOutfitDetail={jest.fn()}
        onRefresh={jest.fn()} onAskAgain={jest.fn()} state={state} />,
      lightTheme, language,
    ));

    const line = result.getByTestId('today-day-insight');
    expect(line).toHaveTextContent(sentence);
    // Both insight lines use body text in primary ink.
    expect(StyleSheet.flatten(line.props.style))
      .toMatchObject({ ...typography.body, color: lightTheme.colors.textPrimary });
    // The sentence is its own label; the stage keeps the only weather label on the screen.
    expect(line.props.accessibilityLabel).toBeUndefined();
  });

  // The dressing day's evening starts at a clock hour, the glyph beside it follows the real
  // sun, and in an Istanbul June those two disagree for nearly three hours. The sentence and
  // the stage have to name the same sky, so the copy says evening rather than night.
  test('says evening, not night, while the sun is still up after 18:00', async () => {
    dateNowSpy.mockReturnValue(Date.parse('2026-06-21T16:00:00.000Z'));
    const hourly: HourlyWeather[] = [];
    // 19:00 through 03:00 in Europe/Istanbul on the longest day of the year, the whole of
    // the evening window; sunset is 20:44 local, so its first hours are drawn in daylight.
    for (let localHour = 19; localHour <= 27; localHour += 1) {
      hourly.push({
        forecastAt: new Date(Date.UTC(2026, 5, 21, localHour - 3)).toISOString(),
        ...insightHour,
      });
    }
    const state: TodayScreenState = {
      ...todayScreenState,
      snapshot: {
        ...todayScreenState.snapshot,
        weather: {
          ...todayScreenState.snapshot.weather,
          current: { ...todayScreenState.snapshot.weather.current, ...insightHour,
            observedAt: '2026-06-21T16:00:00.000Z' },
          hourly,
        },
      },
    };

    const result = await render(providers(
      <TodayScreen language={language} onOpenOutfitDetail={jest.fn()}
        onRefresh={jest.fn()} onAskAgain={jest.fn()} state={state} />,
      lightTheme, language,
    ));

    const hidden = { includeHiddenElements: true };
    expect(StyleSheet.flatten(result.getByTestId('today-stage', hidden).props.style))
      .toMatchObject({ backgroundColor: lightTheme.atmosphere.clearDay });
    const line = result.getByTestId('today-day-insight');
    expect(line).toHaveTextContent(copy.sentences.clear_evening);
    expect(line).not.toHaveTextContent(language === 'en' ? /night/i : /gece/i);
  });

  test('draws no line at all on a day with nothing to say', async () => {
    const result = await render(providers(
      <TodayScreen language={language} onOpenOutfitDetail={jest.fn()}
        onRefresh={jest.fn()} onAskAgain={jest.fn()}
        state={insightState({ 15: { condition: 'cloudy' } })} />,
      lightTheme, language,
    ));

    expect(result.queryByTestId('today-day-insight')).toBeNull();
    expect(result.queryByTestId('today-rationale')).toBeNull();
  });
});

// P4 and P6: "No two visible lines on one surface state the same fact." Today has one
// weather line, from one generator: the accepted AI sentence, else the deterministic one.
describe.each(['en', 'tr'] as const)('%s Today states each fact once', (language) => {
  const visibleLines = (tree: unknown): string[] => {
    const lines: string[] = [];
    const walk = (node: unknown) => {
      if (Array.isArray(node)) { node.forEach(walk); return; }
      if (!node || typeof node !== 'object') return;
      const { type, children } = node as { type?: string; children?: unknown[] | null };
      if (type === 'Text') {
        const text = (children ?? []).filter((child) => typeof child === 'string').join('').trim();
        if (text) lines.push(text);
        return;
      }
      (children ?? []).forEach(walk);
    };
    walk(tree);
    return lines;
  };
  const withSentence = (state: TodayScreenState, sentence: string): TodayScreenState => {
    if (state.kind !== 'loaded' || state.snapshot.recommendation.status !== 'recommended') {
      throw new Error('loaded recommendation fixture required');
    }
    return { ...state, snapshot: { ...state.snapshot, recommendation: {
      ...state.snapshot.recommendation, insightSentence: sentence, insightLocale: language,
    } } };
  };
  const windy = Object.fromEntries(Array.from({ length: 14 }, (_, index) =>
    [index + 10, { windSpeedMetersPerSecond: 6 }]));
  const states: readonly (readonly [string, TodayScreenState])[] = [
    ['rain window', insightState({ 11: rainHour, 12: rainHour })],
    ['wind all day', insightState(windy)],
    ['a late wind hour on a clear day', insightState({ 14: { windSpeedMetersPerSecond: 5 } })],
    ['hot evening', insightState({ 22: { apparentTemperatureCelsius: 24 }, 23: { apparentTemperatureCelsius: 24 } })],
    ['AI sentence over rain', withSentence(insightState({ 11: rainHour, 12: rainHour }),
      language === 'tr' ? 'Öğle saatlerinde yağmur var.' : 'Rain arrives around midday.')],
    // The observed repeat: an AI sentence about the wind above a second line about the wind.
    ['AI sentence over a wind hour', withSentence(insightState({ 14: { windSpeedMetersPerSecond: 5 } }),
      language === 'tr' ? 'Öğleden sonra rüzgâr çıkıyor.' : 'The wind picks up this afternoon.')],
  ];

  test.each(states)('%s: one weather line and no repeated line', async (_name, state) => {
    const result = await render(providers(
      <TodayScreen language={language} onOpenOutfitDetail={jest.fn()}
        onRefresh={jest.fn()} onAskAgain={jest.fn()} state={state} />,
      lightTheme, language,
    ));
    expect(result.queryAllByTestId('today-day-insight').length).toBeLessThanOrEqual(1);
    expect(result.queryByTestId('today-day-window')).toBeNull();
    const lines = visibleLines(result.toJSON());
    expect(lines.length).toBeGreaterThan(0);
    expect(lines.filter((line, index) => lines.indexOf(line) !== index)).toEqual([]);
    const presentation = createTodayPresentation(state, language, false, 'celsius', Date.now());
    if (presentation.kind !== 'loaded') throw new Error('loaded presentation required');
    expect(Object.keys(presentation)).not.toContain('dayWindow');
    if (state.kind === 'loaded' && state.snapshot.recommendation.status === 'recommended' &&
        state.snapshot.recommendation.insightSentence) {
      expect(result.getByTestId('today-day-insight'))
        .toHaveTextContent(state.snapshot.recommendation.insightSentence);
      // The deterministic fallback for the same weather is not shown beside it.
      const fallback = createTodayPresentation({ ...state, snapshot: { ...state.snapshot,
        recommendation: { ...state.snapshot.recommendation, insightSentence: undefined } } },
      language, false, 'celsius', Date.now());
      if (fallback.kind !== 'loaded' || !fallback.dayInsight) throw new Error('fallback line expected');
      expect(lines).not.toContain(fallback.dayInsight);
    }
  });
});

// O13 "Easier to see" on Today (renders 10 to 13): the switch draws the finishing touches at
// 24 points, lists the alternatives as full-width rows, stacks the offer's button over its
// text link, both 56-point targets, and every kuyara-drawn control but that link takes the
// 2-point strong edge. iOS Increase Contrast alone brings the edges, not the switch's layout.
describe('Today with Easier to see', () => {
  const offer: TodayAlertOffer = {
    ruleId: 'precipitation_onset',
    onAccept: jest.fn(async () => ({ outcome: 'enabled' } as const)),
    onDismiss: jest.fn(async () => undefined),
    onDismissBlocked: jest.fn(),
    onOpenSystemSettings: jest.fn(),
  };
  const edge = { borderColor: lightTheme.colors.borderStrong, borderWidth: 2 };

  async function renderToday(
    state: TodayScreenState,
    switchOn: boolean,
    system = { boldText: false, increaseContrast: false },
  ) {
    const result = await render(providers(
      <EasierToSeeContext value={switchOn}>
        <SystemVisibilityContext value={system}>
          <TodayScreen alertOffer={offer} language="en" onAskAgain={jest.fn()}
            onOpenOutfitDetail={jest.fn()} onRefresh={jest.fn()} state={state} />
        </SystemVisibilityContext>
      </EasierToSeeContext>,
    ));
    await fireEvent(result.getByTestId('today-content'), 'layout', {
      nativeEvent: { layout: { width: 358, height: 1000, x: 0, y: 0 } },
    });
    return result;
  }

  test('finishing touches draw at 24 points instead of 16', async () => {
    const cold = createTodayPresentation(coldTodayScreenState, 'en', false, 'celsius', fixtureNow);
    if (cold.kind !== 'loaded') throw new Error('Expected a loaded presentation.');
    const [accessory] = cold.suggestions[0].accessories;
    const result = await renderToday(coldTodayScreenState, true);
    expect(result.getByTestId(`today-accessory-${accessory.garmentTypeId}`, { includeHiddenElements: true }).props.height)
      .toBe(24);
  });

  test('with the route link the outfit and each alternative are pushed links whose drawing is the zoom source', async () => {
    const linkPress = jest.fn();
    const onOpenOutfitDetail = jest.fn();
    const href = (id: string) => ({ pathname: '/[id]' as const, params: { id } });
    mockLinkProps.mockClear();
    const result = await render(providers(
      <TodayScreen alertOffer={offer} language="en" onAskAgain={jest.fn()}
        onOpenOutfitDetail={onOpenOutfitDetail} onRefresh={jest.fn()}
        outfitDetailLink={{ href, onPress: linkPress }} state={todayScreenState} />,
    ));
    await fireEvent(result.getByTestId('today-content'), 'layout', {
      nativeEvent: { layout: { width: 358, height: 1000, x: 0, y: 0 } },
    });
    const [primary, ...alternates] = loadedPresentation().suggestions;
    const [primarySource, ...sources] = result.getAllByTestId('apple-zoom-source', { includeHiddenElements: true });
    expect(sources).toHaveLength(alternates.length);
    // S21: the outfit on the stage zooms out of its stage the same way, behind the same guard.
    expect(within(primarySource).getByTestId('today-stage', { includeHiddenElements: true })).toBeOnTheScreen();
    expect(within(primarySource).queryByTestId('today-archetype')).toBeNull();
    expect(mockLinkProps).toHaveBeenCalledWith(expect.objectContaining({
      asChild: true, href: href(primary.id), onPress: linkPress, push: true,
    }));
    for (const [index, suggestion] of alternates.entries()) {
      // Only the drawing grows into the detail; the caption stays outside the zoom source.
      expect(within(sources[index]).getByTestId(`today-alternate-stage-${suggestion.id}`,
        { includeHiddenElements: true })).toBeOnTheScreen();
      expect(within(sources[index]).queryByText(suggestion.title)).toBeNull();
      expect(mockLinkProps).toHaveBeenCalledWith(expect.objectContaining({
        asChild: true, href: href(suggestion.id), onPress: linkPress, push: true,
      }));
      // The link navigates by itself, so the card's own press handler opens nothing.
      await fireEvent.press(result.getByTestId(`today-alternate-${suggestion.id}`));
    }
    await fireEvent.press(result.getByTestId('today-archetype'));
    expect(onOpenOutfitDetail).not.toHaveBeenCalled();
    expect(result.getByTestId(`today-alternate-${alternates[0].id}`)).toHaveProp('role', 'button');
    // The pressed card still dims, though the link keeps only an object style.
    const card = result.getByTestId(`today-alternate-${alternates[0].id}`);
    await fireEvent(card, 'pressIn', { nativeEvent: {} });
    expect(StyleSheet.flatten(result.getByTestId(`today-alternate-${alternates[0].id}`).props.style).opacity)
      .toBe(lightTheme.interaction.pressedOpacity);
  });

  test('alternatives are full-width rows with the strong edge', async () => {
    const result = await renderToday(todayScreenState, true);
    for (const suggestion of loadedPresentation().suggestions.slice(1)) {
      expect(StyleSheet.flatten(result.getByTestId(`today-alternate-${suggestion.id}`).props.style))
        .toMatchObject({ ...edge, flexDirection: 'row', minHeight: 60 });
      expect(StyleSheet.flatten(
        result.getByTestId(`today-alternate-stage-${suggestion.id}`, { includeHiddenElements: true }).props.style,
      ).width).toBe(128);
    }
    expect(StyleSheet.flatten(result.getByTestId('today-outfit-list').props.style).flexDirection).toBe('column');
  });

  test('the offer stacks a 56-point button over a 56-point text link on the ground plane', async () => {
    const result = await renderToday(todayScreenState, true);
    const accept = result.getByTestId('today-alert-offer-accept');
    const dismiss = result.getByTestId('today-alert-offer-dismiss');
    expect(StyleSheet.flatten(accept.parent!.props.style)).toMatchObject({ flexDirection: 'column' });
    expect(StyleSheet.flatten(accept.props.style)).toMatchObject({ ...edge, minHeight: 56 });
    expect(within(accept).getByText(/./, { includeHiddenElements: true }))
      .toHaveStyle({ fontSize: typography.bodyStrong.fontSize, fontWeight: '700' });
    // The link keeps its small ink and takes no edge; only its target grows.
    const link = StyleSheet.flatten(dismiss.props.style);
    expect(link).toMatchObject({ minHeight: 56 });
    expect(link.borderWidth).toBeUndefined();
    expect(StyleSheet.flatten(within(dismiss).getByText(/./, { includeHiddenElements: true }).props.style).fontSize)
      .toBeLessThan(typography.bodyStrong.fontSize);
    // S15: the line itself is no card, so the edge belongs to its actions alone.
    expect(StyleSheet.flatten(result.getByTestId('today-alert-offer').props.style).borderWidth).toBeUndefined();
    expect(StyleSheet.flatten(result.getByTestId('today-ask-again').props.style)).toMatchObject({ ...edge, minHeight: 56 });
  });

  test('Increase Contrast alone draws the edges and keeps the ordinary layout', async () => {
    const result = await renderToday(todayScreenState, false, { boldText: false, increaseContrast: true });
    const accept = result.getByTestId('today-alert-offer-accept');
    expect(StyleSheet.flatten(accept.props.style)).toMatchObject({ ...edge, minHeight: 36 });
    expect(StyleSheet.flatten(accept.parent!.props.style)).toMatchObject({ flexDirection: 'row' });
    // The alternatives stay two-up tiles, and each tile's drawing plate takes the edge.
    for (const alternate of loadedPresentation().suggestions.slice(1)) {
      const tile = StyleSheet.flatten(result.getByTestId(`today-alternate-${alternate.id}`).props.style);
      expect(tile).toMatchObject({ width: (358 - spacing.md) / 2 });
      expect(tile.borderWidth).toBeUndefined();
      expect(StyleSheet.flatten(
        result.getByTestId(`today-alternate-stage-${alternate.id}`, { includeHiddenElements: true }).props.style,
      )).toMatchObject(edge);
    }
  });

  test('with the switch and both iPhone settings off nothing takes an edge', async () => {
    const result = await renderToday(todayScreenState, false);
    for (const id of ['today-alert-offer-accept', 'today-alert-offer-dismiss', 'today-ask-again']) {
      expect(StyleSheet.flatten(result.getByTestId(id).props.style).borderWidth).toBeUndefined();
    }
    expect(StyleSheet.flatten(result.getByTestId('today-alert-offer').props.style).borderWidth).toBeUndefined();
    for (const alternate of loadedPresentation().suggestions.slice(1)) {
      expect(StyleSheet.flatten(
        result.getByTestId(`today-alternate-stage-${alternate.id}`, { includeHiddenElements: true }).props.style,
      ).borderWidth).toBeUndefined();
    }
  });
});

// Phase 8: Today and outfit detail offer the tour their controls through plain wrappers, and
// every control keeps its own behaviour.
test('Today registers the badge, the outfit and Ask the stylist again for the tour', async () => {
  const registry = new TourTargetRegistry();
  const onOpenOutfitDetail = jest.fn();
  const result = await render(providers(
    <TourTargetsContext value={registry}>
      <TodayScreen language="en" onOpenOutfitDetail={onOpenOutfitDetail}
        onRefresh={jest.fn()} onAskAgain={jest.fn()} state={aiAssistedTodayScreenState} />
    </TourTargetsContext>,
  ));
  await fireEvent(result.getByTestId('today-content'), 'layout', {
    nativeEvent: { layout: { width: 358, height: 1000, x: 0, y: 0 } },
  });
  expect(['badge', 'outfit', 'again'].map((id) => registry.has(id as 'badge'))).toEqual([true, true, true]);
  const presentation = createTodayPresentation(aiAssistedTodayScreenState, 'en', false, 'celsius', fixtureNow);
  expect(registry.get('outfit')?.label()).toBe(
    presentation.kind === 'loaded' ? presentation.stageAccessibilityLabel : undefined,
  );
  expect(registry.get('outfit')?.reveal).toBeUndefined();
  expect(registry.get('outfit')?.scrollBy).toEqual(expect.any(Function));
  expect(registry.get('again')?.reveal).toEqual(expect.any(Function));
  expect(registry.get('again')?.scrollBy).toEqual(expect.any(Function));
  expect(registry.get('badge')?.reveal).toBeUndefined();
  expect(registry.get('badge')?.scrollBy).toBeUndefined();
  await fireEvent.press(result.getByRole('button', { name: registry.get('outfit')?.label() }));
  expect(onOpenOutfitDetail).toHaveBeenCalledTimes(1);
  // VoiceOver's activation of the tour's stand-in performs the same action.
  registry.get('outfit')?.activate?.();
  expect(onOpenOutfitDetail).toHaveBeenLastCalledWith(...onOpenOutfitDetail.mock.calls[0]);
  expect(onOpenOutfitDetail).toHaveBeenCalledTimes(2);
});

// Tour step 1 lights the badge and rings the outfit. The ring stands RING_OUTSET outside the
// outfit's target, so the gap between the two targets must be at least that, or the ring is
// drawn through the badge. The gap sits outside the outfit's target, never inside it.
test('the outfit target keeps the ring clear of the badge above it', async () => {
  const registry = new TourTargetRegistry();
  const result = await render(providers(
    <TourTargetsContext value={registry}>
      <TodayScreen language="en" onOpenOutfitDetail={jest.fn()}
        onRefresh={jest.fn()} onAskAgain={jest.fn()} state={aiAssistedTodayScreenState} />
    </TourTargetsContext>,
  ));
  await fireEvent(result.getByTestId('today-content'), 'layout', {
    nativeEvent: { layout: { width: 358, height: 1000, x: 0, y: 0 } },
  });
  expect(registry.has('badge')).toBe(true);
  const archetype = result.getByTestId('today-archetype', { includeHiddenElements: true });
  let target = archetype.parent;
  // The tour target is the plain view that reports its layout to the registry.
  const isTourTarget = (node: typeof target) =>
    node?.type === 'View' && node.props.collapsable === false && typeof node.props.onLayout === 'function';
  while (target && !isTourTarget(target)) target = target.parent;
  const targetStyle = StyleSheet.flatten(target?.props.style) ?? {};
  expect(targetStyle.marginTop).toBeGreaterThanOrEqual(RING_OUTSET);
  expect(StyleSheet.flatten(archetype.props.style).marginTop ?? 0).toBe(0);
});

test('outfit detail registers its first piece row by name and Wore this today for the tour', async () => {
  const registry = new TourTargetRegistry();
  const onWoreThis = jest.fn();
  const onEditPiece = jest.fn();
  const result = await render(providers(
    <TourTargetsContext value={registry}>
      <OutfitDetailScreen language="en" onEditPiece={onEditPiece} onWoreThis={onWoreThis}
        state={todayScreenState} suggestionId={todayOutfitId(1)} wardrobeItems={[]} worn={() => 'none'} />
    </TourTargetsContext>,
  ));
  const name = registry.get('piece')?.name();
  expect(name).toEqual(expect.any(String));
  expect(registry.get('piece')?.label()?.startsWith(`${name}, `)).toBe(true);
  expect(registry.has('worn')).toBe(true);
  // Detail left scrolled hides Wore this today above the window; the tour scrolls it back.
  expect(registry.get('worn')?.scrollBy).toEqual(expect.any(Function));
  // The piece row is the last control that speaks this label.
  await fireEvent.press(result.getAllByRole('button', { name: registry.get('piece')?.label() }).at(-1)!);
  expect(onEditPiece).toHaveBeenCalledWith(expect.objectContaining({ name }));
  registry.get('piece')?.activate?.();
  expect(onEditPiece).toHaveBeenCalledTimes(2);
  expect(onEditPiece.mock.calls[1][0]).toEqual(onEditPiece.mock.calls[0][0]);
  await fireEvent.press(result.getByTestId('outfit-detail-wore-this'));
  expect(onWoreThis).toHaveBeenCalledTimes(1);
});

// The tour's live gap passes a finger to the control beneath, and a drag there would scroll the
// screen under a spotlight that stays put. While the tour runs, Today and outfit detail scroll
// only when the tour asks.
test('Today and outfit detail cannot be scrolled by hand while the tour runs', async () => {
  const tour = (active: boolean) => ({
    active, restart: () => undefined, reportToday: () => undefined,
    reportReturningToday: () => undefined, reportPopCancelled: () => undefined,
  });
  const today = (active: boolean) => providers(
    <WalkthroughContext value={tour(active)}>
      <TodayScreen language="en" onOpenOutfitDetail={jest.fn()}
        onRefresh={jest.fn()} onAskAgain={jest.fn()} state={aiAssistedTodayScreenState} />
    </WalkthroughContext>,
  );
  const todayView = await render(today(true));
  expect(todayView.getByTestId('today-screen').props.scrollEnabled).toBe(false);
  await todayView.rerender(today(false));
  expect(todayView.getByTestId('today-screen').props.scrollEnabled).toBe(true);
  await todayView.unmount();

  const detail = (active: boolean) => providers(
    <WalkthroughContext value={tour(active)}>
      <OutfitDetailScreen language="en" onEditPiece={jest.fn()} onWoreThis={jest.fn()}
        state={todayScreenState} suggestionId={todayOutfitId(1)} wardrobeItems={[]} worn={() => 'none'} />
    </WalkthroughContext>,
  );
  const detailView = await render(detail(true));
  expect(detailView.getByTestId('outfit-detail-screen').props.scrollEnabled).toBe(false);
  await detailView.rerender(detail(false));
  expect(detailView.getByTestId('outfit-detail-screen').props.scrollEnabled).toBe(true);
});
