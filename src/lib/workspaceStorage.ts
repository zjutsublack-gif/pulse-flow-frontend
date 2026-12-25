import * as firestore from 'firebase/firestore';
import { apiFetch } from './backend';

/**
 * Workspace storage is PostgreSQL-only.
 *
 * This module exposes a small Firestore-shaped API (`collection`, `doc`,
 * `getDocs`, `setDoc`, ...) but every call is forwarded to the backend's
 * `/api/workspace/*` endpoints, which persist to PostgreSQL. There is no
 * Firestore fallback: Firebase is used for authentication only. The old
 * `VITE_WORKSPACE_STORAGE` switch and the real-Firestore branch were removed
 * so workspace data can never silently land in Firestore again.
 */
export const usesPostgres = true;

type Ref = { path: string; id: string };
type Filter = { field: string; value: unknown } | { limit: number } | { after: string };
type Selection = Ref & { filters?: Filter[] };
type Write = { kind: 'set' | 'update' | 'delete'; collection: string; id: string; data?: object; merge?: boolean };

function ref(_db: unknown, ...segments: string[]): Ref {
  return { path: segments.join('/'), id: segments[segments.length - 1] };
}

function recordPath(reference: Ref) {
  return { collection: reference.path.slice(0, -(reference.id.length + 1)), id: reference.id };
}

async function request<T>(action: 'read' | 'write', body: unknown): Promise<T> {
  const response = await apiFetch(`/api/workspace/${action}`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(body),
  });
  if (!response.ok) {
    const detail = await response.json().catch(() => ({}));
    throw new Error(detail.error || `Workspace request failed (${response.status})`);
  }
  return response.json() as Promise<T>;
}

function snapshot(reference: Ref, data?: firestore.DocumentData) {
  return { id: reference.id, ref: reference, exists: () => data !== undefined, data: () => data };
}

const postgres = {
  collection: ref,
  doc: ref,
  query: (reference: Ref, ...filters: Filter[]): Selection => ({ ...reference, filters }),
  where: (field: string, _operator: '==', value: unknown): Filter => ({ field, value }),
  limit: (limit: number): Filter => ({ limit }),
  startAfter: (cursor: { id: string }): Filter => ({ after: cursor.id }),
  serverTimestamp: () => ({ seconds: Date.now() / 1000 }),
  async getDoc(reference: Ref) {
    const rows = await request<Array<{ data: firestore.DocumentData }>>('read', recordPath(reference));
    return snapshot(reference, rows[0]?.data);
  },
  async getDocs(selection: Selection) {
    const filters: Record<string, unknown> = {};
    for (const filter of selection.filters ?? []) {
      if ('field' in filter) filters[filter.field] = filter.value;
      else Object.assign(filters, filter);
    }
    const rows = await request<Array<{ id: string; data: firestore.DocumentData }>>('read', {
      collection: selection.path, ...filters,
    });
    return {
      empty: rows.length === 0,
      docs: rows.map(({ id, data }) => snapshot(ref(null, selection.path, id), data)),
    };
  },
  setDoc(reference: Ref, data: object, options?: { merge?: boolean }) {
    return request('write', [{ kind: 'set', ...recordPath(reference), data, merge: options?.merge }]);
  },
  updateDoc(reference: Ref, data: object) {
    return request('write', [{ kind: 'update', ...recordPath(reference), data }]);
  },
  deleteDoc(reference: Ref) {
    return request('write', [{ kind: 'delete', ...recordPath(reference) }]);
  },
  writeBatch() {
    const writes: Write[] = [];
    return {
      set(reference: Ref, data: object) {
        writes.push({ kind: 'set', ...recordPath(reference), data });
      },
      delete(reference: Ref) {
        writes.push({ kind: 'delete', ...recordPath(reference) });
      },
      commit: () => request('write', writes),
    };
  },
};

export const {
  collection, doc, query, where, limit, startAfter, serverTimestamp, getDoc, getDocs,
  setDoc, updateDoc, deleteDoc, writeBatch,
} = postgres as unknown as typeof firestore;
export type { Query, QuerySnapshot, QueryDocumentSnapshot, DocumentData } from 'firebase/firestore';

/**
 * Placeholder passed as the first argument to `doc()`/`collection()`/
 * `writeBatch()` calls. The Postgres shim ignores it (refs are built from
 * path segments only), so this is `null` cast to the Firestore type. It exists
 * purely so existing call sites keep their familiar shape without importing a
 * real Firestore client.
 */
export const db = null as unknown as firestore.Firestore;
