import type { RefObject } from 'react';
import { Link, type Href } from 'expo-router';
import { StyleSheet, View, type StyleProp, type ViewInstance, type ViewStyle } from 'react-native';

import { AppText, Crossfade, PressScale, useBandWidth, useScreenGutters } from '@/components/ui';
import { GarmentBoard, measureGarmentBoardHeight, useGarmentCut } from '@/garment-art';
import type { PaintedColors } from '@/features/today/application/piece-colors';
import { ArrivesAfterHandoff, Dimmed } from '@/features/today/presentation/today-motion';
import type { LoadedOutfitPresentation, TodayHero } from '@/features/today/presentation/today-presentation';
import { TourTarget } from '@/features/walkthrough/application/tour-target';
import { spacing } from '@/theme/theme';
import { useEasierToSee } from '@/theme/easier-to-see';
import { OnPlate } from '@/theme/plate-theme';
import { useKuyaraTheme } from '@/theme/theme-context';

export type StageOutfit = Pick<LoadedOutfitPresentation, 'id' | 'boardPieces' | 'palette'> & Readonly<{ replaced: boolean }>;

export type OutfitDetailLink = Readonly<{
  /** `fromBand` opens the outfit Today's band draws, so its detail starts from the band; `colors` paint it. */
  href: (id: string, fromBand?: boolean, colors?: PaintedColors) => Href;
  onPress: (event: Readonly<{ preventDefault: () => void }>) => void;
}>;

/**
 * Today's hero: the outfit's name over its stage, one target that opens its detail. The stage
 * is a cornerless band reaching both screen edges, past the page's gutters, and the board on
 * it is the flat lay (garment-board.md section 10). A worn look with no detail (`detailId`
 * null) is drawn the same way and opens nothing; one in other colours opens its outfit's detail
 * in `detailColors`.
 */
