import type { ZodType } from 'zod';

import { getGarmentType } from '@/features/catalog/domain/garment-catalog';
import {
  breathabilitySchema,
  colorFamilySchema,
  coverageSchema,
  garmentTypeIdSchema,
  thermalLevelSchema,
  tractionSuitabilitySchema,
  waterProtectionSchema,
  windProtectionSchema,
  type Breathability,
  type ColorFamily,
  type Coverage,
  type GarmentTypeId,
  type ThermalLevel,
  type TractionSuitability,
  type WaterProtection,
  type WindProtection,
} from '@/features/catalog/domain/garment-taxonomy';
import {
  mapWardrobeCategoryToRecord,
  mapWardrobeItemRecord,
  WardrobeItemMappingError,
} from '@/features/wardrobe/data/wardrobe-item-mapper';
import type { WardrobeItemRecord } from '@/features/wardrobe/data/wardrobe-item-record';
import type {
  CreateWardrobeItemRecord,
  UpdateWardrobeItemRecord,
  WardrobeLocalDataSource,
} from '@/features/wardrobe/data/wardrobe-local-data-source';
import {
  colorChoiceFamily,
  normalizeClosetColorChoice,
  type ClosetColorChoice,
} from '@/features/wardrobe/domain/closet-color-options';
import {
  isWardrobeItemCategory,
  normalizeOptionalWardrobeText,
  normalizeWardrobePhotoRelativePath,
  wardrobeEntryStateSchema,
  WardrobeItemValidationError,
  type CreateWardrobeItemInput,
  type UpdateWardrobeItemInput,
  type WardrobeItem,
  type WardrobeItemCategory,
  type WardrobeEntryState,
} from '@/features/wardrobe/domain/wardrobe-item';
import {
  supportedWardrobeOverrides,
  wardrobeOverrideDefinitions,
} from '@/features/wardrobe/domain/wardrobe-override';
import { WardrobeRepositoryError } from '@/features/wardrobe/domain/wardrobe-repository-error';
import { isUtcIsoTimestamp, isUuidV4 } from '@/domain/record-identity';

type WardrobeRepositoryDependencies = Readonly<{
  createId: () => string;
  now: () => string;
}>;

type WardrobePhotoCleanupDataSource = WardrobeLocalDataSource &
  Readonly<{
    listPendingPhotoCleanup(localProfileId: string): Promise<WardrobeItemRecord[]>;
    listPhotoPathsInUse(): Promise<string[]>;
    clearPendingPhotoCleanup(
      localProfileId: string,
      id: string,
      photoRelativePath: string,
    ): Promise<boolean>;
  }>;

export type PendingWardrobePhotoCleanup = Readonly<{
  id: string;
  photoRelativePath: string;
}>;

type MutableWardrobeFields = Readonly<{
  name: string | null;
  category: WardrobeItemCategory;
  entryState: WardrobeEntryState;
  garmentTypeId: GarmentTypeId | null;
  color: string | null;
  colorFamily: ColorFamily | null;
  colorChoice: ClosetColorChoice | null;
  thermalLevelOverride: ThermalLevel | null;
  waterProtectionOverride: WaterProtection | null;
  windProtectionOverride: WindProtection | null;
  breathabilityOverride: Breathability | null;
  armCoverageOverride: Coverage | null;
  legCoverageOverride: Coverage | null;
  tractionSuitabilityOverride: TractionSuitability | null;
  photoRelativePath: string | null;
}>;

