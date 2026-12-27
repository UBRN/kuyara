import { act, fireEvent, type render } from '@testing-library/react-native';
import { StyleSheet } from 'react-native';

type Node = ReturnType<Awaited<ReturnType<typeof render>>['getByTestId']>;

const viewport = { width: 390, height: 844 };
const rowHeight = 170;
// Shorter than the space between two rows, so some step stands with an edge inside it.
const step = 11;

/**
 * The most a vertical virtualised list draws at once, by `countDrawn`, while it scrolls over a
 * little more than one row. Each step lays the content out as the screen does, one child under the
 * other with the content container's own gap between them, and lets the list draw its next batches.
 */
export async function mostDrawnWhileScrolling(list: Node, countDrawn: () => number): Promise<number> {
  const { gap = 0 } = StyleSheet.flatten(list.props.contentContainerStyle) ?? {};
  const content = (list.children as Node[]).find((child) => child.children
    .some((cell) => typeof cell !== 'string' && cell.props.onFocusCapture))!;
  const settle = async (offset: number) => {
    let y = 0;
    for (const child of content.children as Node[]) {
      const height = StyleSheet.flatten(child.props.style)?.height ?? rowHeight;
      if (child.props.onLayout) {
        await fireEvent(child, 'layout', { nativeEvent: { layout: { x: 0, y, width: viewport.width, height } } });
      }
      y += height + gap;
    }
    const contentSize = { width: viewport.width, height: y - gap };
    await fireEvent(list, 'contentSizeChange', contentSize.width, contentSize.height);
    await fireEvent.scroll(list, { nativeEvent: {
      contentOffset: { x: 0, y: offset }, contentSize, layoutMeasurement: viewport, zoomScale: 1 } });
    await act(async () => { jest.advanceTimersByTime(100); });
  };

  jest.useFakeTimers();
  try {
    await fireEvent(list, 'layout', { nativeEvent: { layout: { x: 0, y: 0, ...viewport } } });
    let most = 0;
    for (let offset = 0; offset < rowHeight + 2 * step; offset += step) {
      for (let pass = 0; pass < 4; pass++) await settle(offset);
      most = Math.max(most, countDrawn());
    }
    return most;
  } finally {
    jest.useRealTimers();
  }
}
