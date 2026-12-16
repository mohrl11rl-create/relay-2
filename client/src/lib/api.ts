/** fetch wrapper. The access token lives only in memory; the refresh token is an httpOnly cookie. */
let accessToken: string | null = null;
let refreshing: Promise<any> | null = null;

export const getToken = () => accessToken;
export const setToken = (t: string | null) => { accessToken = t; };

/** Single-flight refresh, locked across tabs because refresh tokens are single use. */
export function refreshSession(): Promise<any> {
  refreshing ??= (async () => {
    const run = async () => {
      const res = await fetch('/api/auth/refresh', { method: 'POST' });
      if (!res.ok) return null;
      const session = await res.json();
      accessToken = session.accessToken;
      return session;
    };
    return navigator.locks ? navigator.locks.request('relay-refresh', run) : run();
  })().finally(() => { refreshing = null; });
  return refreshing;
}

export async function api<T = any>(path: string, method = 'GET', body?: unknown, retry = true): Promise<T> {
  const form = body instanceof FormData;
  const res = await fetch(`/api${path}`, {
    method,
    headers: {
      ...(accessToken && { authorization: `Bearer ${accessToken}` }),
      ...(body !== undefined && !form && { 'content-type': 'application/json' }),
    },
    body: form ? body : body === undefined ? undefined : JSON.stringify(body),
  });
  if (res.status === 401 && retry && !path.startsWith('/auth/log') && !path.startsWith('/auth/register')) {
    if (await refreshSession()) return api(path, method, body, false);
    location.reload(); // session is gone: back to the login screen
  }
  if (res.status === 204) return undefined as T;
  const data = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error(data.error ?? `Request failed (${res.status})`);
  return data as T;
}
