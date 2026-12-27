import { useFocusEffect } from 'expo-router';
import { useCallback } from 'react';

let holds = 0;

/**
 * While the calling screen is in front, a link that reaches the running app opens nothing, so
 * it cannot take that screen away unfinished. The link is dropped, not kept for later. A screen
 * that something else has covered holds nothing back.
 */
export function useHoldOffIncomingLinks(): void {
  useFocusEffect(useCallback(() => {
    holds += 1;
    return () => { holds -= 1; };
  }, []));
}

export function incomingLinksHeldOff(): boolean {
  return holds > 0;
}
