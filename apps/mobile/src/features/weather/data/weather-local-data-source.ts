import type {
  ActiveLocationRecord,
  WeatherSnapshotRecord,
} from '@/features/weather/data/weather-records';

export interface WeatherLocalDataSource {
  getActiveLocation(localProfileId: string): Promise<ActiveLocationRecord | null>;
  setActiveLocation(record: ActiveLocationRecord, isCurrent?: () => boolean): Promise<ActiveLocationRecord>;
  clearDeviceLocation(localProfileId: string, locationKey: string): Promise<void>;
  getSnapshot(localProfileId: string, locationKey: string): Promise<WeatherSnapshotRecord | null>;
  replaceSnapshot(record: WeatherSnapshotRecord): Promise<WeatherSnapshotRecord>;
}

export class WeatherDataSourceError extends Error {
  constructor() {
    super('The local weather data operation failed.');
    this.name = 'WeatherDataSourceError';
  }
}