export interface WardrobeRepository {
  createItem(input: CreateWardrobeItemInput): Promise<WardrobeItem>;
  /**
   * Creates every input in one transaction, but only while the profile has no active item,
   * read inside that transaction. Resolves with the created items, or none when the Closet
   * was not empty. Any failure leaves nothing behind.
   */
  createItemsIfEmpty(
    localProfileId: string,
    inputs: readonly Omit<CreateWardrobeItemInput, 'localProfileId'>[],
  ): Promise<WardrobeItem[]>;
  getActiveItem(localProfileId: string, id: string): Promise<WardrobeItem | null>;
  getItemIncludingDeleted(localProfileId: string, id: string): Promise<WardrobeItem | null>;
  listActiveItems(localProfileId: string): Promise<WardrobeItem[]>;
  listPendingPhotoCleanup(
    localProfileId: string,
  ): Promise<PendingWardrobePhotoCleanup[]>;
  /**
   * Every photo path any row names, as stored: deleted rows, other profiles' rows and rows
   * this build cannot read included. Only the file sweep reads it, to know what to keep.
   */
  listPhotoPathsInUse(): Promise<string[]>;
  clearPendingPhotoCleanup(
    localProfileId: string,
    id: string,
    photoRelativePath: string,
  ): Promise<boolean>;
  updateItem(input: UpdateWardrobeItemInput): Promise<WardrobeItem>;
  softDeleteItem(localProfileId: string, id: string): Promise<WardrobeItem>;
}

function requireIdentifier(value: string): string {
  if (
    typeof value !== 'string' ||
    value.trim().length === 0 ||
    value !== value.trim()
  ) {
    throw new WardrobeItemValidationError();
  }

  return value;
}

function requireTimestamp(value: string): string {
  if (!isUtcIsoTimestamp(value)) {
    throw new WardrobeItemValidationError();
  }

  return value;
}

function requireCategory(value: unknown): WardrobeItemCategory {
  if (typeof value !== 'string' || !isWardrobeItemCategory(value)) {
    throw new WardrobeItemValidationError();
  }

  return value;
}

function requireEnum<Value>(value: unknown, schema: ZodType<Value>): Value {
  const result = schema.safeParse(value);
  if (!result.success) {
    throw new WardrobeItemValidationError();
  }

  return result.data;
}

function optionalEnum<Value>(
  value: unknown,
  schema: ZodType<Value>,
): Value | null {
  if (value === null || value === undefined) {
    return null;
  }

  return requireEnum(value, schema);
}

function optionalColorChoice(value: unknown): ClosetColorChoice | null {
  if (value === null || value === undefined) return null;
  try {
    return normalizeClosetColorChoice(value);
  } catch {
    throw new WardrobeItemValidationError();
  }
}

function resolveColorFields(
  choice: ClosetColorChoice | null,
  family: ColorFamily | null,
  familyWasExplicit: boolean,
): Pick<MutableWardrobeFields, 'colorChoice' | 'colorFamily'> {
  if (choice === null) return { colorChoice: null, colorFamily: family };
  const derived = colorChoiceFamily(choice);
  if (familyWasExplicit && family !== derived) throw new WardrobeItemValidationError();
  return { colorChoice: choice, colorFamily: derived };
}

function taxonomyFieldsAreConsistent(fields: MutableWardrobeFields): boolean {
  if (fields.garmentTypeId === null) {
    return fields.colorFamily === null &&
      wardrobeOverrideDefinitions.every(({ field }) => fields[field] === null);
  }

  const type = getGarmentType(fields.garmentTypeId);
  if (!type || type.structuralCategory !== fields.category) return false;
  const supported = supportedWardrobeOverrides(type);
  return wardrobeOverrideDefinitions.every(
    (definition) => fields[definition.field] === null || supported.includes(definition),
  );
}

function requireConsistentTaxonomyFields(
  fields: MutableWardrobeFields,
): MutableWardrobeFields {
  if (!taxonomyFieldsAreConsistent(fields)) {
    throw new WardrobeItemValidationError();
  }

  return fields;
}

