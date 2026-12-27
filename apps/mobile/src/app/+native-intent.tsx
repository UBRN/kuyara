import { holdClosetPhrase } from '@/features/wardrobe/application/closet-phrase-arrivals';
import { cleanIncomingLink } from '@/navigation/incoming-link';

// The router calls this with every link that opens the app or reaches it while it runs.
export function redirectSystemPath({ path }: Readonly<{ path: string; initial: boolean }>): string {
  return cleanIncomingLink(path, holdClosetPhrase);
}
