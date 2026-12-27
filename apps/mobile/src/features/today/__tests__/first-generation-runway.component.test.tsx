import { act, fireEvent, render, within } from '@testing-library/react-native';
import type { ReactElement } from 'react';
import { AccessibilityInfo, Alert, AppState, Dimensions, StyleSheet, View, type ViewInstance } from 'react-native';
import * as Reanimated from 'react-native-reanimated';
import { SafeAreaProvider } from 'react-native-safe-area-context';

import { runwayDressingDuration } from '@/garment-art';
import { flatLayStack } from '@/garment-art/compose-flat-lay';
import { garmentPaletteContrast as contrastRatio } from '@/garment-art/garment-palette';
import {
  resetReviewRequestProcess,
  REVIEW_REQUEST_SETTLE_MS,
  ReviewRequestObserver,
} from '@/features/feedback/application/review-request-observer';
import type { RecommendationPhase } from '@/features/recommendation/application/recommendation-application-controller';
import { FirstGenerationRunway, type RunwayOutfit } from '@/features/today/presentation/first-generation-runway';
import { runwayField } from '@/features/today/presentation/runway-palette';
import { messages } from '@/localization/messages';
import { darkTheme, lightTheme, typography, type KuyaraTheme } from '@/theme/theme';
import { KuyaraThemeContext } from '@/theme/theme-context';

jest.mock('expo-router', () => {
  const React = jest.requireActual('react') as typeof import('react');
  return { useFocusEffect: (effect: () => void | (() => void)) => React.useEffect(effect, [effect]) };
});

const mockRequestReview = jest.fn(async () => undefined);
jest.mock('@/features/feedback/data/store-review', () => ({ requestStoreReview: () => mockRequestReview() }));
jest.mock('@/features/profile/application/profile-context', () => ({
  useProfileApplication: () => ({ state: { status: 'ready', profile: { onboardingCompleted: true } } }),
}));

const onSkip = jest.fn();
const chosen: RunwayOutfit = {
  id: 'ai-option',
  pieces: [
    { slot: 'primary_top', garmentTypeId: 't_shirt', category: 'top' },
    { slot: 'bottom', garmentTypeId: 'trousers', category: 'bottom' },
    { slot: 'footwear', garmentTypeId: 'sneakers', category: 'footwear' },
  ],
  palette: {
    optionId: 'ai-option', formality: 'casual', temperatureC: 12, condition: 'rain', isNight: false,
    pieces: [
      { slot: 'primary_top', garmentTypeId: 't_shirt' },
      { slot: 'bottom', garmentTypeId: 'trousers' },
      { slot: 'footwear', garmentTypeId: 'sneakers' },
    ],
  },
};
const draftSlots = ['primary_top', 'bottom', 'outer_layer', 'mid_layer', 'footwear'];
const props = {
  active: true,
  completed: false,
  language: 'en' as const,
  phase: 'asking-stylist' as RecommendationPhase | null,
  weather: { condition: 'rain', daypart: 'day' as const, insight: null as string | null },
  outfit: null as RunwayOutfit | null,
  onSkip,
  onVisibleChange: undefined as ((visible: boolean) => void) | undefined,
};
const initialMetrics = {
  frame: { x: 0, y: 0, width: 390, height: 844 },
  insets: { top: 59, right: 0, bottom: 34, left: 0 },
};
const copy = messages.en.today.loading;
const dressing = runwayDressingDuration(chosen.pieces.length, lightTheme.motion);

function runway(overrides: Partial<typeof props> = {}, theme: KuyaraTheme = lightTheme) {
  return (
    <KuyaraThemeContext.Provider value={theme}>
      <SafeAreaProvider initialMetrics={initialMetrics}>
        <FirstGenerationRunway {...props} {...overrides} />
      </SafeAreaProvider>
    </KuyaraThemeContext.Provider>
  );
}

// The rating request beside the runway: it waits until nothing is presented over the screen.
const withReviewRequest = (element: ReactElement) => <><ReviewRequestObserver />{element}</>;
function reviewRequestPrepared() {
  resetReviewRequestProcess();
  mockRequestReview.mockClear();
  AppState.currentState = 'active';
}