export function TodayOutfit({
  carriedOutfitId,
  contentWidth,
  detailColors,
  detailId,
  holdRise,
  leavingOutfit,
  onLeavingLeft,
  onOpenOutfitDetail,
  onStageLayout,
  outfitDetailLink,
  primary,
  replaces,
  scrollBy,
  stageAccessibilityLabel,
  stageColor,
  stageRef,
  updating,
}: Readonly<{
  carriedOutfitId: string | null;
  contentWidth: number;
  detailColors: PaintedColors | undefined;
  detailId: string | null;
  holdRise: boolean;
  leavingOutfit: StageOutfit | null;
  onLeavingLeft: () => void;
  onOpenOutfitDetail: (id: string, fromBand?: boolean, colors?: PaintedColors) => void;
  onStageLayout: (() => void) | undefined;
  outfitDetailLink: OutfitDetailLink | undefined;
  primary: TodayHero;
  replaces: boolean;
  scrollBy: (dy: number) => void;
  stageAccessibilityLabel: string;
  stageColor: string;
  stageRef: RefObject<ViewInstance | null>;
  updating: boolean;
}>) {
  const theme = useKuyaraTheme();
  const easierToSee = useEasierToSee();
  const cut = useGarmentCut();
  const gutters = useScreenGutters();
  const bandWidth = useBandWidth(contentWidth);
  const stageHeight = measureGarmentBoardHeight(primary.boardPieces, bandWidth, 'today', cut, true, easierToSee);

  const primaryStage = (
    <View
      accessibilityElementsHidden
      importantForAccessibility="no-hide-descendants"
      // A zoom source keeps only an object style, as the link below does.
      style={StyleSheet.flatten<StyleProp<ViewStyle>>([
        styles.stage,
        {
          backgroundColor: stageColor,
          width: bandWidth,
          // P2: the stage is as tall as its fitted board, never the free space.
          height: stageHeight,
        },
      ])}
      onLayout={onStageLayout}
      ref={stageRef}
      testID="today-stage">
      <OnPlate color={stageColor}>
        {leavingOutfit ? (
          // The leaving board is centred in the new stage's frame, whatever height its
          // own fitted board has.
          <View style={[styles.leavingBoard, { height: stageHeight, width: bandWidth }]}>
            <GarmentBoard
              accessibilityLabel=""
              decorative
              fit
              key={leavingOutfit.id}
              onLeft={onLeavingLeft}
              palette={leavingOutfit.palette}
              pieces={leavingOutfit.boardPieces}
              preset="today"
              stageColor={stageColor}
              testID="today-leaving-board"
              width={bandWidth}
            />
          </View>
        ) : null}
        <GarmentBoard
          accessibilityLabel={stageAccessibilityLabel}
          // ADR 0021 section 10's transition between suggestions: the key is the
          // option identity, so a new recommendation re-mounts the board: the old
          // pieces drop and fade, then the new ones rise, while a refresh that
          // returns the same outfit leaves it still. The rise is never the only
          // signal; the archetype and freshness line also change with it.
          key={primary.id}
          fit
          holdRise={holdRise}
          replaces={replaces}
          palette={primary.palette}
          pieces={primary.boardPieces}
          preset="today"
          // The outfit the runway carried onto the stage has already arrived.
          rise={primary.id !== carriedOutfitId}
          stageColor={stageColor}
          testID={`today-primary-board-${primary.id}`}
          width={bandWidth}
        />
      </OnPlate>
    </View>
  );
  const archetype = (
    // A re-ask replaces the title with a crossfade rather than a snap.
    <ArrivesAfterHandoff index={3}>
      <Crossfade contentKey={primary.title}>
        <AppText
          style={[styles.archetypeName, { marginLeft: gutters.left, marginRight: gutters.right }]}
          testID="today-archetype"
          variant="label">
          {primary.title}
        </AppText>
      </Crossfade>
    </ArrivesAfterHandoff>
  );
  const primaryCard = detailId === null ? (
    <View accessible accessibilityLabel={stageAccessibilityLabel} testID={`today-primary-${primary.id}`}>
      {archetype}
      {primaryStage}
    </View>
  ) : (
    <PressScale
      accessible
      accessibilityLabel={stageAccessibilityLabel}
      onPress={outfitDetailLink ? undefined : () => onOpenOutfitDetail(detailId, true, detailColors)}
      pressedStyle={{ opacity: theme.interaction.pressedOpacity }}
      // `role` outranks the link's own, so the outfit still reads as a button.
      role="button"
      // The stage's one accessible element, so automation finds the settled outfit here.
      testID={`today-primary-${primary.id}`}>
      {archetype}
      {outfitDetailLink ? <Link.AppleZoom>{primaryStage}</Link.AppleZoom> : primaryStage}
    </PressScale>
  );

  return (
    <Dimmed dimmed={updating} revealKey={primary.id}>
      <TourTarget
        activate={detailId === null ? undefined : () => onOpenOutfitDetail(detailId, true, detailColors)}
        id="outfit"
        label={stageAccessibilityLabel}
        scrollBy={scrollBy}
        style={[styles.outfitTarget, { marginLeft: -gutters.left, marginRight: -gutters.right }]}>
        {outfitDetailLink && detailId !== null ? (
          // S21: on iOS the outfit's detail zooms out of the stage, as an alternative's does.
          <Link asChild href={outfitDetailLink.href(detailId, true, detailColors)} onPress={outfitDetailLink.onPress} push>
            {primaryCard}
          </Link>
        ) : primaryCard}
      </TourTarget>
    </Dimmed>
  );
}

const styles = StyleSheet.create({
  // The gap above the outfit sits outside its tour target, so the tour's ring clears the badge.
  outfitTarget: { marginTop: spacing.md },
  archetypeName: { marginBottom: spacing.sm },
  stage: { overflow: 'hidden' },
  leavingBoard: { justifyContent: 'center', left: 0, position: 'absolute', top: 0 },
});
