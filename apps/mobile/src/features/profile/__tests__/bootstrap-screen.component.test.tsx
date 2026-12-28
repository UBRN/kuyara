import { fireEvent, render } from '@testing-library/react-native';
import { AccessibilityInfo } from 'react-native';
import { SafeAreaProvider } from 'react-native-safe-area-context';

import type { ProfileBootstrapFailureReason } from '@/features/profile/application/profile-application-controller';
import { BootstrapScreen } from '@/features/profile/presentation/bootstrap-screen';
import type { DatabaseFailure } from '@/infrastructure/sqlite/sqlite-failure';
import { LocalizationContext } from '@/localization/localization-context';
import { messages } from '@/localization/messages';
import { lightTheme } from '@/theme/theme';
import { KuyaraThemeContext } from '@/theme/theme-context';

const initialMetrics = {
  frame: { x: 0, y: 0, width: 390, height: 844 },
  insets: { top: 47, right: 0, bottom: 34, left: 0 },
};

async function renderError(
  reason: ProfileBootstrapFailureReason,
  databaseFailure: DatabaseFailure | null = null,
) {
  const onReportProblem = jest.fn();
  const onRetry = jest.fn();
  const rendered = await render(
    <LocalizationContext value={{ language: 'en', messages: messages.en, hour12: false }}>
      <KuyaraThemeContext value={lightTheme}>
        <SafeAreaProvider initialMetrics={initialMetrics}>
          <BootstrapScreen
            databaseFailure={databaseFailure}
            onReportProblem={onReportProblem}
            onRetry={onRetry}
            reason={reason}
            status="error"
          />
        </SafeAreaProvider>
      </KuyaraThemeContext>
    </LocalizationContext>,
  );
  return { onReportProblem, onRetry, rendered };
}

test.each([
  'database-open',
  'migration',
  'profile-load',
] as const)('bootstrap error renders the %s body and retries', async (reason) => {
  const { onReportProblem, onRetry, rendered } = await renderError(reason);

  expect(rendered.getByText(messages.en.bootstrap.errorReasonBodies[reason])).toBeTruthy();
  // RNTL 14's `fireEvent` wraps an async act; two un-awaited presses overlap and leave the
  // next render empty.
  await fireEvent.press(rendered.getByRole('button', { name: messages.en.bootstrap.retryAction }));
  expect(onRetry).toHaveBeenCalledTimes(1);
  await fireEvent.press(rendered.getByRole('button', { name: messages.en.bootstrap.reportAction }));
  expect(onReportProblem).toHaveBeenCalledTimes(1);
});

test('a full disk asks for space, and the other stage sentences stay away', async () => {
  const { rendered } = await renderError('migration', 'disk-full');
  const copy = messages.en.bootstrap;
  expect(rendered.getByText(copy.databaseFailureBodies['disk-full'])).toBeTruthy();
  expect(rendered.queryByText(copy.errorReasonBodies.migration)).toBeNull();
  expect(rendered.getByText(copy.errorBody)).toBeTruthy();
});

test('a damaged file points to Report a problem and does not promise the data is safe', async () => {
  const { rendered } = await renderError('database-open', 'corrupt');
  const copy = messages.en.bootstrap;
  expect(rendered.getByText(copy.databaseFailureBodies.corrupt)).toBeTruthy();
  expect(rendered.queryByText(copy.errorReasonBodies['database-open'])).toBeNull();
  expect(rendered.queryByText(copy.errorBody)).toBeNull();
  expect(rendered.getByRole('button', { name: copy.reportAction })).toBeTruthy();
  for (const language of [messages.en, messages.tr]) {
    expect(language.bootstrap.databaseFailureBodies.corrupt).toContain(language.bootstrap.reportAction);
  }
});

// VoiceOver ignores the card alert role and live region, so iOS speaks the failure itself.
test('the bootstrap failure is spoken on iOS, title and body together', async () => {
  const announce = jest.spyOn(AccessibilityInfo, 'announceForAccessibility').mockImplementation(() => undefined);
  announce.mockClear();
  await renderError('database-open');
  const copy = messages.en.bootstrap;
  expect(announce).toHaveBeenCalledTimes(1);
  expect(announce).toHaveBeenCalledWith(`${copy.errorTitle}. ${copy.errorBody}`);
  announce.mockRestore();
});

// The sentence the person can act on is the one spoken: free some space, or Report a problem.
test.each(['disk-full', 'corrupt'] as const)('a %s failure is spoken with its own sentence', async (databaseFailure) => {
  const announce = jest.spyOn(AccessibilityInfo, 'announceForAccessibility').mockImplementation(() => undefined);
  announce.mockClear();
  await renderError('migration', databaseFailure);
  const copy = messages.en.bootstrap;
  expect(announce).toHaveBeenCalledWith(`${copy.errorTitle}. ${copy.databaseFailureBodies[databaseFailure]}`);
  announce.mockRestore();
});
