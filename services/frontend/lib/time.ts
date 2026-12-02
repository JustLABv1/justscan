import type { HourCyclePreference } from '@/lib/cron';

type FormatOptions = {
  hourCycle?: HourCyclePreference;
  timeZone?: string;
};

const formatterCache = new Map<string, Intl.DateTimeFormat>();
const stableDateFormatter = new Intl.DateTimeFormat('en-US', {
  dateStyle: 'medium',
  timeZone: 'UTC',
});

function hour12FromPreference(hourCycle?: HourCyclePreference): boolean | undefined {
  if (hourCycle === '12') return true;
  if (hourCycle === '24') return false;
  return undefined;
}

function getFormatter(
  options: Intl.DateTimeFormatOptions,
  formatOptions?: FormatOptions
): Intl.DateTimeFormat {
  const hour12 = hour12FromPreference(formatOptions?.hourCycle);
  const timeZone = formatOptions?.timeZone;
  const key = JSON.stringify({ options, hour12, timeZone });
  const cached = formatterCache.get(key);
  if (cached) return cached;

  const formatter = new Intl.DateTimeFormat(undefined, {
    ...options,
    hour12,
    timeZone,
  });
  formatterCache.set(key, formatter);
  return formatter;
}

function formatLocaleDate(
  date: Date,
  options: Intl.DateTimeFormatOptions,
  formatOptions?: FormatOptions
): string {
  return getFormatter(options, formatOptions).format(date);
}

/**
 * Go serialises an unset `time.Time` as `0001-01-01T00:00:00Z`. Treat that,
 * like an empty value, as "no timestamp" instead of rendering "Jan 1, 1".
 */
export function hasTimestamp(dateString: string | null | undefined): dateString is string {
  if (!dateString) return false;
  const date = new Date(dateString);
  return isNaN(date.getTime()) || date.getUTCFullYear() > 1;
}

/**
 * Returns a relative time string for dates within the last 7 days,
 * and falls back to a locale date string for older dates.
 */
export function timeAgo(
  dateString: string | null | undefined,
  formatOptions?: FormatOptions
): string {
  if (!hasTimestamp(dateString)) return '—';
  const date = new Date(dateString);
  if (isNaN(date.getTime())) return dateString;

  const now = new Date();
  const diffMs = now.getTime() - date.getTime();
  const diffSec = Math.floor(diffMs / 1000);
  const diffMin = Math.floor(diffSec / 60);
  const diffHr = Math.floor(diffMin / 60);
  const diffDay = Math.floor(diffHr / 24);

  if (diffSec < 60) return 'Just now';
  if (diffMin < 60) return `${diffMin}m ago`;
  if (diffHr < 24) return `${diffHr}h ago`;
  if (diffDay === 1) return 'Yesterday';
  if (diffDay < 7) return `${diffDay} days ago`;

  return formatLocaleDate(date, { dateStyle: 'medium' }, formatOptions);
}

/**
 * Returns a relative time string for a future date (e.g. "in 30 days", "in 2 months").
 * Falls back to a locale date string for dates more than a year away.
 */
export function timeUntil(
  dateString: string | null | undefined,
  formatOptions?: FormatOptions
): string {
  if (!hasTimestamp(dateString)) return '—';
  const date = new Date(dateString);
  if (isNaN(date.getTime())) return dateString;

  const now = new Date();
  const diffMs = date.getTime() - now.getTime();

  if (diffMs <= 0) return 'now';

  const diffSec = Math.floor(diffMs / 1000);
  const diffMin = Math.floor(diffSec / 60);
  const diffHr = Math.floor(diffMin / 60);
  const diffDay = Math.floor(diffHr / 24);
  const diffMonth = Math.floor(diffDay / 30);
  const diffYear = Math.floor(diffDay / 365);

  if (diffSec < 60) return 'in a few seconds';
  if (diffMin < 60) return `in ${diffMin}m`;
  if (diffHr < 24) return `in ${diffHr}h`;
  if (diffDay === 1) return 'tomorrow';
  if (diffDay < 30) return `in ${diffDay} days`;
  if (diffMonth === 1) return 'in 1 month';
  if (diffMonth < 12) return `in ${diffMonth} months`;
  if (diffYear < 2) return 'in 1 year';
  return formatLocaleDate(date, { dateStyle: 'medium' }, formatOptions);
}

/**
 * Returns a full locale date+time string (for titles/tooltips).
 */
export function fullDate(
  dateString: string | null | undefined,
  formatOptions?: FormatOptions
): string {
  if (!hasTimestamp(dateString)) return '';
  const date = new Date(dateString);
  if (isNaN(date.getTime())) return dateString;
  return formatLocaleDate(date, { dateStyle: 'medium', timeStyle: 'short' }, formatOptions);
}

/**
 * Formats a calendar date deterministically for server-rendered markup.
 * The explicit locale and UTC timezone prevent hydration differences between
 * the server and a user's browser locale/timezone.
 */
export function formatDateOnly(dateString: string | null | undefined): string {
  if (!hasTimestamp(dateString)) return '—';
  const date = new Date(dateString);
  if (isNaN(date.getTime())) return dateString;
  return stableDateFormatter.format(date);
}