function mutableFieldsFromCreate(input: CreateWardrobeItemInput): MutableWardrobeFields {
  const garmentTypeId = requireEnum(input.garmentTypeId, garmentTypeIdSchema);
  const type = getGarmentType(garmentTypeId);
  if (!type) {
    throw new WardrobeItemValidationError();
  }

  const colorFields = resolveColorFields(
    optionalColorChoice(input.colorChoice),
    optionalEnum(input.colorFamily, colorFamilySchema),
    Object.prototype.hasOwnProperty.call(input, 'colorFamily'),
  );

  return requireConsistentTaxonomyFields({
    name: normalizeOptionalWardrobeText(input.name),
    category: Object.prototype.hasOwnProperty.call(input, 'category')
      ? requireCategory(input.category)
      : type.structuralCategory,
    entryState: Object.prototype.hasOwnProperty.call(input, 'entryState')
      ? requireEnum(input.entryState, wardrobeEntryStateSchema)
      : 'owned',
    garmentTypeId,
    color: normalizeOptionalWardrobeText(input.color),
    ...colorFields,
    thermalLevelOverride: optionalEnum(
      input.thermalLevelOverride,
      thermalLevelSchema,
    ),
    waterProtectionOverride: optionalEnum(
      input.waterProtectionOverride,
      waterProtectionSchema,
    ),
    windProtectionOverride: optionalEnum(
      input.windProtectionOverride,
      windProtectionSchema,
    ),
    breathabilityOverride: optionalEnum(
      input.breathabilityOverride,
      breathabilitySchema,
    ),
    armCoverageOverride: optionalEnum(input.armCoverageOverride, coverageSchema),
    legCoverageOverride: optionalEnum(input.legCoverageOverride, coverageSchema),
    tractionSuitabilityOverride: optionalEnum(
      input.tractionSuitabilityOverride,
      tractionSuitabilitySchema,
    ),
    photoRelativePath: normalizeWardrobePhotoRelativePath(input.photoRelativePath),
  });
}

function isUnchangedByUpdate(
  stored: WardrobeItemRecord,
  changes: Omit<UpdateWardrobeItemRecord, 'updatedAt'>,
): boolean {
  return (Object.keys(changes) as (keyof typeof changes)[]).every(
    (key) => stored[key] === changes[key],
  );
}

function hasMutableUpdate(input: UpdateWardrobeItemInput): boolean {
  return [
    'name',
    'category',
    'entryState',
    'garmentTypeId',
    'color',
    'colorFamily',
    'colorChoice',
    'thermalLevelOverride',
    'waterProtectionOverride',
    'windProtectionOverride',
    'breathabilityOverride',
    'armCoverageOverride',
    'legCoverageOverride',
    'tractionSuitabilityOverride',
    'photoRelativePath',
  ].some((key) => Object.prototype.hasOwnProperty.call(input, key));
}

function mutableFieldsFromUpdate(
  current: WardrobeItem,
  input: UpdateWardrobeItemInput,
): MutableWardrobeFields {
  const hasGarmentTypeUpdate = Object.prototype.hasOwnProperty.call(
    input,
    'garmentTypeId',
  );
  const garmentTypeId = hasGarmentTypeUpdate
    ? requireEnum(input.garmentTypeId, garmentTypeIdSchema)
    : current.garmentTypeId;
  const selectedType = garmentTypeId ? getGarmentType(garmentTypeId) : null;

  const hasChoiceUpdate = Object.prototype.hasOwnProperty.call(input, 'colorChoice');
  const hasFamilyUpdate = Object.prototype.hasOwnProperty.call(input, 'colorFamily');
  const requestedFamily = hasFamilyUpdate
    ? optionalEnum(input.colorFamily, colorFamilySchema)
    : current.colorFamily;
  const requestedChoice = hasChoiceUpdate
    ? optionalColorChoice(input.colorChoice)
    : current.colorChoice ?? null;
  const colorFields = hasChoiceUpdate
    ? resolveColorFields(requestedChoice, requestedFamily, hasFamilyUpdate)
    : hasFamilyUpdate && requestedChoice !== null &&
        requestedFamily !== colorChoiceFamily(requestedChoice)
      ? { colorChoice: null, colorFamily: requestedFamily }
      : resolveColorFields(requestedChoice, requestedFamily, false);

  return requireConsistentTaxonomyFields({
    name: Object.prototype.hasOwnProperty.call(input, 'name')
      ? normalizeOptionalWardrobeText(input.name)
      : current.name,
    category: Object.prototype.hasOwnProperty.call(input, 'category')
      ? requireCategory(input.category)
      : hasGarmentTypeUpdate && selectedType
        ? selectedType.structuralCategory
        : current.category,
    entryState: Object.prototype.hasOwnProperty.call(input, 'entryState')
      ? requireEnum(input.entryState, wardrobeEntryStateSchema)
      : current.entryState,
    garmentTypeId,
    color: Object.prototype.hasOwnProperty.call(input, 'color')
      ? normalizeOptionalWardrobeText(input.color)
      : current.color,
    ...colorFields,
    thermalLevelOverride: Object.prototype.hasOwnProperty.call(
      input,
      'thermalLevelOverride',
    )
      ? optionalEnum(input.thermalLevelOverride, thermalLevelSchema)
      : current.thermalLevelOverride,
    waterProtectionOverride: Object.prototype.hasOwnProperty.call(
      input,
      'waterProtectionOverride',
    )
      ? optionalEnum(input.waterProtectionOverride, waterProtectionSchema)
      : current.waterProtectionOverride,
    windProtectionOverride: Object.prototype.hasOwnProperty.call(
      input,
      'windProtectionOverride',
    )
      ? optionalEnum(input.windProtectionOverride, windProtectionSchema)
      : current.windProtectionOverride,
    breathabilityOverride: Object.prototype.hasOwnProperty.call(
      input,
      'breathabilityOverride',
    )
      ? optionalEnum(input.breathabilityOverride, breathabilitySchema)
      : current.breathabilityOverride,
    armCoverageOverride: Object.prototype.hasOwnProperty.call(
      input,
      'armCoverageOverride',
    )
      ? optionalEnum(input.armCoverageOverride, coverageSchema)
      : current.armCoverageOverride,
    legCoverageOverride: Object.prototype.hasOwnProperty.call(
      input,
      'legCoverageOverride',
    )
      ? optionalEnum(input.legCoverageOverride, coverageSchema)
      : current.legCoverageOverride,
    tractionSuitabilityOverride: Object.prototype.hasOwnProperty.call(
      input,
      'tractionSuitabilityOverride',
    )
      ? optionalEnum(input.tractionSuitabilityOverride, tractionSuitabilitySchema)
      : current.tractionSuitabilityOverride,
    photoRelativePath: Object.prototype.hasOwnProperty.call(input, 'photoRelativePath')
      ? normalizeWardrobePhotoRelativePath(input.photoRelativePath)
      : current.photoRelativePath,
  });
}

