import { Stack, router } from 'expo-router';
import { renderRouter } from 'expo-router/testing-library';
import { act } from '@testing-library/react-native';
import { Text } from 'react-native';

import { useTransitionLanded } from '@/components/ui/use-transition-landed';

// The rule read from the real router, whose state a pushed screen reads on its own first render.
const firstRender: Record<string, boolean> = {};

function leaf(name: string) {
  return function Leaf() {
    const landed = useTransitionLanded();
    firstRender[name] ??= landed;
    return <Text>{name}</Text>;
  };
}

test('only the screen that opens its stack is landed on its first render, never a pushed one', async () => {
  await renderRouter({ _layout: () => <Stack />, index: leaf('root'), pushed: leaf('pushed') }, { initialUrl: '/' });
  await act(() => router.push('/pushed'));

  expect(firstRender).toEqual({ root: true, pushed: false });
});
