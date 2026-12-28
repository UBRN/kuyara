import { useCallback, useEffect, useEffectEvent, useMemo, useRef, useState } from 'react';
import { AccessibilityInfo, Linking, StyleSheet, TextInput, View, type LayoutChangeEvent } from 'react-native';
import Animated, { useAnimatedRef } from 'react-native-reanimated';

import { AppText, Button, haptics, Icon, Presence, Screen, Surface, useTextScaling } from '@/components/ui';
import { garmentUsualColorFamilies } from '@/garment-art';
import { useErrorAnnouncement } from '@/components/ui/use-error-announcement';
import type { ClothingPreference } from '@/domain/preferences';
import { getGarmentType } from '@/features/catalog/domain/garment-catalog';
import type {
  GarmentTypeId,
  StructuralCategory,
} from '@/features/catalog/domain/garment-taxonomy';
import {
  createWardrobeFormValues,
  fillWardrobeFormFromPhrase,
  hasWardrobeOverrides,
  mapWardrobeCreateValues,
  mapWardrobeUpdateValues,
  selectWardrobeGarmentType,
  startingColorFamily,
  validateWardrobeForm,
  wardrobeFormValuesEqual,
  type WardrobeFormValues,
  type WardrobePhraseFill,
} from '@/features/wardrobe/application/wardrobe-form';
import {
  unchangedWardrobePhoto,
  type WardrobePhotoChange,
} from '@/features/wardrobe/application/wardrobe-photo-manager';
import type { StagedWardrobePhoto } from '@/features/wardrobe/data/wardrobe-photo-adapters';
import {
  colorChoiceFamily,
  type ClosetColorChoice,
} from '@/features/wardrobe/domain/closet-color-options';
import type {
  WardrobeEntryState,
  WardrobeItem,
} from '@/features/wardrobe/domain/wardrobe-item';
import { WARDROBE_NAME_MAX_LENGTH } from '@/features/wardrobe/domain/wardrobe-name';
import {
  classifyWardrobePhotoProblem,
  type WardrobePhotoProblem,
  type WardrobePhotoSource,
} from '@/features/wardrobe/domain/wardrobe-photo';
import {
  closetColorName,
  ClosetColorPalette,
} from '@/features/wardrobe/presentation/closet-color-palette';
import { FormToolbar } from '@/features/wardrobe/presentation/form-toolbar';
import { GarmentTypePicker } from '@/features/wardrobe/presentation/garment-type-picker';
import { OwnershipChoice } from '@/features/wardrobe/presentation/ownership-choice';
import { PiecePreviewStage } from '@/features/wardrobe/presentation/piece-preview-stage';
import { WardrobeCategoryChip } from '@/features/wardrobe/presentation/wardrobe-category-chip';
import { useStagedWardrobePhoto } from '@/features/wardrobe/presentation/use-staged-wardrobe-photo';
import {
  showWardrobeConfirmation,
  type WardrobeConfirmation,
} from '@/features/wardrobe/presentation/wardrobe-confirmation';
import { useMessages } from '@/localization/use-messages';
import { borderWidths, radii, spacing, typography } from '@/theme/theme';
import { useKuyaraTheme } from '@/theme/theme-context';

type WardrobeItemFormScreenProps = Readonly<{
  mode: 'create' | 'edit';
  item?: WardrobeItem;
  /** Filters the type picker's catalogue; `null` until the profile resolves one. */
  clothingPreference?: ClothingPreference | null;
  /**
   * Where a new item lands: the Closet list's own segment, so a piece added from Wanted
   * is filed as wanted. An existing item's stored state always wins over it.
   */
  defaultEntryState?: WardrobeEntryState;
  /** The Closet category a new item was added from; the type picker opens on it (O9). */
  defaultCategory?: StructuralCategory;
  /** A phrase the add arrived with (Siri, ADR 0042); applied once as if submitted. */
  initialPhrase?: string;
  /** Which arrival `initialPhrase` is; a new number is a new arrival of the same words. */
  initialPhraseArrival?: number;
  isBusy: boolean;
  confirmation?: WardrobeConfirmation;
  photoPreviewUri?: string | null;
  onDirtyChange: (isDirty: boolean) => void;
  /** The toolbar's Cancel; the route's exit guard confirms a dirty form. */
  onCancel?: () => void;
  onSelectPhoto?: (source: WardrobePhotoSource) => Promise<StagedWardrobePhoto | null>;
  onDiscardStagedPhoto?: (photo: StagedWardrobePhoto) => Promise<void>;
  onCreate: (
    input: NonNullable<ReturnType<typeof mapWardrobeCreateValues>>,
    photoChange?: WardrobePhotoChange,
  ) => Promise<void>;
  onUpdate?: (
    input: NonNullable<ReturnType<typeof mapWardrobeUpdateValues>>,
    photoChange?: WardrobePhotoChange,
  ) => Promise<void>;
  onDelete?: () => Promise<void>;
}>;

