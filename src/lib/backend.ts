import { auth } from './firebase';

export function backendUrl(path: string): string {
  const origin = import.meta.env.VITE_API_URL || (import.meta.env.DEV ? 'http://localhost:3000' : '');
  if (!origin) throw new Error('Set VITE_API_URL to the Railway public URL and redeploy.');
  return new URL(path, origin).toString();
}

export async function apiFetch(path: string, init: RequestInit = {}): Promise<Response> {
  const headers = new Headers(init.headers);
  const token = await auth.currentUser?.getIdToken();
  if (token) headers.set('X-Firebase-ID-Token', token);
  return fetch(backendUrl(path), { ...init, headers });
}
