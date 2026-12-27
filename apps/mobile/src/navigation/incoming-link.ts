import { isAccountScenarioName } from '@/features/account/application/account-screens';
import type { telemetryFilteredRouteParams } from '@/features/analytics/domain/telemetry-route-params';
import { detailFromBand, detailOfTomorrow } from '@/features/today/application/outfit-detail-state';
import { pieceColorsFromParam, pieceColorsParam } from '@/features/today/application/piece-colors';
import {
  isWardrobeRouteId,
  parseStructuralCategoryParam,
  parseWardrobeEntryStateParam,
} from '@/features/wardrobe/application/wardrobe-form';

type LinkValue = (text: string) => string | undefined;

// What a link may say in each parameter, read by the parser its route uses. A parameter that is
// not here never comes from a link: the app writes it itself, or it is a segment of the path.
const linkValues = new Map<string, LinkValue>(Object.entries({
  accountScenario: (text) => (isAccountScenarioName(text) ? text : undefined),
  added: (text) => (isWardrobeRouteId(text) ? text : undefined),
  category: parseStructuralCategoryParam,
  colors: (text) => pieceColorsParam(pieceColorsFromParam(text)),
  day: (text) => (text === detailOfTomorrow ? text : undefined),
  filter: parseWardrobeEntryStateParam,
  from: (text) => (text === detailFromBand ? text : undefined),
} satisfies Partial<Record<(typeof telemetryFilteredRouteParams)[number], LinkValue>>));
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
 * router hands every parameter to the navigation metrics (ADR 0033 section 7), so a
 * parameter is kept only with a value its route knows, written afresh: the router decodes a value
 * more than once, and an encoded `&` or `#` would come out as a parameter of its own. Anything
 * else and the fragment are removed. A phrase for the Closet add form is handed to `holdPhrase` and
 * replaced by its arrival number, so its words never enter the router (ADR 0042 section 6). A
 * link that repeats the phrase, or writes it in a way that cannot be read, carries none.
 */
export function cleanIncomingLink(link: string, holdPhrase: (phrase: string) => number): string {
  const [address = ''] = link.split('#', 1);
  const queryStart = address.indexOf('?');
  if (queryStart < 0) return address;
  const path = address.slice(0, queryStart);
  const kept: string[] = [];
  const phrases: (string | null)[] = [];
  for (const pair of address.slice(queryStart + 1).split('&')) {
    const [name = '', ...value] = pair.split('=');
    const key = decoded(name);
    if (key === null) continue;
    const text = decoded(value.join('='));
    if (key === 'phrase') phrases.push(text);
    const known = text === null ? undefined : linkValues.get(key)?.(text);
    if (known) kept.push(`${key}=${encodeURIComponent(known)}`);
  }
  const [phrase] = phrases;
  if (typeof phrase === 'string' && phrases.length === 1 && closetAddPath.test(path)) kept.push(`arrival=${holdPhrase(phrase)}`);
  return kept.length > 0 ? `${path}?${kept.join('&')}` : path;
}
