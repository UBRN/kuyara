import { telemetryFilteredRouteParams } from '@/features/analytics/domain/telemetry-route-params';

const knownParams = new Set<string>(telemetryFilteredRouteParams);
const closetAddPath = /\/wardrobe\/new\/?$/;

function decoded(text: string): string | null {
  try {
    return decodeURIComponent(text.replace(/\+/g, ' '));
  } catch {
    return null; // a link is untrusted input, and one that throws here would stop the launch
  }
}

/**
 * What the router is given of a link that opens the app. A link can carry any text, and the
 * router hands every parameter to the navigation metrics (ADR 0033 section 7), so only the
 * parameters the app's own routes read are kept, all of which the metrics drop; anything else
 * and the fragment are removed. A phrase for the Closet add form is handed to `holdPhrase` and
 * replaced by its arrival number, so its words never enter the router (ADR 0042 section 6). A
 * link that repeats the phrase carries none.
 */
export function cleanIncomingLink(link: string, holdPhrase: (phrase: string) => number): string {
  const [address = ''] = link.split('#', 1);
  const queryStart = address.indexOf('?');
  if (queryStart < 0) return address;
  const path = address.slice(0, queryStart);
  const kept: string[] = [];
  const phrases: string[] = [];
  for (const pair of address.slice(queryStart + 1).split('&')) {
    const [name = '', ...value] = pair.split('=');
    const key = decoded(name);
    // The arrival number is the app's own; a link never brings one.
    if (key !== null && key !== 'arrival' && knownParams.has(key)) kept.push(pair);
    const text = key === 'phrase' ? decoded(value.join('=')) : null;
    if (text !== null) phrases.push(text);
  }
  const [phrase] = phrases;
  if (phrase !== undefined && phrases.length === 1 && closetAddPath.test(path)) kept.push(`arrival=${holdPhrase(phrase)}`);
  return kept.length > 0 ? `${path}?${kept.join('&')}` : path;
}
