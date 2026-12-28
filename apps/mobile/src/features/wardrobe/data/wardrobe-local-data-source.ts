import type { WardrobeItemRecord } from '@/features/wardrobe/data/wardrobe-item-record';

export type CreateWardrobeItemRecord = WardrobeItemRecord;

export type UpdateWardrobeItemRecord = Readonly<{
  id: string;
  localProfileId: string;
  name: string | null;
  category: string;
  entryState: string;
  garmentTypeId: string | null;
  color: string | null;
  colorFamily: string | null;
  colorOptionId: string | null;
  colorCustomHex: string | null;
  thermalLevelOverride: string | null;
  waterProtectionOverride: string | null;
  windProtectionOverride: string | null;
  breathabilityOverride: string | null;
  armCoverageOverride: string | null;
  legCoverageOverride: string | null;
  tractionSuitabilityOverride: string | null;
  photoRelativePath: string | null;
  updatedAt: string;
}>;

export interface WardrobeLocalDataSource {
  createItem(record: CreateWardrobeItemRecord): Promise<WardrobeItemRecord>;
  /**
   * Inserts every record in one transaction, but only while the profile has no active item,
   * read inside that same transaction. Resolves with the inserted records, or none when the
   * profile already had one. Any failure rolls the whole batch back.
   */
  createItemsIfEmpty(
    localProfileId: string,
    records: readonly CreateWardrobeItemRecord[],
  ): Promise<WardrobeItemRecord[]>;
  getActiveItem(localProfileId: string, id: string): Promise<WardrobeItemRecord | null>;
  getItemIncludingDeleted(
    localProfileId: string,
    id: string,
  ): Promise<WardrobeItemRecord | null>;
  listActiveItems(localProfileId: string): Promise<WardrobeItemRecord[]>;
  updateActiveItem(record: UpdateWardrobeItemRecord): Promise<WardrobeItemRecord | null>;
  /** The photo alone, a device-only column: the edit time and the upload flag stay as they are. */
  updateActivePhoto(
    localProfileId: string,
    id: string,
    photoRelativePath: string | null,
  ): Promise<WardrobeItemRecord | null>;
  softDeleteActiveItem(
    localProfileId: string,
    id: string,
    deletedAt: string,
  ): Promise<WardrobeItemRecord | null>;
}

export class WardrobeDataSourceError extends Error {
  readonly code: 'write-failed';

  constructor(code: 'write-failed') {
    super('The local wardrobe data operation failed.');
    this.name = 'WardrobeDataSourceError';
    this.code = code;
  }
}
