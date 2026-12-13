import { useEffect, useState } from 'react';
import { GoogleAuthProvider, onAuthStateChanged, signInWithPopup, type User } from 'firebase/auth';
import {
  collection, doc, documentId, getDocFromServer, getDocsFromServer,
  limit, orderBy, query, startAfter, where, type QueryDocumentSnapshot,
} from 'firebase/firestore';
import { auth, db } from '../lib/firebase';
import { apiFetch } from '../lib/backend';
import { usesPostgres } from '../lib/workspaceStorage';

const collections = [
  'leadLists', 'leads', 'leadChunks', 'senderAccounts', 'campaigns',
  'pipelines', 'outreachLogs', 'conversations',
];
type Row = { kind: 'set'; collection: string; id: string; data: Record<string, unknown> };

async function workspaceRequest<T>(action: string, data: unknown): Promise<T> {
  const res = await apiFetch(`/api/workspace/${action}`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(data),
  });
  const result = await res.json();
  if (!res.ok) throw new Error(result.error || `Workspace request failed (${res.status})`);
  return result as T;
}

async function* scan(path: string, uid: string) {
  let cursor: QueryDocumentSnapshot | undefined;
  for (;;) {
    const page = await getDocsFromServer(query(
      collection(db, path), where('ownerId', '==', uid), orderBy(documentId()),
      ...(cursor ? [startAfter(cursor)] : []), limit(100),
    ));
    yield* page.docs;
    if (page.size < 100) return;
    cursor = page.docs[page.docs.length - 1];
  }
}

async function fingerprint(data: Record<string, unknown>) {
  const canonical = JSON.stringify(JSON.parse(JSON.stringify(data)), (_key, value) =>
    value && typeof value === 'object' && !Array.isArray(value)
      ? Object.fromEntries(Object.keys(value).sort().map((key) => [key, value[key]]))
      : value,
  );
  const bytes = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(canonical));
  return Array.from(new Uint8Array(bytes), (byte) => byte.toString(16).padStart(2, '0')).join('');
}

async function copyWorkspace(uid: string, progress: (text: string) => void) {
  await workspaceRequest('counts', {});
  for await (const campaign of scan('campaigns', uid)) {
    if (campaign.data().status === 'LIVE') throw new Error('Pause or stop live campaigns before copying workspace data.');
  }

  const expected = new Map<string, Map<string, string>>();
  let batch: Row[] = [];
  let total = 0;

  async function flush() {
    if (!batch.length) return;
    await workspaceRequest('import', batch);
    total += batch.length;
    progress(`Copied ${total.toLocaleString()} records. Checking the remaining collections…`);
    batch = [];
  }

  async function add(path: string, id: string, data: Record<string, unknown>) {
    const ids = expected.get(path) || new Map<string, string>();
    if (ids.has(id)) return;
    expected.set(path, ids);
    ids.set(id, await fingerprint({ ...data, ownerId: uid }));
    batch.push({ kind: 'set', collection: path, id, data });
    if (batch.length >= 100) await flush();
  }

  for (const path of ['users', 'workspaceSettings']) {
    const record = await getDocFromServer(doc(db, path, uid));
    if (record.exists()) await add(path, uid, record.data());
  }

  for (const path of collections) {
    for await (const record of scan(path, uid)) {
      const data = record.data();
      if (path === 'leadChunks') {
        if (!Array.isArray(data.leads)) throw new Error('A Firestore lead chunk has invalid data.');
        for (const lead of data.leads) await add('leads', lead.id, { ...lead, listId: data.listId });
      } else {
        await add(path, record.id, data);
      }
      if (path === 'conversations') {
        const messages = `conversations/${record.id}/messages`;
        for await (const msg of scan(messages, uid)) await add(messages, msg.id, msg.data());
      }
    }
  }
  await flush();

  const actual = await workspaceRequest<Record<string, number>>('counts', {});
  const paths = new Set([...expected.keys(), ...Object.keys(actual)]);
  for (const path of paths) {
    if ((actual[path] || 0) !== (expected.get(path)?.size || 0)) {
      throw new Error(`Record counts differ for ${path}. Firestore remains active.`);
    }
    let after: string | undefined;
    let read = 0;
    let more = true;
    while (more) {
      const rows = await workspaceRequest<Array<{ id: string; data: Record<string, unknown> }>>('read', { collection: path, after, limit: 100 });
      for (const { id, data } of rows) {
        if (expected.get(path)?.get(id) !== await fingerprint(data)) {
          throw new Error(`Copied data differs for ${path}. Firestore remains active.`);
        }
      }
      read += rows.length;
      more = rows.length === 100;
      after = rows.at(-1)?.id;
    }
    if (read !== (expected.get(path)?.size || 0)) throw new Error(`Record verification failed for ${path}.`);
  }
  return total;
}

export function WorkspaceMigrationPage() {
  const [user, setUser] = useState<User | null>(null);
  const [ready, setReady] = useState(false);
  const [busy, setBusy] = useState(false);
  const [status, setStatus] = useState('');
  const [complete, setComplete] = useState(false);
  useEffect(() => onAuthStateChanged(auth, (current) => {
    setUser(current);
    setReady(true);
  }), []);

  const run = async () => {
    if (!user) return;
    setBusy(true);
    setStatus('Checking access and reading Firestore…');
    try {
      const total = await copyWorkspace(user.uid, setStatus);
      setStatus(`Migration verified. ${total.toLocaleString()} records matched by ID and content. Firestore remains active until cutover.`);
      setComplete(true);
    } catch (error) {
      setStatus(error instanceof Error ? error.message : 'Could not verify the migration.');
    } finally {
      setBusy(false);
    }
  };

  return (
    <main className="mx-auto max-w-xl px-6 py-12 text-zinc-900">
      <h1 className="text-2xl font-bold">Copy workspace to PostgreSQL</h1>
      <p className="my-4 text-sm text-zinc-700">This copies existing records and verifies their IDs and contents. Firestore stays in place. Pause campaigns and close other workspace tabs before starting.</p>
      {usesPostgres ? <p>PostgreSQL is already active.</p> : ready && !user ? (
        <button className="rounded-xl bg-zinc-900 px-4 py-2 text-white"
          onClick={() => void signInWithPopup(auth, new GoogleAuthProvider())
            .catch((error) => setStatus(error.message))}>Sign in as workspace owner</button>
      ) : user ? (
        <button className="rounded-xl bg-zinc-900 px-4 py-2 text-white disabled:opacity-50"
          disabled={busy || complete} onClick={() => void run()}>Copy and verify workspace data</button>
      ) : <p>Checking sign-in…</p>}
      <p className="mt-4 text-sm" role="status">{status}</p>
    </main>
  );
}