// A heading with its Required or Optional tag on the trailing edge. The tag is words, so
// the invalid state is ink, glyph and text together (Law 4).
function SectionHeading({
  heading,
  invalid = false,
  tag,
  testID,
  variant = 'title',
}: Readonly<{
  heading: string;
  tag?: string;
  invalid?: boolean;
  testID?: string;
  variant?: 'title' | 'bodyStrong';
}>) {
  const { controlScale } = useTextScaling();
  const theme = useKuyaraTheme();
  return (
    <View style={styles.heading}>
      <AppText accessibilityRole="header" style={styles.headingText} variant={variant}>
        {heading}
      </AppText>
      {tag ? (
        <View style={styles.tag} testID={testID}>
          {invalid ? <Icon color={theme.colors.dangerInk} name="error" size={16 * controlScale} /> : null}
          <AppText colorRole={invalid ? 'dangerInk' : 'textSecondary'} variant="label">
            {tag}
          </AppText>
        </View>
      ) : null}
    </View>
  );
}

function ErrorLine({ message, testID }: Readonly<{ message: string; testID: string }>) {
  const theme = useKuyaraTheme();
  useErrorAnnouncement(message);
  return (
    <View style={styles.statusRow}>
      <Icon color={theme.colors.dangerInk} name="error" size={20} />
      <AppText
        accessibilityLiveRegion="assertive"
        accessibilityRole="alert"
        colorRole="dangerInk"
        style={styles.statusCopy}
        testID={testID}>
        {message}
      </AppText>
    </View>
  );
}

// The camera could not open, or a phrase filled nothing. Neither is a failure of the form, so
// the line is secondary ink with an info glyph and words (Law 4), never the danger treatment.
// VoiceOver ignores the live region, so the notice is spoken as well, the way an error line is.
function Notice({ message, testID }: Readonly<{ message: string; testID: string }>) {
  const theme = useKuyaraTheme();
  useErrorAnnouncement(message);
  return (
    <View style={styles.statusRow}>
      <Icon color={theme.colors.iconSecondary} name="infoOutline" size={20} />
      <AppText
        accessibilityLiveRegion="polite"
        colorRole="textSecondary"
        style={styles.statusCopy}
        testID={testID}>
        {message}
      </AppText>
    </View>
  );
}

// The handlers a caller may leave out. They live at module level because React Compiler
// cannot reorder an arrow function written as a parameter default and skips the whole screen.
const doNothing = () => undefined;
const discardNothing = async () => undefined;
const photoSelectionUnavailable = async (): Promise<StagedWardrobePhoto | null> => {
  throw new Error('Photo selection is unavailable.');
};

