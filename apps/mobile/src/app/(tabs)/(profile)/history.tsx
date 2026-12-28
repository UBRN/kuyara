import { Stack, useFocusEffect } from 'expo-router';
import { useCallback, useMemo, useState } from 'react';

import { useTransitionLanded } from '@/components/ui';
import { useScreenViewed } from '@/features/analytics/application/use-screen-viewed';
import { useRecommendationApplication } from '@/features/recommendation/application/recommendation-application-context';
import { weekSummary } from '@/features/recommendation/domain/outfit-history-week';
import { HistoryScreen, type HistoryEntry } from '@/features/profile/presentation/history-screen';
import { useMessages } from '@/localization/use-messages';
import { useOpenTabRoot } from '@/navigation/open-tab-root';

export default function HistoryRoute() {
  useScreenViewed('history');
  const messages = useMessages();
  const { dressingDayKey, outfitHistory, reevaluateLocalDay } = useRecommendationApplication();
  const [entries, setEntries] = useState<readonly HistoryEntry[] | null>(null);
  const [loadFailed, setLoadFailed] = useState(false);
  const transitionLanded = useTransitionLanded();
  const openTabRoot = useOpenTabRoot();
  // The dressing day the application already read from the device clock: on Sunday evening
  // History opens with the week's look back, derived from the looks on screen.
  const summary = useMemo(
    () => (entries && dressingDayKey ? weekSummary(entries, dressingDayKey) : null),
    [dressingDayKey, entries],
  );

  // Opening History reads the clock again, as Today does, so Sunday 18:00 is seen on arrival.
  useFocusEffect(useCallback(() => { reevaluateLocalDay(); }, [reevaluateLocalDay]));
  const read = useCallback((live: () => boolean) => {
    if (!outfitHistory) return;
    void outfitHistory.list().then(
      (records) => {
        if (!live()) return;
        setEntries(records);
        setLoadFailed(false);
      },
      () => { if (live()) setLoadFailed(true); },
    );
  }, [outfitHistory]);
  useFocusEffect(useCallback(() => {
    let live = true;
    read(() => live);
    return () => { live = false; };
  }, [read]));

  return (
    <>
      {/* ADR 0028: History is a pushed Profile screen with a native large title and the
          platform's back to Profile, as the Closet list is. */}
      <Stack.Screen
        options={{ headerLargeTitle: true, headerShown: true, headerTitle: messages.profile.historyLabel }}
      />
      <HistoryScreen entries={entries} loadFailed={loadFailed} onOpenToday={() => openTabRoot('/')}
        onRetry={() => read(() => true)}
        transitionLanded={transitionLanded} weekSummary={summary} />
    </>
  );
}
