const NATIVE_OR_INTERNAL_PATTERNS = [
  /java\.lang\./i,
  /kotlin\./i,
  /expo\.modules\./i,
  /com\.facebook\.react/i,
  /ReadableNativeMap/i,
  /Call to function ['"]/i,
  /Caused by:/i,
  /NullPointerException/i,
  /ClassCastException/i,
  /SQLITE_/i,
  /ECONNREFUSED|ENOTFOUND|ETIMEDOUT/i,
  /\bat\s+[A-Za-z0-9_$.]+\(/,
];

const NETWORK_ERROR_PATTERNS = [
  /network request failed/i,
  /failed to fetch/i,
  /network error/i,
  /timed?\s*out/i,
  /abort(ed)?/i,
  /offline/i,
];

const DEFAULT_FALLBACK = 'We couldn’t load this right now. Please try again.';

/**
 * Strips raw Java/Kotlin native exceptions, internal module names, and stack traces
 * so end users only see clear, respectful guidance.
 */
export function sanitizeUserErrorMessage(error: unknown, fallback = DEFAULT_FALLBACK): string {
  const raw =
    typeof error === 'string'
      ? error.trim()
      : error instanceof Error
        ? error.message.trim()
        : '';

  if (!raw) {
    return fallback;
  }

  if (NETWORK_ERROR_PATTERNS.some((pattern) => pattern.test(raw))) {
    return 'Please check your internet connection and try again.';
  }

  if (NATIVE_OR_INTERNAL_PATTERNS.some((pattern) => pattern.test(raw)) || raw.length > 220) {
    return fallback;
  }

  return raw;
}