type Result = Awaited<ReturnType<typeof render>>;
const hidden = { includeHiddenElements: true };
const progressValue = (result: Result) =>
  result.getByTestId('first-generation-progress').props.accessibilityValue.text;
const drafts = (result: Result) => draftSlots.filter((slot) => result.queryByTestId(`runway-draft-${slot}`, hidden));
const dressed = (result: Result) =>
  [...draftSlots, 'one_piece'].filter((slot) => result.queryByTestId(`runway-dressed-${slot}`, hidden));

async function laidOut(result: Result) {
  await act(() => fireEvent(result.getByTestId('first-generation-stage'), 'layout', {
    nativeEvent: { layout: { x: 0, y: 0, width: 358, height: 420 } },
  }));
}

beforeEach(() => { jest.useFakeTimers(); onSkip.mockClear(); });
afterEach(() => { jest.useRealTimers(); jest.restoreAllMocks(); });

test('shows only once a first generation starts, on the field of the day', async () => {
  const result = await render(runway({ active: false }));
  expect(result.queryByTestId('first-generation-runway')).toBeNull();
  await result.rerender(runway());
  await act(() => jest.advanceTimersByTime(0));
  const root = result.getByTestId('first-generation-runway');
  expect(root).toBeOnTheScreen();
  expect(StyleSheet.flatten(root.props.style).backgroundColor).toBe(lightTheme.runway.rain);
});

test('only neutral drafts come on before the answer: five marks, one draft every 1.2 seconds', async () => {
  const result = await render(runway());
  await laidOut(result);
  for (const slot of draftSlots) expect(result.getByTestId(`runway-mark-${slot}`, hidden)).toBeTruthy();
  expect(progressValue(result)).toBe(copy.progress.waiting);

  expect(drafts(result)).toEqual([]);
  await act(() => jest.advanceTimersByTime(599));
  expect(drafts(result)).toEqual([]);
  await act(() => jest.advanceTimersByTime(1));
  expect(drafts(result)).toEqual(['primary_top']);
  await act(() => jest.advanceTimersByTime(1_200));
  expect(drafts(result)).toEqual(['primary_top', 'bottom']);
  await act(() => jest.advanceTimersByTime(1_200 * 3));
  expect(drafts(result)).toEqual(draftSlots);
  // The spoken value never counts the drafts; nothing on the board is the outfit yet.
  expect(progressValue(result)).toBe(copy.progress.waiting);
  expect(dressed(result)).toEqual([]);
});

test('no outfit is drawn until the answer is handed over, whatever the phase says', async () => {
  const result = await render(runway({ phase: 'answer-received' }));
  await laidOut(result);
  await act(() => jest.advanceTimersByTime(8_000));
  expect(dressed(result)).toEqual([]);
  expect(drafts(result)).toEqual(draftSlots);
  expect(result.getByTestId('first-generation-line').props.accessibilityLabel)
    .toBe(messages.en.today.phase['answer-received']);
});

test('the answer dresses the chosen pieces, the extra drafts leave, then All set holds', async () => {
  const result = await render(runway());
  await laidOut(result);
  await act(() => jest.advanceTimersByTime(600 + 1_200 * 4));

  await result.rerender(runway({ active: false, completed: true, phase: null, outfit: chosen }));
  await act(() => jest.advanceTimersByTime(0));
  expect(dressed(result)).toEqual(['primary_top', 'bottom', 'footwear']);
  expect(result.queryByTestId('runway-mark-primary_top', hidden)).toBeNull();
  expect(result.getByTestId('first-generation-line')).toHaveTextContent(copy.chosen);
  expect(progressValue(result)).toBe(copy.progress.dressing);
  expect(result.queryByTestId('first-generation-success')).toBeNull();

  await act(() => jest.advanceTimersByTime(dressing));
  expect(result.getByTestId('first-generation-success')).toHaveTextContent(copy.allSet);
  expect(progressValue(result)).toBe(copy.progress.done);
  expect(result.getByTestId('first-generation-progress').props.accessibilityValue.now).toBe(100);
  await act(() => jest.advanceTimersByTime(799));
  expect(result.getByTestId('first-generation-runway')).toBeOnTheScreen();
  await act(() => jest.advanceTimersByTime(1));
  expect(result.queryByTestId('first-generation-runway')).toBeNull();
});

