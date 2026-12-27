// Observe's expo-router integration exports the resolved path and every serializable route
// and query parameter on each navigation metric. A key listed here is dropped from the
// metric and, because any drop happens, the resolved path is replaced with `urlHidden`, so
// only the route pattern (`/(tabs)/(profile)/wardrobe/[id]`) leaves the device.
//
// Observe takes no list of what to keep, so an incoming link may carry only parameters of this
// list, each with a value its route knows: `navigation/incoming-link.ts` removes everything
// else before the router sees the link.
// Together they leave a metric only a route pattern the app declares or a fixed path.
//
// The list is every dynamic segment and every query parameter the app can put into a URL:
// outfit option ids, the day an outfit detail belongs to, whether it opened from Today's band
// and the colours it opens painted in, wardrobe item ids, catalog garment type ids, the Closet
// ownership filter, the id of the item the Closet add flow has just saved, the consent presentation
// nonce, the picker's return target, the account screens' development scenario, the arrival
// number of a phrase Siri's Closet add brought (never its words, ADR 0042) and the segments of
// an unknown path, which the router puts under `not-found`.
// Place search never becomes a route parameter; the Weather location screen holds its query
// in component state. A `telemetry-route-params`
// test scans `src/app` and the `useLocalSearchParams` call sites and fails when a new
// parameter appears without being listed here.
export const telemetryFilteredRouteParams = [
  'accountScenario',
  'added',
  'arrival',
  'category',
  'colors',
  'day',
  'filter',
  'from',
  'garmentTypeId',
  'id',
  'itemId',
  'not-found',
  'presentation',
  'returnTo',
  'selectedTypeId',
] as const;
