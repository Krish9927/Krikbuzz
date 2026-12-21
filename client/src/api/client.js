import { API_BASE } from '../config.js';

/** An API failure. `status` is 0 when the server could not be reached. */
export class ApiError extends Error {
  constructor({ status, code, message, details, retryAfter }) {
    super(message);
    this.status = status;
    this.code = code;
    this.details = details;
    this.retryAfter = retryAfter;
  }
}

/** fetch wrapper: JSON in and out, the server's { error } shape turned into ApiError. */
export async function api(path, { method = 'GET', body, token, signal } = {}) {
  let res;
  try {
    res = await fetch(`${API_BASE}${path}`, {
      method,
      signal,
      headers: {
        ...(body !== undefined && { 'Content-Type': 'application/json' }),
        ...(token && { Authorization: `Bearer ${token}` }),
      },
      body: body === undefined ? undefined : JSON.stringify(body),
    });
  } catch (err) {
    if (err.name === 'AbortError') throw err;
    throw new ApiError({
      status: 0,
      code: 'NETWORK',
      message: "Can't reach the server. Check your connection.",
    });
  }

  const data = await res.json().catch(() => null);
  if (!res.ok) {
    const e = data?.error ?? {};
    throw new ApiError({
      status: res.status,
      code: e.code ?? 'HTTP_ERROR',
      message: e.message ?? `Request failed (${res.status})`,
      details: e.details,
      retryAfter: Number(res.headers.get('Retry-After')) || undefined,
    });
  }
  return data;
}