// The dressed pieces fly to Today's flat lay and the band takes them over in its own
// stacking, so no layer changes from front to back at the hand-off.
test('the dressed pieces lie in the flat lay\'s stacking, as Today\'s band draws them', async () => {
  const rainySmart: RunwayOutfit = {
    id: 'rainy-smart',
    pieces: [
      { slot: 'primary_top', garmentTypeId: 'shirt', category: 'top' },
      { slot: 'bottom', garmentTypeId: 'trousers', category: 'bottom' },
      { slot: 'mid_layer', garmentTypeId: 'sweater', category: 'top' },
      { slot: 'outer_layer', garmentTypeId: 'rain_jacket', category: 'outerwear' },
      { slot: 'footwear', garmentTypeId: 'ankle_boots', category: 'footwear' },
    ],
    palette: {
      optionId: 'rainy-smart', formality: 'smart', temperatureC: 9, condition: 'rain', isNight: false,
      pieces: [
        { slot: 'primary_top', garmentTypeId: 'shirt' },
        { slot: 'bottom', garmentTypeId: 'trousers' },
        { slot: 'mid_layer', garmentTypeId: 'sweater' },
        { slot: 'outer_layer', garmentTypeId: 'rain_jacket' },
        { slot: 'footwear', garmentTypeId: 'ankle_boots' },
      ],
    },
  };
  const result = await render(runway());
  await laidOut(result);
  await result.rerender(runway({ active: false, completed: true, phase: null, outfit: rainySmart }));
  await act(() => jest.advanceTimersByTime(0));
  const drawn = result.getAllByTestId(/^runway-dressed-/, hidden)
    .map((node) => String(node.props.testID).replace('runway-dressed-', ''));
  expect(drawn).toEqual(flatLayStack.filter((slot) => rainySmart.pieces.some((piece) => piece.slot === slot)));
  expect(drawn).toEqual(['outer_layer', 'mid_layer', 'bottom', 'primary_top', 'footwear']);
});

// The runway draws a dressed piece's shadow alone, under a fill that pours over it: a view's
// shadow needs its drawing, so on iOS too that shadow stays the SVG filter, one per piece.
test('each dressed piece casts its shadow alone through the SVG filter, not a view shadow', async () => {
  const result = await render(runway());
  await laidOut(result);
  await result.rerender(runway({ active: false, completed: true, phase: null, outfit: chosen }));
  await act(() => jest.advanceTimersByTime(0));
  for (const { slot } of chosen.pieces) {
    const piece = result.getByTestId(`runway-dressed-${slot}`, hidden);
    const count = (name: string) => piece.queryAll((node) => String(node.type).includes(name)).length;
    expect(count('FeGaussianBlur')).toBe(1);
    expect(count('FeMerge')).toBe(0);
    expect(piece.queryAll((node) => node.type === 'View' && StyleSheet.flatten(node.props.style)?.shadowColor != null))
      .toHaveLength(0);
  }
});

// Law 7's full-screen transition: the layer fades on `deliberate` rather than cutting to
// Today, stays in the tree while it fades, and reports hidden only once it has gone.
test('the runway fades out on the deliberate role, then leaves and reports hidden', async () => {
  const onVisibleChange = jest.fn();
  const result = await render(runway({ onVisibleChange }));
  await laidOut(result);
  expect(onVisibleChange).toHaveBeenLastCalledWith(true);

  // The test mock lands every fade at once; hold the landing to read the fade itself.
  let land: ((finished: boolean) => void) | undefined;
  const withTiming = jest.spyOn(Reanimated, 'withTiming').mockImplementation(((
    toValue: number, config: { duration?: number }, callback?: (finished: boolean) => void,
  ) => {
    if (toValue === 0 && config?.duration === lightTheme.motion.deliberate) land = callback;
    return toValue;
  }) as typeof Reanimated.withTiming);
  await result.rerender(runway({ active: false, completed: true, phase: null, outfit: chosen, onVisibleChange }));
  await act(() => jest.advanceTimersByTime(dressing + 800));

  const layer = result.getByTestId('first-generation-runway', hidden);
  expect(land).toBeDefined();
  expect(layer.props.pointerEvents).toBe('none');
  expect(layer.props.accessibilityViewIsModal).toBe(false);
  expect(layer.props.accessibilityElementsHidden).toBe(true);
  expect(result.queryByTestId('first-generation-runway')).toBeNull();
  expect(onVisibleChange).not.toHaveBeenCalledWith(false);

  // The hand-off to the React Native runtime is a microtask, which the fake clock owns.
  await act(() => { land?.(true); jest.advanceTimersByTime(0); });
  expect(result.queryByTestId('first-generation-runway', hidden)).toBeNull();
  expect(onVisibleChange).toHaveBeenLastCalledWith(false);
  withTiming.mockRestore();
});

