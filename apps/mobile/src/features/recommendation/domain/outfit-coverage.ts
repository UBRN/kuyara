import { shiftCalendarDateParts } from '@/domain/calendar-date';
import { zonedClock } from '@/domain/intl-format';
import { forecastHourHasNotEnded } from '@/features/weather/domain/wardrobe-day';
import { readingForNow, type WeatherMeasurements, type WeatherSnapshot } from '@/features/weather/domain/weather';
import { chillyCelsius, isWetMeasurement } from '@/features/weather/domain/weather-thresholds';
import type { ClothingRequirements } from '@/features/recommendation/domain/weather-to-clothing-requirements';

/** The outfit's useful forecast horizon, independent of the dressing-day key. */
export type OutfitCoverage = Readonly<{ start: string; end: string }>;

// The coverage window's own bands. They happen to share numbers with the dressing day's
// evening and day start (weather/domain/wardrobe-day.ts) but answer a different question:
// how far ahead an outfit chosen now has to hold, not which day a preference belongs to.
// A dressing-day change must not move them, so they are not imported from there.
/** From this local hour on, the outfit covers the night through 01:00 of the next date. */
const coverageNightStartHour = 18;
/** Before this local hour (from 01:00), the outfit covers only the small hours, to this hour. */
const coverageSmallHoursEndHour = 4;

export function outfitCoverage(startIso: string, timeZone: string): OutfitCoverage | null {
  const start = Date.parse(startIso);
  if (!Number.isFinite(start)) return null;
  try {
    const local = zonedClock(start, timeZone);
    const isNight = local.hour >= coverageNightStartHour;
    const endHour = isNight || local.hour < 1 ? 1
      : local.hour < coverageSmallHoursEndHour ? coverageSmallHoursEndHour
        : local.hour < 11 ? 19
          : local.hour < 16 ? 20 : 22;
    const endDate = shiftCalendarDateParts(local, isNight ? 1 : 0);
    // Search actual instants, not a fixed UTC offset. This also chooses the first 01:00
    // on a fall-back night and handles a changed offset before the end of the window.
    const first = Math.ceil((start + 1) / 900000) * 900000;
    let firstAfterSkippedHour: number | null = null;
    for (let at = first; at <= start + 30 * 3600000; at += 900000) {
      const candidate = zonedClock(at, timeZone);
      if (candidate.year === endDate.year &&
          candidate.month === endDate.month &&
          candidate.day === endDate.day && candidate.minute === 0) {
        if (candidate.hour === endHour) {
          return { start: new Date(start).toISOString(), end: new Date(at).toISOString() };
        }
        if (candidate.hour > endHour && firstAfterSkippedHour === null) {
          firstAfterSkippedHour = at;
        }
      }
    }
    return firstAfterSkippedHour === null ? null
      : { start: new Date(start).toISOString(), end: new Date(firstAfterSkippedHour).toISOString() };
  } catch {
    return null;
  }
}

const hourMs = 3600000;

/**
 * The window a sentence may promise. When the forecast stops before the coverage end, the
 * sentence ends at the last forecast hour instead: no protection is claimed for an hour the
 * forecast does not describe. Null when no forecast hour reaches into the window at all.
 */
export function forecastBoundedCoverage(
  coverage: OutfitCoverage,
  forecastHours: readonly Readonly<{ forecastAt: string }>[],
): OutfitCoverage | null {
  const start = Date.parse(coverage.start);
  const end = Date.parse(coverage.end);
  if (!Number.isFinite(start) || !Number.isFinite(end) || end <= start) return null;
  const last = Math.max(...forecastHours.map(({ forecastAt }) => Date.parse(forecastAt))
    .filter((at) => Number.isFinite(at) && at < end));
  // The forecast hour that contains the start covers start to start + 1 h, so it counts even
  // when no later hour exists; such a window ends where that hour ends.
  if (!Number.isFinite(last) || last + hourMs <= start) return null;
  if (last + hourMs >= end) return coverage;
  return { start: coverage.start, end: new Date(last > start ? last : last + hourMs).toISOString() };
}

/**
 * The forecast hours of a window, in order, for the requirements and for the caption alike.
 * Once the departure is here the hours from `from` on count; before it, `from` is the
 * departure and the hour it falls in counts too.
 */
export function coverageHours<Hour extends Readonly<{ forecastAt: string }>>(
  hourly: readonly Hour[],
  from: number,
  departed: boolean,
  end: number,
): readonly Hour[] {
  return hourly
    .filter(({ forecastAt }) => {
      const at = Date.parse(forecastAt);
      return at < end && (departed ? at >= from : forecastHourHasNotEnded(at, from));
    })
    .sort((left, right) => Date.parse(left.forecastAt) - Date.parse(right.forecastAt));
}

/** What the rest of a displayed outfit's window now asks for that the outfit was not chosen for. */
export type CoverageDrift = Readonly<{ kind: 'rain' | 'snow' | 'cold'; at: string }>;

type DriftHour = WeatherMeasurements & Readonly<{ forecastAt: string }>;

