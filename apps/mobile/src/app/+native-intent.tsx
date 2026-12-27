import { clearInitialURL } from 'expo-linking';

import { holdClosetPhrase } from '@/features/wardrobe/application/closet-phrase-arrivals';
import { cleanIncomingLink } from '@/navigation/incoming-link';
import { incomingLinksHeldOff } from '@/navigation/incoming-link-hold';

// The router calls this with every link that opens the app or reaches it while it runs.
export function redirectSystemPath({ path }: Readonly<{ path: string; initial: boolean }>): string {
  if (incomingLinksHeldOff()) {
    // The system keeps the link too, and a router built again in this process would open it.
    clearInitialURL();
    // An empty answer leaves the running app where it is.
    return '';
  }
  return cleanIncomingLink(path, holdClosetPhrase);
}