test('the rating request waits while the runway generates, holds All set and fades out, then asks once', async () => {
  reviewRequestPrepared();
  const result = await render(withReviewRequest(runway()));
  await laidOut(result);
  await act(() => jest.advanceTimersByTime(REVIEW_REQUEST_SETTLE_MS * 3));
  expect(mockRequestReview).not.toHaveBeenCalled();

  let land: ((finished: boolean) => void) | undefined;
  jest.spyOn(Reanimated, 'withTiming').mockImplementation(((
    toValue: number, config: { duration?: number }, callback?: (finished: boolean) => void,
  ) => {
    if (toValue === 0 && config?.duration === lightTheme.motion.deliberate) land = callback;
    return toValue;
  }) as typeof Reanimated.withTiming);
  await result.rerender(withReviewRequest(runway({ active: false, completed: true, phase: null, outfit: chosen })));
  await act(() => jest.advanceTimersByTime(dressing));
  expect(result.getByTestId('first-generation-success')).toHaveTextContent(copy.allSet);
  await act(() => jest.advanceTimersByTime(799));
  expect(mockRequestReview).not.toHaveBeenCalled();

  // The runway leaves on its fade; the screen stays held until the fade has landed.
  await act(() => jest.advanceTimersByTime(1));
  expect(land).toBeDefined();
  await act(() => jest.advanceTimersByTime(REVIEW_REQUEST_SETTLE_MS * 3));
  expect(mockRequestReview).not.toHaveBeenCalled();

  await act(() => { land?.(true); jest.advanceTimersByTime(0); });
  expect(result.queryByTestId('first-generation-runway', hidden)).toBeNull();
  await act(() => jest.advanceTimersByTime(REVIEW_REQUEST_SETTLE_MS - 1));
  expect(mockRequestReview).not.toHaveBeenCalled();
  await act(() => jest.advanceTimersByTime(1));
  expect(mockRequestReview).toHaveBeenCalledTimes(1);
  await act(() => jest.advanceTimersByTime(REVIEW_REQUEST_SETTLE_MS * 3));
  expect(mockRequestReview).toHaveBeenCalledTimes(1);
});

test('a runway that starts after mount fades in rather than appearing in one frame', async () => {
  const withTiming = jest.spyOn(Reanimated, 'withTiming');
  const result = await render(runway({ active: false }));
  withTiming.mockClear();
  await result.rerender(runway());
  await act(() => jest.advanceTimersByTime(0));
  expect(result.getByTestId('first-generation-runway')).toBeOnTheScreen();
  expect(withTiming).toHaveBeenCalledWith(1, { duration: lightTheme.motion.deliberate, easing: expect.anything() }, expect.any(Function));
  withTiming.mockRestore();
});

test('an early answer stops the drafts; the slots that never came on enter dressed', async () => {
  const result = await render(runway());
  await laidOut(result);
  await act(() => jest.advanceTimersByTime(700));
  expect(drafts(result)).toEqual(['primary_top']);

  await result.rerender(runway({ outfit: chosen }));
  await act(() => jest.advanceTimersByTime(5_000));
  // Only the one draft that had come on stays to hand over; no further draft arrives.
  expect(drafts(result)).toEqual(['primary_top']);
  expect(dressed(result)).toEqual(['primary_top', 'bottom', 'footwear']);
});