export function WardrobeItemFormScreen({
  clothingPreference = null,
  confirmation = showWardrobeConfirmation,
  defaultCategory,
  defaultEntryState = 'owned',
  initialPhrase,
  initialPhraseArrival = 0,
  isBusy,
  item,
  mode,
  onCancel = doNothing,
  onCreate,
  onDelete,
  onDiscardStagedPhoto = discardNothing,
  onDirtyChange,
  onSelectPhoto = photoSelectionUnavailable,
  onUpdate,
  photoPreviewUri = null,
}: WardrobeItemFormScreenProps) {
  const messages = useMessages();
  const copy = messages.wardrobe;
  const theme = useKuyaraTheme();
  const scrollRef = useAnimatedRef<Animated.ScrollView>();
  const typeSectionY = useRef(0);
  const initialValues = useMemo(() => createWardrobeFormValues(item), [item]);
  const initialEntryState = item?.entryState ?? defaultEntryState;
  const [values, setValues] = useState(initialValues);
  const [entryState, setEntryState] = useState<WardrobeEntryState>(
    initialEntryState,
  );
  // An existing item whose type was never set or no longer resolves opens invalid, so the
  // hint is visible on arrival instead of waiting for a rejected Save.
  const [validationError, setValidationError] = useState(
    mode === 'edit' && validateWardrobeForm(initialValues) !== null,
  );
  const [saveError, setSaveError] = useState(false);
  const [deleteError, setDeleteError] = useState(false);
  const [isSaving, setIsSaving] = useState(false);
  const [isDeleting, setIsDeleting] = useState(false);
  const [processingSource, setProcessingSource] = useState<WardrobePhotoSource | null>(null);
  // `failed` is the photo pipeline's error; `denied` and `unavailable` are the camera's.
  const [photoProblem, setPhotoProblem] = useState<WardrobePhotoProblem | null>(null);
  // Where the staged photo came from, so a camera photo is replaced by the camera again.
  const [photoSource, setPhotoSource] = useState<WardrobePhotoSource>('library');
  const { photoChange, previewUri: resolvedPreviewUri, changePhoto: stagePhotoChange, commitPhoto } =
    useStagedWardrobePhoto(onDiscardStagedPhoto, photoPreviewUri);
  const [unreadablePhotoUri, setUnreadablePhotoUri] = useState<string | null>(null);
  // ADR 0042: the phrase lives only in this state; it is never sent, logged or stored.
  const [phrase, setPhrase] = useState(initialPhrase ?? '');
  // A later arrival that reaches the open form replaces the phrase in the field.
  const arrivalKey = `${initialPhraseArrival}:${initialPhrase ?? ''}`;
  const [shownArrival, setShownArrival] = useState(arrivalKey);
  if (arrivalKey !== shownArrival) {
    setShownArrival(arrivalKey);
    if (initialPhrase) setPhrase(initialPhrase);
  }
  // Why the phrase filled nothing, with the types to choose from when it named several.
  const [phraseProblem, setPhraseProblem] =
    useState<Extract<WardrobePhraseFill, { kind: 'not-understood' }> | null>(null);
  // A manual pick can supersede the phrase while the keyboard is still open.
  const settledPhraseRef = useRef<string | null>(null);
  const keepManualPick = () => {
    settledPhraseRef.current = phrase;
    setPhraseProblem(null);
  };
  // A filled phrase remounts the type picker, so it shows the chosen row like a tile pick.
  const [typePickerKey, setTypePickerKey] = useState(0);
  // A phrase choice chip vanishes once pressed, so the collapsed type row takes VoiceOver's
  // focus; a typed phrase leaves it in the field.
  const [typeRowFocus, setTypeRowFocus] = useState(false);
  // O10: a new piece starts on its type's most natural colour until the user picks one.
  const colorChosenRef = useRef(mode === 'edit');
  const operationRef = useRef<Promise<void> | null>(null);
  const mountedRef = useRef(true);
  const isProcessingPhoto = processingSource !== null;
  const busy = isBusy || isSaving || isDeleting || isProcessingPhoto;
  // The type grid is open: on a new piece until a type is picked, and again after "Change".
  const [browsingTypes, setBrowsingTypes] = useState(values.garmentTypeId === null);
  const selectedType = values.garmentTypeId
    ? getGarmentType(values.garmentTypeId)
    : null;
  const selectedTypeLabel = selectedType
    ? messages.catalog[selectedType.nameKey]
    : null;
  const hasPhoto =
    resolvedPreviewUri !== null ||
    (photoChange.kind === 'unchanged' && Boolean(item?.photoRelativePath));
  const visiblePreviewUri =
    resolvedPreviewUri === unreadablePhotoUri ? null : resolvedPreviewUri;
  const saveLabel =
    mode === 'edit'
      ? copy.saveAction
      : entryState === 'wanted'
        ? copy.saveWantedAction
        : copy.saveOwnedAction;

  useEffect(() => {
    mountedRef.current = true;
    return () => {
      mountedRef.current = false;
    };
  }, []);

  const changePhoto = (next: WardrobePhotoChange) => {
    if (!stagePhotoChange(next)) return false;
    setSaveError(false);
    return true;
  };

  const updateValues = useCallback((
    updater: (current: WardrobeFormValues) => WardrobeFormValues,
  ) => {
    setValues(updater);
    setSaveError(false);
  }, []);

  const updateEntryState = (next: WardrobeEntryState) => {
    if (entryState !== next) haptics.selection();
    setEntryState(next);
    setSaveError(false);
  };

  // O8: one palette choice sets the family it belongs to, as the repository derives it.
  const chooseColor = (colorChoice: ClosetColorChoice) => {
    keepManualPick();
    colorChosenRef.current = true;
    updateValues((current) => ({ ...current, colorChoice, colorFamily: colorChoiceFamily(colorChoice) }));
  };

  // The exit guard reads one derived fact. It is reported from an effect, never from
  // inside a state updater, because React runs updaters during render and a parent
  // setState from there is the "cannot update a component while rendering" error.
  const isDirty =
    !wardrobeFormValuesEqual(values, initialValues) ||
    entryState !== initialEntryState ||
    photoChange.kind !== 'unchanged';
  useEffect(() => {
    onDirtyChange(isDirty);
  }, [isDirty, onDirtyChange]);

  const selectPhoto = (source: WardrobePhotoSource) => {
    if (operationRef.current || busy) {
      return;
    }

    setPhotoProblem(null);
    setProcessingSource(source);
    void onSelectPhoto(source)
      .then((stagedPhoto) => {
        if (!stagedPhoto || !changePhoto({ kind: 'replace', stagedPhoto })) {
          return;
        }
        setUnreadablePhotoUri(null);
        setPhotoSource(source);
      })
      .catch((error: unknown) => {
        if (mountedRef.current) {
          setPhotoProblem(classifyWardrobePhotoProblem(error));
        }
      })
      .finally(() => {
        if (mountedRef.current) {
          setProcessingSource(null);
        }
      });
  };

  const removePhoto = () => {
    if (operationRef.current || busy || !hasPhoto) {
      return;
    }

    setUnreadablePhotoUri(null);
    setPhotoProblem(null);
    changePhoto(item?.photoRelativePath ? { kind: 'remove' } : unchangedWardrobePhoto);
  };

  const selectType = (typeId: GarmentTypeId) => {
    if (busy) return;
    if (typeId === values.garmentTypeId) {
      keepManualPick();
      return;
    }

    const applySelection = () => {
      keepManualPick();
      updateValues((current) => {
        const next = selectWardrobeGarmentType(current, typeId);
        return colorChosenRef.current
          ? next
          : { ...next, colorFamily: startingColorFamily(garmentUsualColorFamilies(typeId)) };
      });
      setValidationError(false);
    };

    if (values.garmentTypeId && hasWardrobeOverrides(values)) {
      confirmation(
        {
          title: copy.typeChangeTitle,
          message: copy.typeChangeBody,
          cancelLabel: copy.keepTypeAction,
          confirmLabel: copy.changeTypeAction,
          colorScheme: theme.colorScheme,
        },
        applySelection,
      );
      return;
    }

    applySelection();
  };

  // `chosenTypeId` is a type the phrase offered and the person chose; it fills like a match.
  // Gives the values the phrase filled, or null when it filled nothing.
  const applyPhrase = (chosenTypeId: GarmentTypeId | null, typed = phrase): WardrobeFormValues | null => {
    if (busy) return null;
    const fill = fillWardrobeFormFromPhrase(values, typed, clothingPreference, chosenTypeId);
    settledPhraseRef.current = fill?.kind === 'filled' ? typed : null;
    setPhraseProblem(fill?.kind === 'not-understood' ? fill : null);
    if (fill?.kind !== 'filled') return null;
    // A phrase's colour is the person's choice; without one the piece keeps a picked colour
    // or starts on its type's natural one, as a tile pick does (O10).
    if (fill.colorFilled) colorChosenRef.current = true;
    const next = colorChosenRef.current
      ? fill.values
      : { ...fill.values, colorFamily: startingColorFamily(garmentUsualColorFamilies(fill.garmentType.typeId)) };
    updateValues(() => next);
    setValidationError(false);
    setBrowsingTypes(false);
    setTypeRowFocus(chosenTypeId !== null);
    setTypePickerKey((key) => key + 1);
    // The pickers change out of VoiceOver's focus, so the result is said in words. No haptic.
    AccessibilityInfo.announceForAccessibility(copy.phraseFilled({
      type: messages.catalog[fill.garmentType.nameKey],
      color: fill.colorFilled ? closetColorName(messages, next.colorChoice, next.colorFamily) : null,
    }));
    return next;
  };
  const applyPendingPhrase = () =>
    mode === 'create' && phrase.trim() !== '' && phrase !== settledPhraseRef.current ? applyPhrase(null) : values;

  // Each arrival fills the form once, as a submitted field does; while the form is busy only the
  // latest one waits, and it fills the form once the form is free.
  const filledArrivalRef = useRef<string | null>(null);
  const applyInitialPhrase = useEffectEvent((arrived: string) => applyPhrase(null, arrived));
  useEffect(() => {
    if (!initialPhrase || busy || filledArrivalRef.current === arrivalKey) return;
    filledArrivalRef.current = arrivalKey;
    applyInitialPhrase(initialPhrase);
  }, [arrivalKey, busy, initialPhrase]);

  const textInputStyle = [
    styles.textInput,
    {
      backgroundColor: theme.colors.surface,
      borderColor: theme.colors.borderDefined,
      color: theme.colors.textPrimary,
    },
  ];

  const save = () => {
    if (operationRef.current || busy) {
      return;
    }

    // An unresolved phrase has its own notice. Never fall back to the previous piece.
    const current = applyPendingPhrase();
    if (!current || validateWardrobeForm(current)) {
      setValidationError(current !== null);
      // Save sits in the toolbar, so the question it is waiting on is brought into view.
      scrollRef.current?.scrollTo({ animated: true, y: Math.max(typeSectionY.current - spacing.md, 0) });
      return;
    }

    setSaveError(false);
    setIsSaving(true);
    const operation = (mode === 'create'
      ? (() => {
          const payload = mapWardrobeCreateValues(current);
          return payload
            ? photoChange.kind === 'unchanged'
              ? onCreate({ ...payload, entryState })
              : onCreate({ ...payload, entryState }, photoChange)
            : Promise.reject(new Error('The form is invalid.'));
        })()
      : (() => {
          const fields = mapWardrobeUpdateValues(current, initialValues);
          // An untouched state is left out too, so the stored one stays.
          const payload = fields && (entryState === initialEntryState ? fields : { ...fields, entryState });
          return payload && onUpdate
            ? photoChange.kind === 'unchanged'
              ? onUpdate(payload)
              : onUpdate(payload, photoChange)
            : Promise.reject(new Error('Update is unavailable.'));
        })())
      // The record now owns the committed photo, so leaving must not discard it.
      .then(commitPhoto)
      .catch(() => {
        setSaveError(true);
        // The failure line sits at the top, above the stage, where the toolbar's Save is.
        scrollRef.current?.scrollTo({ animated: true, y: 0 });
      })
      .finally(() => {
        setIsSaving(false);
        operationRef.current = null;
      });
    operationRef.current = operation;
  };

  const requestDelete = () => {
    if (!onDelete || operationRef.current || busy) {
      return;
    }

    confirmation(
      {
        title: copy.deleteConfirmTitle,
        message: copy.deleteConfirmBody,
        cancelLabel: copy.cancelDeleteAction,
        confirmLabel: copy.confirmDeleteAction,
        destructive: true,
        colorScheme: theme.colorScheme,
      },
      () => {
        setDeleteError(false);
        setIsDeleting(true);
        const operation = onDelete()
          .catch(() => {
            setDeleteError(true);
          })
          .finally(() => {
            setIsDeleting(false);
            operationRef.current = null;
          });
        operationRef.current = operation;
      },
    );
  };

  const piece = {
    category: selectedType?.structuralCategory ?? item?.category ?? defaultCategory ?? 'top',
    colorFamily: values.colorFamily,
    garmentTypeId: selectedType?.typeId ?? null,
  } as const;
  const colorName = closetColorName(messages, values.colorChoice, values.colorFamily);

  // Law 7: the colour section opens in place once a type is chosen, and closes while the
  // type grid is open again, so the content under it glides instead of jumping. A section
  // already there when the form opens is drawn at rest.
  const colorSection = (
    <View style={styles.section} testID="wardrobe-color-section">
      <View style={styles.heading}>
        <AppText accessibilityRole="header" style={styles.headingText} variant="title">
          {copy.colorTitle}
        </AppText>
        {/* The swatches carry their names for assistive technology, so this is the
            sighted reader's confirmation: colour is never the only signal. */}
        <AppText
          accessibilityElementsHidden
          colorRole="textSecondary"
          importantForAccessibility="no-hide-descendants"
          testID="wardrobe-color-selected"
          variant="label">
          {colorName}
        </AppText>
      </View>
      <ClosetColorPalette choice={values.colorChoice} disabled={busy} onChange={chooseColor} />
    </View>
  );

  return (
    <>
      <FormToolbar
        cancelDisabled={isSaving || isDeleting}
        cancelLabel={copy.cancelAction}
        onCancel={onCancel}
        onSave={save}
        saveDisabled={busy}
        saveLabel={saveLabel}
      />
      {/* Name is the form's last field: the keyboard's height becomes the scroll inset and
          the focused field is scrolled above it. */}
      <Screen
        automaticallyAdjustKeyboardInsets
        contentContainerStyle={styles.content}
        keyboardShouldPersistTaps="handled"
        ref={scrollRef}
        testID={mode === 'create' ? 'wardrobe-create-form' : 'wardrobe-edit-form'}>
        {/* The title and Cancel/Save are the route's native header; `Screen`'s automatic
            content inset clears it. */}
        {saveError ? (
          <ErrorLine
            message={mode === 'create' ? copy.createError : copy.updateError}
            testID="wardrobe-save-error"
          />
        ) : null}

        <View style={styles.section}>
          <PiecePreviewStage
            category={piece.category}
            colorChoice={values.colorChoice}
            colorFamily={piece.colorFamily}
            disabled={isSaving || isDeleting || isBusy}
            garmentTypeId={piece.garmentTypeId}
            hasPhoto={hasPhoto}
            onPhotoError={() => setUnreadablePhotoUri(visiblePreviewUri)}
            onRemovePhoto={removePhoto}
            onSelectPhoto={selectPhoto}
            // A camera photo offers Retake, unless the camera just could not open: then the
            // library's Change is what the note's "choose a photo instead" points to.
            photoSource={photoChange.kind === 'replace' && photoProblem === null ? photoSource : 'library'}
            photoUri={visiblePreviewUri}
            processingSource={processingSource}
            removeDisabled={busy}
            typeLabel={selectedTypeLabel}
          />
          {hasPhoto ? null : (
            <AppText colorRole="textSecondary" variant="caption">
              {copy.photoHint}
            </AppText>
          )}
          {photoProblem === 'failed' ? (
            <ErrorLine message={copy.photoError} testID="wardrobe-photo-error" />
          ) : null}
          {photoProblem === 'unavailable' ? (
            <Notice
              message={copy.cameraUnavailableMessage}
              testID="wardrobe-camera-unavailable"
            />
          ) : null}
          {photoProblem === 'denied' ? (
            <>
              <Notice message={copy.cameraDeniedMessage} testID="wardrobe-camera-denied" />
              {/* The platform's own link to kuyara's page in the system settings. */}
              <Button
                label={copy.openSettingsAction}
                onPress={() => void Linking.openSettings().catch(() => undefined)}
                size="small"
                style={styles.settingsLink}
                testID="wardrobe-camera-settings-button"
                variant="tonal"
              />
            </>
          ) : null}
        </View>

        <OwnershipChoice
          disabled={busy}
          entryState={entryState}
          onChange={updateEntryState}
          piece={piece}
        />

        <View
          onLayout={(event: LayoutChangeEvent) => {
            typeSectionY.current = event.nativeEvent.layout.y;
          }}
          style={styles.section}
          testID="wardrobe-type-section">
          <SectionHeading
            heading={copy.typeTitle}
            invalid={validationError}
            tag={copy.requiredTag}
            testID="wardrobe-type-required"
          />
          {validationError ? (
            <ErrorLine message={copy.typeRequiredError} testID="wardrobe-type-error" />
          ) : null}
          {mode === 'create' ? (
            <>
              {/* The keyboard's own dictation is the voice input; kuyara records no audio. */}
              <TextInput
                accessibilityHint={copy.phraseHint}
                accessibilityLabel={copy.phraseLabel}
                editable={!busy}
                maxLength={WARDROBE_NAME_MAX_LENGTH}
                onChangeText={(text) => {
                  if (text !== phrase) settledPhraseRef.current = null;
                  setPhrase(text);
                  setPhraseProblem(null);
                }}
                onBlur={applyPendingPhrase}
                onSubmitEditing={applyPendingPhrase}
                placeholder={copy.phrasePlaceholder}
                placeholderTextColor={theme.colors.textSecondary}
                returnKeyType="done"
                style={textInputStyle}
                testID="wardrobe-phrase-input"
                value={phrase}
              />
              {phraseProblem ? (
                <Notice message={copy.phraseNotUnderstood[phraseProblem.reason]} testID="wardrobe-phrase-notice" />
              ) : null}
              {phraseProblem && phraseProblem.choices.length > 0 ? (
                <View style={styles.phraseChoices} testID="wardrobe-phrase-choices">
                  {phraseProblem.choices.map((garmentType) => (
                    <WardrobeCategoryChip
                      key={garmentType.typeId}
                      label={messages.catalog[garmentType.nameKey]}
                      onPress={() => applyPhrase(garmentType.typeId)}
                      role="button"
                      selected={false}
                      testID={`wardrobe-phrase-choice-${garmentType.typeId}`}
                    />
                  ))}
                </View>
              ) : null}
            </>
          ) : null}
          <GarmentTypePicker
            key={typePickerKey}
            clothingPreference={clothingPreference}
            colorFamily={values.colorFamily}
            disabled={busy}
            focusesRowOnMount={typeRowFocus}
            initialCategory={item?.category ?? defaultCategory}
            onExpandedChange={setBrowsingTypes}
            onSelect={selectType}
            selectedTypeId={values.garmentTypeId}
          />
        </View>

        {/* A closed block still takes a slot in the form's gap, so the block carries that gap
            itself and the slot gives it back. */}
        <View style={styles.closingSection}>
          <Presence visible={selectedType !== null && !browsingTypes}>
            {selectedType ? <View style={styles.closingSectionBody}>{colorSection}</View> : null}
          </Presence>
        </View>

        <View style={styles.section}>
          <SectionHeading heading={copy.nameLabel} tag={copy.optionalTag} variant="bodyStrong" />
          <TextInput
            accessibilityLabel={copy.nameLabel}
            editable={!busy}
            maxLength={WARDROBE_NAME_MAX_LENGTH}
            onChangeText={(name) => updateValues((current) => ({ ...current, name }))}
            placeholder={copy.namePlaceholder}
            placeholderTextColor={theme.colors.textSecondary}
            style={textInputStyle}
            testID="wardrobe-name-input"
            value={values.name}
          />
        </View>

        {mode === 'edit' && onDelete ? (
          <Surface style={styles.deleteSection} variant="muted">
            <View style={styles.sectionLabel}>
              <AppText colorRole="textPrimary" variant="bodyStrong">
                {copy.deleteSectionTitle}
              </AppText>
              <AppText colorRole="textSecondary">{copy.deleteSectionBody}</AppText>
            </View>
            {deleteError ? (
              <ErrorLine message={copy.deleteError} testID="wardrobe-delete-error" />
            ) : null}
            <Button
              accessibilityHint={copy.deleteSectionBody}
              disabled={isSaving || isBusy || isProcessingPhoto}
              icon="trash"
              label={isDeleting ? copy.deletingLabel : copy.deleteAction}
              loading={isDeleting}
              onPress={requestDelete}
              testID="wardrobe-delete-button"
              variant="destructive"
            />
          </Surface>
        ) : null}
      </Screen>
    </>
  );
}

