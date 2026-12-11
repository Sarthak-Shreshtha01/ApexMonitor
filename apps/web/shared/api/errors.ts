import { isAxiosError } from 'axios';

/** Error codes the API returns that deserve a sentence of their own. */
const CODE_MESSAGES: Record<string, string> = {
  EMAIL_IN_USE: 'An account with this email already exists.',
  INVALID_CREDENTIALS: 'Invalid email or password.',
  CANNOT_DEMOTE_LAST_OWNER: 'A project needs at least one owner. Make someone else an owner first.',
  CANNOT_REMOVE_LAST_OWNER: 'A project needs at least one owner. Add another owner first.',
  RATE_LIMITED: 'Too many requests. Wait a moment and try again.',
  RATE_LIMIT_EXCEEDED: 'Too many attempts. Wait a minute and try again.',
  INVALID_TOKEN: 'This link is invalid, has expired or was already used.',
};

/** Messages the API uses when the real reason is in `details`. */
const GENERIC_MESSAGES = new Set(['Request validation failed', 'Internal server error']);

interface ApiErrorBody {
  error?: string;
  message?: string;
  details?: { fieldErrors?: Record<string, string[]>; formErrors?: string[] };
}

const fieldLabel = (field: string): string => field.replace(/([a-z])([A-Z])/g, '$1 $2').replace(/^./, (c) => c.toUpperCase());

/** Rewrites Zod's default wording into something a user can act on. */
function humanize(field: string, message: string): string {
  const label = fieldLabel(field);
  let match = /expected string to have >=(\d+) characters?/i.exec(message);
  if (match) return `${label} must be at least ${match[1]} characters.`;
  match = /expected string to have <=(\d+) characters?/i.exec(message);
  if (match) return `${label} must be at most ${match[1]} characters.`;
  if (/invalid email/i.test(message)) return `${label} must be a valid email address.`;
  if (/invalid url/i.test(message)) return `${label} must be a valid URL.`;
  if (/required/i.test(message)) return `${label} is required.`;
  return `${label}: ${message.replace(/\.$/, '')}.`;
}

function body(error: unknown): ApiErrorBody | null {
  if (!isAxiosError(error)) return null;
  const data = error.response?.data;
  return data && typeof data === 'object' ? (data as ApiErrorBody) : null;
}

const NO_API_URL = 'The dashboard was built without NEXT_PUBLIC_API_URL, so it cannot reach the API. Set it and rebuild.';

function apiBase(error: unknown): string {
  return isAxiosError(error) ? (error.config?.baseURL ?? '') : '';
}

/** One readable message per invalid field, from the API's `details.fieldErrors`. */
export function apiFieldErrors(error: unknown): Record<string, string> {
  const fieldErrors = body(error)?.details?.fieldErrors ?? {};
  return Object.fromEntries(
    Object.entries(fieldErrors)
      .filter(([, messages]) => messages.length > 0)
      .map(([field, messages]) => [field, humanize(field, messages[0])]),
  );
}

/**
 * The most specific message available for a failed API call: field errors, a known error code,
 * the server's message, or an explanation of why the API couldn't be reached. `fallback` is used
 * only when none of those exist.
 */
export function apiErrorMessage(error: unknown, fallback: string): string {
  if (!isAxiosError(error)) return fallback;
  // Without a base URL, requests go to the dashboard's own origin and can never succeed.
  if (!apiBase(error)) return NO_API_URL;

  if (!error.response) {
    const base = apiBase(error);
    return `Can't reach the ApexMonitor API${base ? ` at ${base}` : ''}. Check that the server is running and NEXT_PUBLIC_API_URL is right.`;
  }

  const data = body(error);
  if (!data) {
    return `The API at ${apiBase(error)} answered with HTTP ${error.response.status} and no error details. Check that NEXT_PUBLIC_API_URL points at the ApexMonitor API.`;
  }

  const fields = Object.values(apiFieldErrors(error));
  if (fields.length > 0) return fields.join(' ');
  if (data.details?.formErrors?.length) return data.details.formErrors.join(' ');
  if (data.error && CODE_MESSAGES[data.error]) return CODE_MESSAGES[data.error];
  if (data.message && !GENERIC_MESSAGES.has(data.message)) return data.message;
  return fallback;
}