test('rotates the insight, the phase and the one tip every two seconds', async () => {
  const insight = 'Rain keeps on until 14:00.';
  const result = await render(runway({ weather: { ...props.weather, insight } }));
  expect(result.getByTestId('first-generation-line')).toHaveTextContent(insight);
  // The leaving line is dropped from the JS thread once its fade lands, a queued call here.
  await act(() => jest.advanceTimersByTime(2_000));
  await act(() => jest.runAllTicks());
  expect(result.getByTestId('first-generation-line')).toHaveTextContent(messages.en.today.phase['asking-stylist']);
  await act(() => jest.advanceTimersByTime(2_000));
  await act(() => jest.runAllTicks());
  expect(result.getByTestId('first-generation-line')).toHaveTextContent(copy.tip);
  expect(result.getByTestId('first-generation-line').props.accessibilityLiveRegion).toBe('polite');
});

// The rotating line's slot holds two lines at the text size in use, so a rotation from a
// one-line tip to a two-line insight never grows the text group and rescales the board.
// The test renderer lays out no text, so the slot's reserved room is what is measured.
test('at the largest standard text size the line keeps two lines of room through a rotation', async () => {
  const originalWindow = Dimensions.get('window');
  Dimensions.set({ window: { ...originalWindow, fontScale: 1.353 } });
  try {
    const insight = 'Rain keeps on until 14:00, so a coat with a hood stays on all day.';
    const result = await render(runway({ weather: { ...props.weather, insight } }));
    await laidOut(result);
    const slot = () => StyleSheet.flatten(result.getByTestId('first-generation-line').props.style);
    const stageHeight = () => StyleSheet.flatten(result.getByTestId('first-generation-stage').props.style).height;
    const before = { slot: slot().minHeight, stage: stageHeight() };
    expect(before.slot).toBeGreaterThanOrEqual(2 * typography.body.lineHeight * 1.353);

    await act(() => jest.advanceTimersByTime(2_000));
    await act(() => jest.runAllTicks());
    expect(result.getByTestId('first-generation-line')).toHaveTextContent(messages.en.today.phase['asking-stylist']);
    expect({ slot: slot().minHeight, stage: stageHeight() }).toEqual(before);
  } finally {
    Dimensions.set({ window: originalWindow });
  }
});

// Law 7: the rotating line and "All set" crossfade instead of snapping; the spoken line is
// one node that stays, so its announcements do not change with the visible words.
test('each new line crossfades in on the one spoken node, and All set crossfades in after', async () => {
  const withTiming = jest.spyOn(Reanimated, 'withTiming');
  const result = await render(runway());
  const spoken = result.getByTestId('first-generation-line');
  withTiming.mockClear();
  await act(() => jest.advanceTimersByTime(2_000));
  expect(withTiming).toHaveBeenCalledWith(0, { duration: lightTheme.motion.fast, easing: expect.anything() }, expect.any(Function));
  expect(withTiming).toHaveBeenCalledWith(1, { duration: lightTheme.motion.normal, easing: expect.anything() });
  expect(result.getByTestId('first-generation-line')).toBe(spoken);
  expect(spoken.props.accessibilityLabel).toBe(messages.en.today.phase['asking-stylist']);

  await result.rerender(runway({ active: false, completed: true, phase: null, outfit: chosen }));
  withTiming.mockClear();
  await act(() => jest.advanceTimersByTime(dressing));
  expect(result.getByTestId('first-generation-success')).toBeOnTheScreen();
  expect(withTiming).toHaveBeenCalledWith(1, { duration: lightTheme.motion.normal, easing: expect.anything() });
  withTiming.mockRestore();
});

test('particles stay inside the board band', async () => {
  const result = await render(runway());
  await laidOut(result);
  const particles = result.getByTestId('first-generation-particles', hidden);
  expect(result.getByTestId('first-generation-stage')).toContainElement(particles);
});