const coldOf = (hour: WeatherMeasurements) =>
  Math.min(hour.temperatureCelsius, hour.apparentTemperatureCelsius);

/**
 * N15: after a stale refresh the outfit never changes silently, so Today says when the rest
 * of its window needs protection the outfit was not chosen for. Rain or snow counts when the
 * chosen requirements carry no mandatory body water protection; cold uses N19's mandatory
 * rule (below 12 °C for two consecutive hours, or below 5 °C once) and counts when the outfit
 * carries no mandatory insulation above light. Rain is reported ahead of cold.
 *
 * The rest of the window is read the way the requirements read it, so an outfit is never
 * warned against the weather it was chosen from. The window starts at the departure. Once
 * now has reached it, the reading for now stands for the hour in progress, stamped with that
 * hour's start so the cold rule pairs it with the next one, followed by the hours from now on.
 * Before the departure only the forecast hour it falls in and the later ones count, and an hour
 * that starts before the departure is named by the departure: nothing is happening yet.
 */
export function coverageDrift(
  chosen: ClothingRequirements,
  weather: WeatherSnapshot,
  nowIso: string,
  coverage: OutfitCoverage,
): CoverageDrift | null {
  const now = Date.parse(nowIso);
  const start = Date.parse(coverage.start);
  const end = Date.parse(coverage.end);
  if (!Number.isFinite(now) || !Number.isFinite(start) || !Number.isFinite(end) || now >= end) {
    return null;
  }
  const departed = now >= start;
  const hours = coverageHours(weather.hourly, departed ? now : start, departed, end);
  // The forecast grid's hour that contains now, read off any forecast hour.
  const gridAt = weather.hourly.length ? Date.parse(weather.hourly[0].forecastAt) : now;
  const hourStart = now - (((now - gridAt) % hourMs) + hourMs) % hourMs;
  const remaining: readonly DriftHour[] = departed
    ? [{ ...readingForNow(weather, nowIso), forecastAt: new Date(hourStart).toISOString() }, ...hours]
    : hours;
  const named = (at: string) => !departed && Date.parse(at) < start ? coverage.start : at;
  const rainProtected = chosen.requirements.some((requirement) =>
    requirement.kind === 'water_protection' && requirement.target === 'body' &&
    requirement.priority === 'mandatory');
  if (!rainProtected) {
    const wet = remaining.find(isWetMeasurement);
    if (wet) {
      return { kind: wet.condition === 'sleet' || wet.condition === 'snow' ? 'snow' : 'rain',
        at: named(wet.forecastAt) };
    }
  }
  const coldProtected = chosen.requirements.some((requirement) =>
    requirement.kind === 'thermal' && requirement.priority === 'mandatory' &&
    requirement.minimum !== 'light');
  if (coldProtected) return null;
  const cold = mandatoryColdHours(remaining)[0];
  return cold ? { kind: 'cold', at: named(cold.forecastAt) } : null;
}

/**
 * N19's mandatory cold: below 5 °C at any hour, or below 12 °C for two consecutive hours. The
 * hours that carry it, in the order given, which is by time.
 */
export function mandatoryColdHours<Hour extends DriftHour>(sorted: readonly Hour[]): readonly Hour[] {
  return sorted.filter((hour, index) => {
    if (coldOf(hour) < 5) return true;
    if (coldOf(hour) >= 12) return false;
    const adjacent = (other: Hour | undefined) => other !== undefined && coldOf(other) < 12 &&
      Math.abs(Date.parse(other.forecastAt) - Date.parse(hour.forecastAt)) === hourMs;
    return adjacent(sorted[index - 1]) || adjacent(sorted[index + 1]);
  });
}

/** A later short cool spell: the hour it starts, for a "take a layer" finishing touch. */
export type CoolSpell = Readonly<{ at: string }>;

/**
 * N19: the first four hours of the window decide the outfit, and a later cool hour that is
 * not mandatory cold becomes a finishing touch rather than protection. Only for an outfit
 * with no mandatory insulation, and only while the spell is still ahead. A tail that turns
 * mandatory cold is not a short spell: the drift caption speaks for it instead.
 */
export function laterCoolSpell(
  chosen: ClothingRequirements,
  hourly: readonly DriftHour[],
  nowIso: string,
  coverage: OutfitCoverage,
): CoolSpell | null {
  const now = Date.parse(nowIso);
  const start = Date.parse(coverage.start);
  const end = Date.parse(coverage.end);
  if (!Number.isFinite(now) || !Number.isFinite(start) || !Number.isFinite(end)) return null;
  if (chosen.requirements.some((requirement) =>
    requirement.kind === 'thermal' && requirement.priority === 'mandatory')) return null;
  const tail = hourly
    .filter(({ forecastAt }) => {
      const at = Date.parse(forecastAt);
      return at >= start + 4 * hourMs && at < end && forecastHourHasNotEnded(at, now);
    })
    .sort((left, right) => Date.parse(left.forecastAt) - Date.parse(right.forecastAt));
  if (mandatoryColdHours(tail).length) return null;
  const cool = tail.find((hour) => coldOf(hour) < chillyCelsius);
  return cool ? { at: cool.forecastAt } : null;
}
