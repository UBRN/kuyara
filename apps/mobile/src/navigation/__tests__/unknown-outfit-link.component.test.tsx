import { screen } from '@testing-library/react-native';

import OutfitDetailPage from '@/app/(tabs)/(today)/[id]';
import { deliverLink, openLink } from '@/navigation/__tests__/app-route-tree';

const routes = { '(tabs)/(today)/[id]': OutfitDetailPage };
const todayStack = (app: Awaited<ReturnType<typeof openLink>>) =>
  app.getRouterState()?.routes[0]?.state?.routes[0]?.state?.routes[0]?.state?.routes.map(({ name }) => name);

test.each([
  ['cold', async () => openLink('kuyara:///settingz', { routes })],
  ['warm', async () => {
    const app = await openLink('/', { routes });
    await deliverLink('kuyara:///settingz');
    return app;
  }],
])('an unknown one-part link on a %s start lands on Today alone', async (_start, open) => {
  const app = await open();

  expect(screen.getByText('(tabs)/(today)/index')).toBeOnTheScreen();
  expect(screen).toHavePathname('/');
  expect(todayStack(app)).toEqual(['index']);
});
