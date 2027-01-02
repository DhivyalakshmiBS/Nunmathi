// Thin fetch wrapper for the NUNMATHI REST API.
let csrfToken = null;
let onUnauthorized = null;

export function setCsrf(token) {
  csrfToken = token || null;
}

export function getCsrf() {
  return csrfToken;
}

export function setOnUnauthorized(handler) {
  onUnauthorized = handler;
}

export class ApiError extends Error {
  constructor(message, code = 'error', status = 0, details = null) {
    super(message);
    this.name = 'ApiError';
    this.code = code;
    this.status = status;
    this.details = details;
  }
}

function errorFrom(data, status) {
  const err = data && data.error ? data.error : {};
  return new ApiError(err.message || 'Something went wrong. Please try again.', err.code || 'error', status, err.details || null);
}

/**
 * Perform an API request. `path` is relative to /api (e.g. "/auth/login").
 * Options: method, body (JSON-serialisable), form (FormData), raw (return Response), signal.
 */
export async function api(path, { method = 'GET', body, form, raw = false, signal } = {}) {
  const headers = {};
  const opts = { method, credentials: 'same-origin', headers, signal };
  if (form !== undefined) {
    opts.body = form;
  } else if (body !== undefined) {
    headers['Content-Type'] = 'application/json';
    opts.body = JSON.stringify(body);
  }
  if (!['GET', 'HEAD'].includes(method) && csrfToken) headers['X-CSRF-Token'] = csrfToken;

  let res;
  try {
    res = await fetch('/api' + path, opts);
  } catch (e) {
    if (e && e.name === 'AbortError') throw e;
    throw new ApiError('Could not reach the NUNMATHI server. Check your connection and try again.', 'network_error', 0);
  }

  if (raw) {
    if (!res.ok) {
      const data = await res.json().catch(() => null);
      throw errorFrom(data, res.status);
    }
    return res;
  }

  const data = await res.json().catch(() => ({}));
  if (!res.ok) {
    const err = errorFrom(data, res.status);
    const isAuthCall = path.startsWith('/auth/login') || path.startsWith('/auth/register') || path.startsWith('/auth/me');
    if (res.status === 401 && err.code === 'unauthenticated' && !isAuthCall && onUnauthorized) {
      onUnauthorized();
    }
    throw err;
  }
  return data;
}

function filenameFromDisposition(header, fallback) {
  if (!header) return fallback;
  const utf = /filename\*=UTF-8''([^;]+)/i.exec(header);
  if (utf) {
    try { return decodeURIComponent(utf[1]); } catch (e) { /* ignore */ }
  }
  const plain = /filename="?([^";]+)"?/i.exec(header);
  return plain ? plain[1] : fallback;
}

/** Download a protected file endpoint and save it through the browser. */
export async function apiDownload(path, fallbackName = 'download') {
  const res = await api(path, { raw: true });
  const blob = await res.blob();
  const filename = filenameFromDisposition(res.headers.get('Content-Disposition'), fallbackName);
  triggerDownload(blob, filename);
  return filename;
}

export function triggerDownload(blob, filename) {
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = filename;
  document.body.appendChild(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 4000);
}