export class LocalWardrobeRepository implements WardrobeRepository {
  private readonly dataSource: WardrobePhotoCleanupDataSource;
  private readonly dependencies: WardrobeRepositoryDependencies;

  constructor(
    dataSource: WardrobePhotoCleanupDataSource,
    dependencies: WardrobeRepositoryDependencies,
  ) {
    this.dataSource = dataSource;
    this.dependencies = dependencies;
  }

  createItem(input: CreateWardrobeItemInput): Promise<WardrobeItem> {
    return this.execute(async () => {
      const record = await this.dataSource.createItem(this.newItemRecord(input));
      return this.mapScopedRecord(record, input.localProfileId, false);
    });
  }

  createItemsIfEmpty(
    localProfileId: string,
    inputs: readonly Omit<CreateWardrobeItemInput, 'localProfileId'>[],
  ): Promise<WardrobeItem[]> {
    return this.execute(async () => {
      const profileId = requireIdentifier(localProfileId);
      const records = inputs.map((input) =>
        this.newItemRecord({ ...input, localProfileId: profileId }),
      );
      const created = await this.dataSource.createItemsIfEmpty(profileId, records);
      return created.map((record) => this.mapScopedRecord(record, profileId, false));
    });
  }

  getActiveItem(localProfileId: string, id: string): Promise<WardrobeItem | null> {
    return this.execute(async () => {
      const owner = requireIdentifier(localProfileId);
      const itemId = requireIdentifier(id);
      const record = await this.dataSource.getActiveItem(owner, itemId);
      return record ? this.mapScopedRecord(record, owner, false) : null;
    });
  }

  getItemIncludingDeleted(
    localProfileId: string,
    id: string,
  ): Promise<WardrobeItem | null> {
    return this.execute(async () => {
      const owner = requireIdentifier(localProfileId);
      const itemId = requireIdentifier(id);
      const record = await this.dataSource.getItemIncludingDeleted(owner, itemId);
      return record ? this.mapScopedRecord(record, owner, true) : null;
    });
  }

  listActiveItems(localProfileId: string): Promise<WardrobeItem[]> {
    return this.execute(async () => {
      const owner = requireIdentifier(localProfileId);
      const records = await this.dataSource.listActiveItems(owner);
      return records.map((record) => this.mapScopedRecord(record, owner, false));
    });
  }

