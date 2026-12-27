import { useEffect } from 'react';

let holds = 0;

/**
 * While the calling screen is mounted, a link that reaches the running app opens nothing, so it
 * cannot take that screen away unfinished. The link is dropped, not kept for later.
 */
export function useHoldOffIncomingLinks(): void {
  useEffect(() => {
    holds += 1;
    return () => { holds -= 1; };
  }, []);
}

export function incomingLinksHeldOff(): boolean {
  return holds > 0;
}
