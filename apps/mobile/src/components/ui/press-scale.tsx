import { useState, type Ref } from 'react';
import {
  Pressable,
  type GestureResponderEvent,
  type PressableProps,
  type PressableStateCallbackType,
  type StyleProp,
  type ViewInstance,
  type ViewStyle,
} from 'react-native';
import Animated, {
  useAnimatedStyle,
  useSharedValue,
  withTiming,
} from 'react-native-reanimated';

import { useKuyaraTheme } from '@/theme/theme-context';

// Law 7's press feedback role: a pressed surface scales down and back with
// `motion.fast`. The value is the law's, and it lives here so no feature file
// authors a scale.
const PRESSED_SCALE = 0.97;

const AnimatedPressable = Animated.createAnimatedComponent(Pressable);

type PressScaleProps = PressableProps & Readonly<{
  /**
   * Drawn over `style` while pressed. A `Link` with `asChild` keeps only an object `style`,
   * so a pressable inside one names its pressed look here instead of in a style function.
   */
  pressedStyle?: StyleProp<ViewStyle>;
  /** Reaches the pressable, for moving VoiceOver's focus to it. */
  ref?: Ref<ViewInstance>;
}>;

/**
 * `Pressable` with Law 7's press response. The pressed state is tracked here rather
 * than read from `Pressable`'s render callback, so `style` and `children` keep their
 * function form and every existing pressed style, ripple and opacity survives: motion
 * layers on top of the visible state and is never the only indication of it.
 */
export function PressScale({
  children,
  onPressIn,
  onPressOut,
  pressedStyle,
  style,
  ...rest
}: PressScaleProps) {
  const theme = useKuyaraTheme();
  const [pressed, setPressed] = useState(false);
  const scale = useSharedValue(1);
  const scaleStyle = useAnimatedStyle(() => ({ transform: [{ scale: scale.get() }] }));

  const animateTo = (value: number) => {
    scale.set(
      withTiming(value, {
        duration: theme.motion.fast,
      }),
    );
  };

  // `hovered` belongs to the web target; on iOS and Android it is always false.
  const state: PressableStateCallbackType = { hovered: false, pressed };

  return (
    <AnimatedPressable
      onPressIn={(event: GestureResponderEvent) => {
        setPressed(true);
        animateTo(PRESSED_SCALE);
        onPressIn?.(event);
      }}
      onPressOut={(event: GestureResponderEvent) => {
        setPressed(false);
        animateTo(1);
        onPressOut?.(event);
      }}
      style={[typeof style === 'function' ? style(state) : style, pressed && pressedStyle, scaleStyle]}
      {...rest}>
      {typeof children === 'function' ? children(state) : children}
    </AnimatedPressable>
  );
}