  listPendingPhotoCleanup(
    localProfileId: string,
  ): Promise<PendingWardrobePhotoCleanup[]> {
    return this.execute(async () => {
      const owner = requireIdentifier(localProfileId);
      const records = await this.dataSource.listPendingPhotoCleanup(owner);

      return records.map((record) => {
        const item = this.mapScopedRecord(record, owner, true);
        if (item.deletedAt === null || item.photoRelativePath === null) {
          throw new WardrobeItemMappingError();
        }

        return { id: item.id, photoRelativePath: item.photoRelativePath };
      });
    });
  }

  listPhotoPathsInUse(): Promise<string[]> {
    return this.execute(() => this.dataSource.listPhotoPathsInUse());
  }

  clearPendingPhotoCleanup(
    localProfileId: string,
    id: string,
    photoRelativePath: string,
  ): Promise<boolean> {
    return this.execute(() => {
      const owner = requireIdentifier(localProfileId);
      const itemId = requireIdentifier(id);
      const normalizedPath = normalizeWardrobePhotoRelativePath(photoRelativePath);
      if (!normalizedPath) {
        throw new WardrobeItemValidationError();
      }

      return this.dataSource.clearPendingPhotoCleanup(owner, itemId, normalizedPath);
    });
  }

  updateItem(input: UpdateWardrobeItemInput): Promise<WardrobeItem> {
    return this.execute(async () => {
      const owner = requireIdentifier(input.localProfileId);
      const itemId = requireIdentifier(input.id);
      const currentRecord = await this.dataSource.getActiveItem(owner, itemId);

      if (!currentRecord) {
        throw new WardrobeRepositoryError('not-found');
      }

      const current = this.mapScopedRecord(currentRecord, owner, false);
      // A save that names no field (a form saved as it opened) changes nothing.
      if (!hasMutableUpdate(input)) {
        return current;
      }

      const fields = mutableFieldsFromUpdate(current, input);
      const preserveStoredColorChoice =
        !Object.prototype.hasOwnProperty.call(input, 'colorChoice') &&
        fields.colorChoice === current.colorChoice &&
        fields.colorFamily === currentRecord.colorFamily;
      const changes = {
        id: current.id,
        localProfileId: current.localProfileId,
        name: fields.name,
        category: mapWardrobeCategoryToRecord(fields.category),
        entryState: fields.entryState,
        garmentTypeId: fields.garmentTypeId,
        color: fields.color,
        colorFamily: fields.colorFamily,
        colorOptionId: preserveStoredColorChoice
          ? currentRecord.colorOptionId
          : fields.colorChoice?.kind === 'option' ? fields.colorChoice.id : null,
        colorCustomHex: preserveStoredColorChoice
          ? currentRecord.colorCustomHex
          : fields.colorChoice?.kind === 'custom' ? fields.colorChoice.hex : null,
        thermalLevelOverride: fields.thermalLevelOverride,
        waterProtectionOverride: fields.waterProtectionOverride,
        windProtectionOverride: fields.windProtectionOverride,
        breathabilityOverride: fields.breathabilityOverride,
        armCoverageOverride: fields.armCoverageOverride,
        legCoverageOverride: fields.legCoverageOverride,
        tractionSuitabilityOverride: fields.tractionSuitabilityOverride,
        photoRelativePath: fields.photoRelativePath,
      };

      // An edit that leaves every stored field as it is writes nothing: a write would move the
      // piece's last-edit time and queue it, and could overwrite a newer edit made on another phone.
      if (isUnchangedByUpdate(currentRecord, changes)) {
        return current;
      }

      // The photo never goes to the account (ADR 0041): a change of it alone writes only the
      // photo, moving neither the edit time nor the upload flag, so it sends no synced field
      // over another phone's newer edit or deletion, nor over one that lands meanwhile.
      const updatedRecord = isUnchangedByUpdate(currentRecord, {
        ...changes,
        photoRelativePath: currentRecord.photoRelativePath,
      })
        ? await this.dataSource.updateActivePhoto(owner, itemId, changes.photoRelativePath)
        : await this.dataSource.updateActiveItem({
            ...changes,
            updatedAt: requireTimestamp(this.dependencies.now()),
          });

      if (!updatedRecord) {
        throw new WardrobeRepositoryError('not-found');
      }

      const updated = this.mapScopedRecord(updatedRecord, owner, false);

      if (updated.id !== current.id || updated.createdAt !== current.createdAt) {
        throw new WardrobeItemMappingError();
      }

      return updated;
    });
  }

