export type DurationUnit = 'hours' | 'days';

export interface DurationLike {
  days?: number | null;
  duration_value?: number | null;
  duration_unit?: string | null;
}

export interface ResolvedDuration {
  value: number;
  unit: DurationUnit;
  totalHours: number;
}

/**
 * Resolves package duration cleanly across both upgraded schemas
 * (`duration_unit` + `duration_value`) and legacy `days` columns
 * where negative `days` values encode hours (e.g. `-6` => `6 hours`).
 */
export function getPackageDuration(pkg?: DurationLike | null): ResolvedDuration {
  if (!pkg) return { value: 0, unit: 'days', totalHours: 0 };

  const rawUnit = String(pkg.duration_unit || '').toLowerCase();
  const rawVal = Number(pkg.duration_value);
  if ((rawUnit === 'hours' || rawUnit === 'days') && Number.isFinite(rawVal) && rawVal > 0) {
    return {
      value: Math.round(rawVal),
      unit: rawUnit,
      totalHours: rawUnit === 'hours' ? Math.round(rawVal) : Math.round(rawVal) * 24,
    };
  }

  const rawDays = Number(pkg.days);
  if (!Number.isFinite(rawDays) || rawDays === 0) {
    return { value: 0, unit: 'days', totalHours: 0 };
  }

  if (rawDays < 0) {
    const hrs = Math.round(Math.abs(rawDays));
    return { value: hrs, unit: 'hours', totalHours: hrs };
  }

  const d = Math.round(rawDays);
  return { value: d, unit: 'days', totalHours: d * 24 };
}

export function encodeCompatDays(value: number, unit: DurationUnit): number {
  const clean = Math.max(1, Math.round(Number(value) || 1));
  return unit === 'hours' ? -clean : clean;
}

export function sortPackagesByDuration<T extends DurationLike>(list: T[]): T[] {
  return [...list].sort((a, b) => getPackageDuration(a).totalHours - getPackageDuration(b).totalHours);
}

/** Compact monospace-friendly label like `6h` or `30d`. */
export function formatDurationShort(pkg?: DurationLike | null): string {
  const { value, unit } = getPackageDuration(pkg);
  if (!value) return '—';
  return `${value}${unit === 'hours' ? 'h' : 'd'}`;
}

/** Full human-readable label like `6 Hours` / `6 ঘণ্টা` or `30 Days` / `30 দিন`. */
export function formatDurationFull(pkg?: DurationLike | null, isBn = false): string {
  const { value, unit } = getPackageDuration(pkg);
  if (!value) return '—';
  if (unit === 'hours') {
    if (isBn) return `${value} ঘণ্টা`;
    return `${value} ${value === 1 ? 'Hour' : 'Hours'}`;
  }
  if (isBn) return `${value} দিন`;
  return `${value} ${value === 1 ? 'Day' : 'Days'}`;
}

/** Search keywords covering short, English, and Bengali units. */
export function getDurationSearchTokens(pkg?: DurationLike | null): string {
  const { value, unit } = getPackageDuration(pkg);
  if (!value) return '';
  if (unit === 'hours') {
    return `${value}h ${value} h ${value} hour ${value} hours ${value} ঘণ্টা hour hours ঘণ্টা`;
  }
  return `${value}d ${value} d ${value} day ${value} days ${value} দিন day days দিন`;
}

/** Normalizes any legacy RPC note like `Purchased package (-6 Days)` into `Purchased package (6 Hours)`. */
export function formatTransactionNote(note?: string | null): string {
  const raw = String(note || '');
  if (!raw) return '';
  return raw.replace(
    /Purchased package \(-(\d+)\s*Days?\)/gi,
    (_m, hrs) => `Purchased package (${hrs} ${Number(hrs) === 1 ? 'Hour' : 'Hours'})`
  );
}
