import { Platform } from 'react-native';
import { ENV } from './config';
import { CLIENT_VERSION, HTTP } from '../config/constants';
import { reportBreadcrumb } from '../lib/sentry';
import { clearInstallationSession, ensureInstallationSession, getInstallationSession } from '../lib/installationSessionStorage';

export class ApiError extends Error {
  status: number;
  isNetworkError: boolean;
  isTimeout: boolean;
  endpoint?: string;
  method?: string;
  code?: string;
  details?: unknown;

  constructor(
    status: number,
    message: string,
    isNetworkError = false,
    isTimeout = false,
    meta?: { endpoint?: string; method?: string; code?: string; details?: unknown },
  ) {
    super(message);
    this.name = 'ApiError';
    this.status = status;
    this.isNetworkError = isNetworkError;
    this.isTimeout = isTimeout;
    this.endpoint = meta?.endpoint;
    this.method = meta?.method;
    this.code = meta?.code;
    this.details = meta?.details;
  }
}

const DEFAULT_TIMEOUT = HTTP.defaultTimeoutMs;

const generateRequestId = (): string =>
  typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function'
    ? crypto.randomUUID()
    : `${Math.random().toString(36).slice(2)}${Math.random().toString(36).slice(2)}`;

async function fetchWithTimeout(
  url: string,
  init?: RequestInit,
  timeout: number = DEFAULT_TIMEOUT,
): Promise<Response> {
  const controller = new AbortController();
  const timeoutId = setTimeout(() => controller.abort(), timeout);

  try {
    const response = await fetch(url, {
      ...init,
      signal: controller.signal,
    });
    clearTimeout(timeoutId);
    return response;
  } catch (error) {
    clearTimeout(timeoutId);
    if (error instanceof Error && error.name === 'AbortError') {
      throw new ApiError(
        408,
        'Request timeout. Please check your internet connection and try again.',
        false,
        true,
      );
    }
    throw error;
  }
}

export async function apiFetch<T>(path: string, init?: RequestInit): Promise<T> {
  if (!ENV.apiUrl) {
    throw new ApiError(
      503,
      'Service temporarily unavailable. Please try again shortly.',
    );
  }

  try {
    let installationSession = await getInstallationSession();
    if (
      !installationSession &&
      (path.startsWith('/v1/mobile/installations') || path.startsWith('/v1/mobile/recommendations')) &&
      !path.includes('/register')
    ) {
      try {
        installationSession = await ensureInstallationSession();
      } catch {
        // Fall back gracefully
      }
    }

    const response = await fetchWithTimeout(`${ENV.apiUrl}${path}`, {
      ...init,
      credentials: Platform.OS === 'web' ? 'include' : init?.credentials,
      headers: {
        'Content-Type': 'application/json',
        'X-Claudy-Client-Platform': Platform.OS,
        'X-Claudy-Client-Version': CLIENT_VERSION,
        'x-request-id': generateRequestId(),
        ...(installationSession ? { 'X-Installation-Token': installationSession.credential } : {}),
        ...(init?.headers ?? {}),
      },
    });

    if (!response.ok) {
      if (
        response.status === 401 &&
        (path.startsWith('/v1/mobile/installations') || path.startsWith('/v1/mobile/recommendations'))
      ) {
        void clearInstallationSession();
      }

      let message = '';
      let errorCode: string | undefined;
      let errorDetails: unknown;
      try {
        const contentType = response.headers.get('content-type') || '';
        if (contentType.includes('application/json')) {
          const payload = (await response.json()) as {
            message?: string;
            error?: string;
            code?: string;
            details?: unknown;
          };
          message = payload.message || payload.error || '';
          errorCode = payload.code;
          errorDetails = payload.details;
        } else {
          message = await response.text();
        }
      } catch {
        message = '';
      }

      const errorMessage =
        message ||
        {
          400: 'Invalid request. Please check your input.',
          401: 'Unauthorized. Please sign in again.',
          403: 'Access forbidden.',
          404: 'Resource not found.',
          429: 'Too many requests. Please try again later.',
          500: 'Server error. Please try again later.',
          503: 'Service unavailable. Please try again shortly.',
        }[response.status] ||
        `Request failed with status ${response.status}`;

      const method = init?.method ?? 'GET';
      reportBreadcrumb({
        category: 'http',
        message: `${method} ${path} -> ${response.status}`,
        level: 'warning',
        data: {
          status: response.status,
          endpoint: path,
          method,
          code: errorCode,
          details: errorDetails,
        },
      });

      throw new ApiError(response.status, errorMessage, false, false, {
        endpoint: path,
        method,
        code: errorCode,
        details: errorDetails,
      });
    }

    reportBreadcrumb({
      category: 'http',
      message: `${init?.method ?? 'GET'} ${path} -> ${response.status}`,
      level: 'info',
      data: { status: response.status },
    });

    return (await response.json()) as T;
  } catch (error) {
    // Handle network errors
    if (
      error instanceof TypeError &&
      (error.message.includes('Failed to fetch') ||
        error.message.includes('Network request failed') ||
        error.message.includes('fetch is not defined'))
    ) {
      throw new ApiError(
        0,
        'Network connection failed. Please check your internet connection.',
        true,
      );
    }

    // Re-throw ApiError as is
    if (error instanceof ApiError) {
      throw error;
    }

    throw new ApiError(
      500,
      'An unexpected error occurred. Please try again.',
    );
  }
}
