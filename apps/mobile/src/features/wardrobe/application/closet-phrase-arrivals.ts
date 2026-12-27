/**
 * Where a Siri phrase waits between the link that brought it and the Closet add form (ADR 0042
 * section 6). The route carries only an arrival number, because the router keeps every
 * parameter it is given in its own record of navigations. One phrase waits at a time, in memory.
 */
let waiting: Readonly<{ arrival: number; phrase: string }> | null = null;
let arrivals = 0;

/** Holds a phrase and returns its arrival number; each arrival, of the same words too, is new. */
export function holdClosetPhrase(phrase: string): number {
  arrivals += 1;
  waiting = { arrival: arrivals, phrase };
  return arrivals;
}

/** The phrase waiting under an `arrival` route parameter, or null once forgotten or replaced. */
export function heldClosetPhrase(arrival: string | string[] | undefined): Readonly<{ arrival: number; phrase: string }> | null {
  return waiting !== null && String(waiting.arrival) === arrival ? waiting : null;
}

export function forgetClosetPhrase(arrival: string | string[] | undefined): void {
  if (heldClosetPhrase(arrival) !== null) waiting = null;
}