test('skip appears at ten seconds, uses the native alert roles and leaves with the answer', async () => {
  const alert = jest.spyOn(Alert, 'alert').mockImplementation(() => undefined);
  const result = await render(runway());
  await laidOut(result);
  await act(() => jest.advanceTimersByTime(9_999));
  expect(result.queryByTestId('first-generation-skip')).toBeNull();
  const withTiming = jest.spyOn(Reanimated, 'withTiming');
  await act(() => jest.advanceTimersByTime(1));
  // Skip arrives as content entering, on the fast role.
  expect(withTiming).toHaveBeenCalledWith(1, { duration: lightTheme.motion.fast, easing: expect.anything() });
  withTiming.mockRestore();
  await fireEvent.press(result.getByTestId('first-generation-skip'));
  expect(alert).toHaveBeenCalledTimes(1);
  const buttons = alert.mock.calls[0][2]!;
  expect(buttons[0]).toMatchObject({ text: copy.keepWaiting, isPreferred: true, style: 'cancel' });
  expect(buttons[1]).toMatchObject({ text: copy.skipWait, style: 'destructive' });
  buttons[1].onPress?.();
  expect(onSkip).toHaveBeenCalledTimes(1);
  expect(result.getByTestId('first-generation-skip').props.accessibilityRole).toBe('button');

  // Skipping saves the device's pick, which the runway then dresses as the answer.
  await result.rerender(runway({ active: false, completed: true, outfit: chosen }));
  expect(result.queryByTestId('first-generation-skip')).toBeNull();
  expect(dressed(result)).toEqual(['primary_top', 'bottom', 'footwear']);
  await act(() => jest.advanceTimersByTime(dressing + 800));
  expect(result.queryByTestId('first-generation-runway')).toBeNull();
});

// R10-3: the plain button's `brandAccent` label reads 3.05:1 on the light rain field. The
// Skip is text, so it needs 4.5:1 on every field the runway can wear, in both appearances.
test.each([['light', lightTheme], ['dark', darkTheme]] as const)(
  '%s: the Skip label wears the text ink and reads 4.5:1 on every field',
  async (_appearance, theme) => {
    for (const condition of ['clear', 'cloudy', 'rain', 'snow'] as const) {
      const result = await render(runway({ weather: { ...props.weather, condition } }, theme));
      await laidOut(result);
      await act(() => jest.advanceTimersByTime(10_000));
      const skip = result.getByTestId('first-generation-skip');
      const ink = StyleSheet.flatten(within(skip).getByText(copy.skipWait, hidden).props.style).color;
      const field = theme.runway[runwayField(condition)];
      expect(ink).toBe(theme.colors.textPrimary);
      expect(contrastRatio(ink, field)).toBeGreaterThanOrEqual(4.5);
      // Nothing else on the button changes: the capsule stays clear at rest.
      expect(StyleSheet.flatten(skip.props.style).backgroundColor).toBe('transparent');
      await result.unmount();
    }
  },
);

test('the runway is an in-screen layer, never a modal over the tab bar', async () => {
  const result = await render(runway());
  // A React Native Modal renders a native modal host, which would sit above the tab bar.
  expect(JSON.stringify(result.toJSON())).not.toContain('ModalHostView');
  const root = result.getByTestId('first-generation-runway');
  expect(StyleSheet.flatten(root.props.style)).toMatchObject({ position: 'absolute', bottom: 0, top: 0 });
});

// VoiceOver ignores live regions, so the wait and the completion are spoken: each phase once,
// never the rotating tips, and "All set" when the outfit is dressed.
test('speaks each phase once and All set on completion, and not the rotating line', async () => {
  const announce = jest.spyOn(AccessibilityInfo, 'announceForAccessibility').mockImplementation(() => undefined);
  announce.mockClear();
  const result = await render(runway());
  await act(() => jest.advanceTimersByTime(0));
  expect(announce).toHaveBeenLastCalledWith(messages.en.today.phase['asking-stylist']);
  await act(() => jest.advanceTimersByTime(4_000));
  expect(announce).toHaveBeenCalledTimes(1);
  await result.rerender(runway({ phase: 'using-standard' }));
  expect(announce).toHaveBeenLastCalledWith(messages.en.today.phase['using-standard']);
  expect(announce).toHaveBeenCalledTimes(2);
  await result.rerender(runway({ active: false, completed: true, outfit: chosen }));
  await act(() => jest.advanceTimersByTime(dressing + 100));
  expect(announce).toHaveBeenLastCalledWith(copy.allSet);
  expect(announce).toHaveBeenCalledTimes(3);
});