const styles = StyleSheet.create({
  content: {
    gap: spacing.md,
  },
  section: {
    gap: spacing.sm,
  },
  closingSection: {
    marginTop: -spacing.md,
  },
  closingSectionBody: {
    paddingTop: spacing.md,
  },
  sectionLabel: {
    gap: spacing.xs,
  },
  heading: {
    alignItems: 'baseline',
    flexDirection: 'row',
    gap: spacing.sm,
  },
  headingText: {
    flex: 1,
  },
  tag: {
    alignItems: 'center',
    flexDirection: 'row',
    gap: spacing.xs,
  },
  // The glyph sits with the first line of a wrapped notice or error, as every glyph-and-words
  // row does.
  statusRow: {
    alignItems: 'flex-start',
    flexDirection: 'row',
    gap: spacing.sm,
  },
  statusCopy: {
    flex: 1,
  },
  phraseChoices: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    gap: spacing.sm,
  },
  settingsLink: {
    alignSelf: 'flex-start',
  },
  textInput: {
    borderRadius: radii.control,
    borderWidth: borderWidths.subtle,
    fontSize: typography.body.fontSize,
    minHeight: 52,
    paddingHorizontal: spacing.lg,
    paddingVertical: spacing.md,
  },
  deleteSection: {
    gap: spacing.md,
    padding: spacing.lg,
  },
});