  softDeleteItem(localProfileId: string, id: string): Promise<WardrobeItem> {
    return this.execute(async () => {
      const owner = requireIdentifier(localProfileId);
      const itemId = requireIdentifier(id);
      const deletedRecord = await this.dataSource.softDeleteActiveItem(
        owner,
        itemId,
        requireTimestamp(this.dependencies.now()),
      );

      if (!deletedRecord) {
        throw new WardrobeRepositoryError('not-found');
      }

      const deleted = this.mapScopedRecord(deletedRecord, owner, true);

      if (deleted.deletedAt === null || deleted.deletedAt !== deleted.updatedAt) {
        throw new WardrobeItemMappingError();
      }

      return deleted;
    });
  }

  private mapScopedRecord(
    record: WardrobeItemRecord,
    localProfileId: string,
    includeDeleted: boolean,
  ): WardrobeItem {
    // Reads never re-judge a stored row's taxonomy. `requireConsistentTaxonomyFields`
    // guards every write, so the app cannot produce a row whose garment type and
    // structural category disagree; one that exists anyway (a hand-seeded row, a garment
    // type the catalog later moved to another category) is handed back exactly as stored.
    // Rejecting it here failed the whole `listActiveItems` read and blanked the Closet for
    // every other item. Repairing it here would change the user's garment behind their
    // back, so the row keeps its stored values: the Closet renders it, the detail screen
    // opens it, deleting it works, and saving it is still refused by the write invariant
    // until the user picks a garment type that resolves.
    const item = mapWardrobeItemRecord(record);

    if (
      item.localProfileId !== localProfileId ||
      (!includeDeleted && item.deletedAt !== null)
    ) {
      throw new WardrobeItemMappingError();
    }

    return item;
  }

  private newItemRecord(input: CreateWardrobeItemInput): CreateWardrobeItemRecord {
    const localProfileId = requireIdentifier(input.localProfileId);
    const id = this.dependencies.createId();
    const now = requireTimestamp(this.dependencies.now());

    if (!isUuidV4(id)) {
      throw new WardrobeItemValidationError();
    }

    const fields = mutableFieldsFromCreate(input);
    return {
      id,
      localProfileId,
      name: fields.name,
      category: mapWardrobeCategoryToRecord(fields.category),
      entryState: fields.entryState,
      garmentTypeId: fields.garmentTypeId,
      color: fields.color,
      colorFamily: fields.colorFamily,
      colorOptionId: fields.colorChoice?.kind === 'option' ? fields.colorChoice.id : null,
      colorCustomHex: fields.colorChoice?.kind === 'custom' ? fields.colorChoice.hex : null,
      thermalLevelOverride: fields.thermalLevelOverride,
      waterProtectionOverride: fields.waterProtectionOverride,
      windProtectionOverride: fields.windProtectionOverride,
      breathabilityOverride: fields.breathabilityOverride,
      armCoverageOverride: fields.armCoverageOverride,
      legCoverageOverride: fields.legCoverageOverride,
      tractionSuitabilityOverride: fields.tractionSuitabilityOverride,
      photoRelativePath: fields.photoRelativePath,
      createdAt: now,
      updatedAt: now,
      deletedAt: null,
    };
  }

  private async execute<Result>(operation: () => Promise<Result>): Promise<Result> {
    try {
      return await operation();
    } catch (error) {
      if (error instanceof WardrobeRepositoryError) {
        throw error;
      }

      if (error instanceof WardrobeItemValidationError) {
        throw new WardrobeRepositoryError('invalid-input');
      }

      if (error instanceof WardrobeItemMappingError) {
        throw new WardrobeRepositoryError('invalid-data');
      }

      throw new WardrobeRepositoryError('unavailable');
    }
  }
}