// ADR 0020's one exception: a completed wait hands over to Today's stage. The field shrinks
// once into the stage plate, each piece travels to its place there in reading order a
// stagger step apart, and the runway leaves the tree once the last piece has landed.
describe('the hand-off to Today', () => {
  const stageColor = lightTheme.atmosphere.clearDay;
  const stage = { x: 16, y: 140, width: 358, height: 300 };
  const target = () => ({
    current: {
      node: { measureInWindow: (done: (...frame: number[]) => void) =>
        done(stage.x, stage.y, stage.width, stage.height) } as unknown as View,
      color: stageColor,
      radius: 26,
    },
  });
  const frames: Record<string, readonly number[]> = {
    'first-generation-runway': [0, 0, 390, 844],
    'first-generation-stage': [16, 120, 358, 420],
  };
  beforeEach(() => {
    jest.spyOn(View.prototype as unknown as ViewInstance, 'measureInWindow').mockImplementation(function measured(
      this: { props: { testID?: string } },
      done: (...frame: number[]) => void,
    ) {
      const frame = frames[this.props.testID ?? ''];
      if (frame) done(...frame);
    });
  });

  async function completed(overrides: Partial<Parameters<typeof runway>[0]> & Record<string, unknown> = {}) {
    const result = await render(runway(overrides));
    await laidOut(result);
    await result.rerender(runway({ ...overrides, active: false, completed: true, phase: null, outfit: chosen }));
    return result;
  }

  test('the field shrinks into the stage plate and the pieces travel in reading order', async () => {
    const onLeave = jest.fn();
    const onHandedOff = jest.fn();
    const withDelay = jest.spyOn(Reanimated, 'withDelay');
    // The test mock lands every spring at once; hold the landings to read the hand-off.
    const springs: ((finished?: boolean) => void)[] = [];
    const withSpring = jest.spyOn(Reanimated, 'withSpring').mockImplementation(((toValue: number, _config: unknown,
      callback?: (finished?: boolean) => void) => {
      if (callback) springs.push(callback);
      return toValue;
    }) as typeof Reanimated.withSpring);
    const result = await completed({ handoffTarget: target(), onLeave, onHandedOff } as never);
    // The board dresses and All set holds; only the hand-off is read from here on.
    await act(() => jest.advanceTimersByTime(dressing));
    withDelay.mockClear();
    withSpring.mockClear();
    springs.length = 0;
    await act(() => jest.advanceTimersByTime(800));

    expect(onLeave).toHaveBeenCalledWith(true);
    const layer = result.getByTestId('first-generation-runway', hidden);
    expect(StyleSheet.flatten(layer.props.style).backgroundColor).toBe('transparent');
    expect(layer.props.pointerEvents).toBe('none');
    // The plate starts as the whole field and shrinks on the spatial role into the stage.
    const plate = StyleSheet.flatten(result.getByTestId('first-generation-plate', hidden).props.style);
    expect(plate).toMatchObject({ left: 0, top: 0, width: 390, height: 844, borderRadius: 0 });
    expect(withSpring).toHaveBeenCalledWith(1, lightTheme.springs.spatial);
    // Each piece's travel lands on the arrival role and reports its landing.
    expect(withSpring.mock.calls.filter(([, config, landed]) =>
      config === lightTheme.springs.arrival && landed !== undefined)).toHaveLength(chosen.pieces.length);
    // Each piece leaves one stagger step after the one before it, in the board's reading order.
    // (The test mock re-runs the dressing's own delayed pours on every render; they are not
    // multiples of the stagger step.)
    const { stagger } = lightTheme.motion;
    const steps = [0, stagger, 2 * stagger];
    // The pieces are drawn in the flat lay's stacking, so the delays are read sorted.
    expect(withDelay.mock.calls.map(([delay]) => delay).filter((delay) => steps.includes(delay))
      .sort((a, b) => a - b)).toEqual(steps);
    expect(onHandedOff).not.toHaveBeenCalled();

    await act(() => { springs.forEach((land) => land(true)); jest.advanceTimersByTime(0); });
    expect(onHandedOff).toHaveBeenCalledTimes(1);
    expect(result.queryByTestId('first-generation-runway', hidden)).toBeNull();
  });

  test('the rating request waits through the hand-off and asks once every piece has reached Today', async () => {
    reviewRequestPrepared();
    const springs: ((finished?: boolean) => void)[] = [];
    jest.spyOn(Reanimated, 'withSpring').mockImplementation(((toValue: number, _config: unknown,
      callback?: (finished?: boolean) => void) => {
      if (callback) springs.push(callback);
      return toValue;
    }) as typeof Reanimated.withSpring);
    const result = await render(withReviewRequest(runway({ handoffTarget: target() } as never)));
    await laidOut(result);
    await result.rerender(withReviewRequest(runway({ handoffTarget: target(), active: false, completed: true,
      phase: null, outfit: chosen } as never)));
    await act(() => jest.advanceTimersByTime(dressing + 800 + REVIEW_REQUEST_SETTLE_MS * 3));
    expect(springs.length).toBeGreaterThan(0);
    expect(mockRequestReview).not.toHaveBeenCalled();

    await act(() => { springs.forEach((land) => land(true)); jest.advanceTimersByTime(0); });
    expect(result.queryByTestId('first-generation-runway', hidden)).toBeNull();
    await act(() => jest.advanceTimersByTime(REVIEW_REQUEST_SETTLE_MS));
    expect(mockRequestReview).toHaveBeenCalledTimes(1);
  });

  // In the dark appearance the board stands on the garment plate inside the dark field, and
  // that plate, not the whole field, is what shrinks into Today's stage.
  test('dark: the board stands on the plate, which starts at the band and shrinks into the stage', async () => {
    const result = await render(runway({ handoffTarget: target() } as never, darkTheme));
    await laidOut(result);
    const ground = StyleSheet.flatten(result.getByTestId('first-generation-plate-ground', hidden).props.style);
    expect(ground).toMatchObject({ backgroundColor: darkTheme.colors.stage, borderRadius: 26 });
    await result.rerender(runway({ handoffTarget: target(), active: false, completed: true, phase: null,
      outfit: chosen } as never, darkTheme));
    await act(() => jest.advanceTimersByTime(dressing + 800));
    const plate = StyleSheet.flatten(result.getByTestId('first-generation-plate', hidden).props.style);
    expect(plate).toMatchObject({ left: 16, top: 120, width: 358, height: 420, borderRadius: 26 });
    expect(StyleSheet.flatten(result.getByTestId('first-generation-plate-ground', hidden).props.style)
      .backgroundColor).toBe('transparent');
  });

  test('light: the field is the board ground and no plate is drawn inside it', async () => {
    const result = await render(runway());
    await laidOut(result);
    expect(result.queryByTestId('first-generation-plate-ground', hidden)).toBeNull();
  });

  test('a skipped wait fades out over Today instead', async () => {
    const onLeave = jest.fn();
    jest.spyOn(Alert, 'alert').mockImplementation((_title, _message, buttons) => buttons?.[1]?.onPress?.());
    const result = await render(runway({ handoffTarget: target(), onLeave } as never));
    await laidOut(result);
    await act(() => jest.advanceTimersByTime(10_000));
    await fireEvent.press(result.getByTestId('first-generation-skip'));
    await result.rerender(runway({ active: false, completed: true, phase: null, outfit: chosen,
      handoffTarget: target(), onLeave } as never));
    await act(() => jest.advanceTimersByTime(dressing + 800));

    expect(onLeave).toHaveBeenCalledWith(false);
    expect(result.queryByTestId('first-generation-plate', hidden)).toBeNull();
    expect(result.queryByTestId('first-generation-runway')).toBeNull();
  });

  test('a failed wait fades out over Today, and so does a wait with no stage drawn', async () => {
    const onLeave = jest.fn();
    const failed = await render(runway({ handoffTarget: target(), onLeave } as never));
    await failed.rerender(runway({ active: false, handoffTarget: target(), onLeave } as never));
    await act(() => jest.advanceTimersByTime(0));
    expect(onLeave).toHaveBeenLastCalledWith(false);
    expect(failed.queryByTestId('first-generation-plate', hidden)).toBeNull();

    onLeave.mockClear();
    const unseen = await completed({ handoffTarget: { current: null }, onLeave } as never);
    await act(() => jest.advanceTimersByTime(dressing + 800));
    expect(onLeave).toHaveBeenLastCalledWith(false);
    expect(unseen.queryByTestId('first-generation-plate', hidden)).toBeNull();
  });
});
