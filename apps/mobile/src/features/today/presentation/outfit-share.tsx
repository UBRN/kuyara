import { Stack } from 'expo-router';
import { useRef, useState, type Ref } from 'react';
import { Platform, StyleSheet, View, type ViewInstance } from 'react-native';
import Svg, { Path } from 'react-native-svg';

import { AppText, Icon } from '@/components/ui';
import { GarmentBoard, type GarmentOutfitPalette, measureGarmentBoardHeight, useGarmentCut } from '@/garment-art';
import { brandSymbolPaths, brandSymbolViewBox } from '@/components/ui/brand-symbol';
import { shareSnapshot } from '@/components/ui/share-snapshot';
import { IOS_STORE_URL } from '@/config/store-links';
import type {
  LoadedOutfitPresentation,
  LoadedTodayPresentation,
} from '@/features/today/presentation/today-presentation';
import { useLocalization } from '@/localization/use-messages';
import { useEasierToSee } from '@/theme/easier-to-see';
import { radii, spacing } from '@/theme/theme';
import { PlateView } from '@/theme/plate-theme';
import { useKuyaraTheme } from '@/theme/theme-context';

// A 9:16 card, a story's shape: 1080 by 1920 pixels on a 3x screen.
const CARD_WIDTH = 360;
const CARD_HEIGHT = 640;
const CARD_INSET = spacing.lg;
const BOARD_WIDTH = CARD_WIDTH - CARD_INSET * 2;
// Law 6: 20 beside the body line; the symbol's master viewBox keeps its own margin, so the
// lockup's mark is drawn at 28 to read at the name's height.
const PLACE_SYMBOL_SIZE = 20;
const BRAND_SYMBOL_SIZE = 28;

type ShareProps = Readonly<{
  presentation: LoadedTodayPresentation;
  suggestion: LoadedOutfitPresentation;
  /** The palette detail draws the outfit in, kept colours included (O15). */
  palette: GarmentOutfitPalette;
}>;

/**
 * The detail toolbar's share button. A press draws the outfit card off screen, hands it to the
 * share sheet as an image, and unmounts it. iOS only: Android's share sheet takes no file from
 * React Native's own Share API.
 */
export function OutfitShareAction(props: ShareProps) {
  const { messages } = useLocalization();
  const cardRef = useRef<ViewInstance>(null);
  const [capturing, setCapturing] = useState(false);
  if (Platform.OS !== 'ios') return null;

  const capture = () => {
    void shareSnapshot(cardRef, {
      fileName: `kuyara-${props.presentation.dateKey}.png`,
      message: messages.today.share.message(IOS_STORE_URL),
    }).then(() => setCapturing(false));
  };

  return (
    <>
      <Stack.Toolbar placement="right">
        <Stack.Toolbar.Button
          accessibilityLabel={messages.today.share.action}
          disabled={capturing}
          icon="square.and.arrow.up"
          onPress={() => setCapturing(true)}
        />
      </Stack.Toolbar>
      {capturing ? (
        <View
          accessibilityElementsHidden
          importantForAccessibility="no-hide-descendants"
          pointerEvents="none"
          style={styles.offscreen}>
          {/* Laid out once, then drawn on the next frame. */}
          <OutfitShareCard {...props} onLayout={() => requestAnimationFrame(capture)} ref={cardRef} />
        </View>
      ) : null}
    </>
  );
}

/** The shared image: the outfit drawn large on its weather stage, the place, and the kuyara name. */
export function OutfitShareCard({
  presentation,
  suggestion,
  palette,
  onLayout,
  ref,
}: ShareProps & Readonly<{ onLayout?: () => void; ref?: Ref<ViewInstance> }>) {
  const theme = useKuyaraTheme();
  const { messages } = useLocalization();
  const easierToSee = useEasierToSee();
  const cut = useGarmentCut();
  const stageColor = theme.atmosphere[presentation.atmosphere];

  return (
    <View
      collapsable={false}
      onLayout={onLayout}
      ref={ref}
      style={[styles.card, { backgroundColor: theme.colors.background }]}
      testID="outfit-share-card">
      {/* The board is the subject, at detail's scale, with the place it was dressed for under it. */}
      <View style={styles.body}>
        <PlateView
          color={stageColor}
          style={[styles.stage, {
            height: measureGarmentBoardHeight(suggestion.boardPieces, BOARD_WIDTH, 'detail', cut, false, easierToSee),
          }]}>
          <GarmentBoard
            accessibilityLabel={suggestion.boardAccessibilityLabel}
            decorative
            palette={palette}
            pieces={suggestion.boardPieces}
            preset="detail"
            stageColor={stageColor}
            width={BOARD_WIDTH}
          />
        </PlateView>
        <View style={styles.placeRow}>
          <Icon color={theme.colors.iconSecondary} name="location" size={PLACE_SYMBOL_SIZE} />
          <AppText numberOfLines={2} style={styles.shrink} variant="bodyStrong">
            {presentation.header.location}
          </AppText>
        </View>
      </View>
      <View style={styles.row}>
        <Svg
          height={BRAND_SYMBOL_SIZE}
          viewBox={`0 0 ${brandSymbolViewBox} ${brandSymbolViewBox}`}
          width={BRAND_SYMBOL_SIZE}>
          {brandSymbolPaths.map((d) => <Path d={d} fill={theme.colors.brandAccent} key={d} />)}
        </Svg>
        <AppText variant="bodyStrong">{messages.today.share.brandName}</AppText>
      </View>
    </View>
  );
}

const styles = StyleSheet.create({
  // Out of the window's bounds but in its hierarchy, so the capture can draw it.
  offscreen: { left: -CARD_WIDTH * 4, position: 'absolute', top: 0 },
  card: {
    height: CARD_HEIGHT,
    paddingHorizontal: CARD_INSET,
    paddingVertical: spacing['2xl'],
    width: CARD_WIDTH,
  },
  body: { flex: 1, gap: spacing.md, justifyContent: 'center' },
  // Today's stage corner, so the shared board stands where the user first saw it.
  stage: { borderRadius: radii.stage, overflow: 'hidden', width: BOARD_WIDTH },
  row: { alignItems: 'center', flexDirection: 'row', gap: spacing.sm },
  // The glyph sits with the first line of wrapped words, as every glyph-and-words row does.
  placeRow: { alignItems: 'flex-start', flexDirection: 'row', gap: spacing.sm },
  shrink: { flexShrink: 1 },
});
