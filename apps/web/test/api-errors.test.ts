import { describe, expect, it } from 'vitest';
import { AxiosError, AxiosResponse, InternalAxiosRequestConfig } from 'axios';
import { apiErrorMessage, apiFieldErrors } from '@/shared/api/errors';

const config = { url: '/api/v1/users/register', baseURL: 'http://api.test', headers: {} } as InternalAxiosRequestConfig;

function httpError(status: number, data: unknown): AxiosError {
  const response = { data, status, statusText: String(status), headers: {}, config } as AxiosResponse;
  return new AxiosError(`HTTP ${status}`, String(status), config, null, response);
}

// KI-47: forms must say what actually went wrong.
describe('apiErrorMessage / apiFieldErrors', () => {
  const validation = httpError(400, {
    error: 'VALIDATION_ERROR',
    message: 'Request validation failed',
    details: {
      formErrors: [],
      fieldErrors: {
        password: ['Too small: expected string to have >=8 characters'],
        email: ['Invalid email address'],
      },
    },
  });

  it('turns Zod field errors into readable per-field messages', () => {
    expect(apiFieldErrors(validation)).toEqual({
      password: 'Password must be at least 8 characters.',
      email: 'Email must be a valid email address.',
    });
    expect(apiErrorMessage(validation, 'Failed')).toBe(
      'Password must be at least 8 characters. Email must be a valid email address.',
    );
  });

  it('maps known error codes to sentences, even without the standard envelope', () => {
    expect(apiErrorMessage(httpError(409, { error: 'EMAIL_IN_USE' }), 'Failed')).toBe('An account with this email already exists.');
    expect(apiErrorMessage(httpError(400, { error: 'CANNOT_REMOVE_LAST_OWNER' }), 'Failed')).toBe(
      'A project needs at least one owner. Add another owner first.',
    );
  });

  it('uses a specific server message when there is one', () => {
    expect(apiErrorMessage(httpError(401, { error: 'UNAUTHORIZED', message: 'Invalid email or password' }), 'Failed')).toBe(
      'Invalid email or password',
    );
  });

  it('explains an unreachable API instead of a generic failure', () => {
    const network = new AxiosError('Network Error', 'ERR_NETWORK', config);
    expect(apiErrorMessage(network, 'Failed')).toBe(
      "Can't reach the ApexMonitor API at http://api.test. Check that the server is running and NEXT_PUBLIC_API_URL is right.",
    );
  });

  it('explains a non-API response (wrong base URL) instead of a generic failure', () => {
    expect(apiErrorMessage(httpError(404, '<!DOCTYPE html><html>…</html>'), 'Failed')).toBe(
      "The API at http://api.test answered with HTTP 404 and no error details. Check that NEXT_PUBLIC_API_URL points at the ApexMonitor API.",
    );
  });

  it('says so plainly when the dashboard was built without NEXT_PUBLIC_API_URL', () => {
    const noBase = { url: '/api/v1/users/register', headers: {} } as InternalAxiosRequestConfig;
    const response = { data: '<html>404</html>', status: 404, statusText: '404', headers: {}, config: noBase } as AxiosResponse;
    expect(apiErrorMessage(new AxiosError('HTTP 404', '404', noBase, null, response), 'Failed')).toBe(
      'The dashboard was built without NEXT_PUBLIC_API_URL, so it cannot reach the API. Set it and rebuild.',
    );
    expect(apiErrorMessage(new AxiosError('Network Error', 'ERR_NETWORK', noBase), 'Failed')).toBe(
      'The dashboard was built without NEXT_PUBLIC_API_URL, so it cannot reach the API. Set it and rebuild.',
    );
  });

  it('falls back only when there is nothing better', () => {
    expect(apiErrorMessage(new Error('boom'), 'Failed to create account.')).toBe('Failed to create account.');
    expect(apiFieldErrors(new Error('boom'))).toEqual({});
  });
});
