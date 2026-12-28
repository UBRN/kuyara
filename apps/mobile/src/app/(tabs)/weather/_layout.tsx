import { PrimaryTabStack } from '@/navigation/primary-tab-stack';

// A screen in this tab that fails to draw shows a short message with Try again in its place.
export { RouteErrorBoundary as ErrorBoundary } from '@/navigation/route-error-boundary';

// The tab's root stays beneath a pushed screen reached by a deep link, as on Profile.
export const unstable_settings = { anchor: 'index' };

export default PrimaryTabStack;
