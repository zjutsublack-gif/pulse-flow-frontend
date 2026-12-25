import {
  collection,
  doc,
  getDoc,
  getDocs,
  setDoc,
  updateDoc,
  deleteDoc,
  query,
  where,
  limit,
  startAfter,
  writeBatch,
  serverTimestamp,
  type Query,
  type QuerySnapshot,
  type QueryDocumentSnapshot,
  type DocumentData,
  db,
} from './workspaceStorage';
import {
  deleteCachedList,
  getCachedListsForUser,
  saveCachedList,
} from './leadCache.ts';
import type {
  Campaign,
  Conversation,
  ConversationMessage,
  Lead,
  LeadList,
  OutreachLog,
  Pipeline,
  SenderAccount,
  WorkspaceSettings,
} from '../types/index.ts';

let idSeq = 0;

export function makeId(prefix = 'id'): string {
  idSeq = (idSeq + 1) % 1000000;
  const rand = Math.random().toString(36).slice(2, 7);
  return `${prefix}_${Date.now()}_${idSeq}_${rand}`.replace(/[^a-zA-Z0-9_-]/g, '');
}

function getMillis(ts: any): number {
  if (!ts) return 0;
  if (typeof ts.toMillis === 'function') return ts.toMillis();
  if (typeof ts.seconds === 'number') return ts.seconds * 1000;
  return 0;
}

function sortByCreatedDesc<T extends { createdAt?: any }>(items: T[]): T[] {
  return [...items].sort((a, b) => getMillis(b.createdAt) - getMillis(a.createdAt));
}

function sortByCreatedAsc<T extends { createdAt?: any }>(items: T[]): T[] {
  return [...items].sort((a, b) => getMillis(a.createdAt) - getMillis(b.createdAt));
}

function sortByUpdatedDesc<T extends { updatedAt?: any; createdAt?: any }>(items: T[]): T[] {
  return [...items].sort(
    (a, b) =>
      (getMillis(b.updatedAt) || getMillis(b.createdAt)) -
      (getMillis(a.updatedAt) || getMillis(a.createdAt))
  );
}

/**
 * Workspace storage error surface. All data lives in PostgreSQL now, so
 * errors are plain backend errors — log them with the record path and rethrow
 * a readable message. (This replaces the old Firestore quota/error helper;
 * there is no Firestore quota anymore.)
 */
function handleStorageError(error: unknown, path: string): never {
  const message = error instanceof Error ? error.message : String(error || 'Unknown storage error');
  console.error(`Workspace storage error (${path}):`, message);
  throw new Error(message);
}

// --- Users & Workspace Settings ---
export async function ensureUserAndSettings(params: {
  uid: string;
  email: string;
  displayName: string;
  photoURL: string;
}): Promise<WorkspaceSettings> {
  const userRef = doc(db, 'users', params.uid);
  try {
    const userSnap = await getDoc(userRef);
    if (!userSnap.exists()) {
      await setDoc(userRef, {
        uid: params.uid,
        email: params.email.slice(0, 256),
        displayName: (params.displayName || params.email).slice(0, 128),
        photoURL: (params.photoURL || '').slice(0, 1024),
        createdAt: serverTimestamp(),
        updatedAt: serverTimestamp(),
      });
    }
  } catch (err) {
    handleStorageError(err, `users/${params.uid}`);
  }

  const settingsRef = doc(db, 'workspaceSettings', params.uid);
  let snap;
  try {
    snap = await getDoc(settingsRef);
  } catch (err) {
    handleStorageError(err, `workspaceSettings/${params.uid}`);
  }

  if (snap.exists()) {
    return snap.data() as WorkspaceSettings;
  }

  const defaults: WorkspaceSettings = {
    ownerId: params.uid,
    waDailyCap: 45,
    gmailDailyCap: 50,
    delayMinSec: 45,
    delayMaxSec: 180,
    stickySenderEnabled: true,
    quietHoursEnabled: false,
    quietStartHour: 21,
    quietEndHour: 8,
    rotationStrategy: 'ROUND_ROBIN',
    customTags: [
      { name: 'High Priority', color: '#5B5CE6' },
      { name: 'Callback Requested', color: '#F59E0B' },
      { name: 'Web Redesign Pitch', color: '#EC4899' },
    ],
    autoTagRules: [
      {
        id: 'rule_no_website',
        field: 'websiteClean',
        operator: 'empty',
        value: '',
        tagName: 'No Website',
        enabled: true,
      },
      {
        id: 'rule_top_rated',
        field: 'rating',
        operator: 'gte',
        value: '4.8',
        tagName: 'Top Rated (4.8+)',
        enabled: true,
      },
    ],
  };

  try {
    await setDoc(settingsRef, {
      ...defaults,
      createdAt: serverTimestamp(),
      updatedAt: serverTimestamp(),
    });
    return defaults;
  } catch (err) {
    handleStorageError(err, `workspaceSettings/${params.uid}`);
  }
}

export async function updateWorkspaceSettings(
  uid: string,
  patch: Partial<WorkspaceSettings>
): Promise<void> {
  const ref = doc(db, 'workspaceSettings', uid);
  try {
    await updateDoc(ref, {
      ...patch,
      updatedAt: serverTimestamp(),
    });
  } catch (err) {
    handleStorageError(err, `workspaceSettings/${uid}`);
  }
}

// --- Lead Lists ---
export async function listLeadLists(uid: string): Promise<LeadList[]> {
  try {
    const q = query(
      collection(db, 'leadLists'),
      where('ownerId', '==', uid),
      limit(200)
    );
    const snap = await getDocs(q);
    return sortByCreatedDesc(snap.docs.map((d) => d.data() as LeadList));
  } catch (err) {
    handleStorageError(err, 'leadLists');
  }
}

export function getListUpdatedMs(list: LeadList): number {
  return getMillis(list.updatedAt) || getMillis(list.createdAt);
}

export async function createLeadListWithLeads(params: {
  uid: string;
  listMeta: Omit<LeadList, 'id' | 'ownerId' | 'createdAt' | 'updatedAt'>;
  leads: Array<Omit<Lead, 'id' | 'ownerId' | 'listId' | 'createdAt' | 'updatedAt'>>;
  onProgress?: (saved: number, total: number) => void;
  onListCreated?: (listId: string) => void;
  signal?: AbortSignal;
}): Promise<{ list: LeadList; leads: Lead[] }> {
  if (params.signal?.aborted) {
    throw new DOMException('Upload cancelled', 'AbortError');
  }

  const listId = makeId('list');
  const listDoc: LeadList = {
    id: listId,
    ownerId: params.uid,
    ...params.listMeta,
    name: params.listMeta.name.slice(0, 200),
    fileName: params.listMeta.fileName.slice(0, 256),
  };

  try {
    await setDoc(doc(db, 'leadLists', listId), {
      ...listDoc,
      createdAt: serverTimestamp(),
      updatedAt: serverTimestamp(),
    });
    params.onListCreated?.(listId);
  } catch (err) {
    handleStorageError(err, `leadLists/${listId}`);
  }

  if (params.signal?.aborted) {
    throw new DOMException('Upload cancelled', 'AbortError');
  }

  const prepared: Lead[] = params.leads.map((lead) => ({
    id: makeId('lead'),
    ownerId: params.uid,
    listId,
    googlePlaceId: String(lead.googlePlaceId || '').slice(0, 256),
    businessName: String(lead.businessName || 'Unnamed Business').slice(0, 300),
    keywordSource: String(lead.keywordSource || '').slice(0, 200),
    category: String(lead.category || '').slice(0, 200),
    businessStatus: String(lead.businessStatus || 'Status Unknown').slice(0, 64),
    yearsInBusiness: String(lead.yearsInBusiness || '').slice(0, 64),
    rating: Math.min(5, Math.max(0, Number.isFinite(Number(lead.rating)) ? Number(lead.rating) : 0)),
    reviewCount: Math.max(0, Math.round(Number.isFinite(Number(lead.reviewCount)) ? Number(lead.reviewCount) : 0)),
    reviewHighlight: String(lead.reviewHighlight || '').slice(0, 2000),
    serviceHighlights: String(lead.serviceHighlights || '').slice(0, 1000),
    phoneE164: String(lead.phoneE164 || '').slice(0, 40),
    emailPrimary: String(lead.emailPrimary || '').slice(0, 256),
    emailSecondary: String(lead.emailSecondary || '').slice(0, 256),
    websiteClean: String(lead.websiteClean || '').slice(0, 512),
    completeAddress: String(lead.completeAddress || '').slice(0, 512),
    city: String(lead.city || '').slice(0, 128),
    state: String(lead.state || '').slice(0, 128),
    country: String(lead.country || '').slice(0, 128),
    googleMapsUrl: String(lead.googleMapsUrl || '').slice(0, 1024),
    pipelineState: lead.pipelineState || 'NEW_LEAD',
    tags: (lead.tags || []).filter((t): t is string => typeof t === 'string').slice(0, 20),
    doNotContact: Boolean(lead.doNotContact),
    previouslyContacted: Boolean(lead.previouslyContacted),
    stickyWhatsappAccountId: String(lead.stickyWhatsappAccountId || '').slice(0, 128),
    stickyGmailAccountId: String(lead.stickyGmailAccountId || '').slice(0, 128),
    dealValue: Math.max(0, Number.isFinite(Number(lead.dealValue)) ? Number(lead.dealValue) : 0),
    notes: String(lead.notes || '').slice(0, 4000),
  }));

  // PostgreSQL storage: one row per lead, inserted in batches of 500.
  // (The old Firestore path packed leads into 100-lead `leadChunks` documents;
  // that code was removed when storage moved to Postgres-only.)
  let saved = 0;
  const batchSize = 500;
  while (saved < prepared.length) {
    if (params.signal?.aborted) throw new DOMException('Upload cancelled', 'AbortError');
    const rows = prepared.slice(saved, saved + batchSize);
    const batch = writeBatch(db);
    for (const lead of rows) {
      batch.set(doc(db, 'leads', lead.id), {
        ...lead,
        createdAt: serverTimestamp(),
        updatedAt: serverTimestamp(),
      });
    }
    await batch.commit();
    saved += rows.length;
    params.onProgress?.(saved, prepared.length);
  }
  return { list: listDoc, leads: prepared };
}

export async function deleteLeadListAndLeads(uid: string, listId: string): Promise<void> {
  try {
    // Delete this list's individual lead rows (PostgreSQL storage).
    let hasMoreLegacy = true;
    while (hasMoreLegacy) {
      const q = query(
        collection(db, 'leads'),
        where('ownerId', '==', uid),
        where('listId', '==', listId),
        limit(1500)
      );
      const snap = await getDocs(q);
      if (snap.empty) {
        hasMoreLegacy = false;
        break;
      }
      const batchPromises: Promise<void>[] = [];
      for (let i = 0; i < snap.docs.length; i += 500) {
        const slice = snap.docs.slice(i, i + 500);
        const batch = writeBatch(db);
        slice.forEach((d) => batch.delete(d.ref));
        batchPromises.push(batch.commit());
      }
      await Promise.all(batchPromises);
      if (snap.size < 1500) hasMoreLegacy = false;
    }

    await deleteDoc(doc(db, 'leadLists', listId));
  } catch (err) {
    handleStorageError(err, `leadLists/${listId}`);
  }
}

export async function deleteLeadsBatch(params: {
  listId: string;
  leadIds: string[];
  nextEligibleCount?: number;
}): Promise<void> {
  if (params.leadIds.length === 0) return;
  try {
    // PostgreSQL storage: leads are individual rows — delete them directly.
    const batchPromises: Promise<void>[] = [];
    for (let i = 0; i < params.leadIds.length; i += 500) {
      const slice = params.leadIds.slice(i, i + 500);
      const batch = writeBatch(db);
      slice.forEach((leadId) => batch.delete(doc(db, 'leads', leadId)));
      batchPromises.push(batch.commit());
    }
    await Promise.all(batchPromises);

    if (typeof params.nextEligibleCount === 'number') {
      await updateDoc(doc(db, 'leadLists', params.listId), {
        eligibleCount: Math.max(0, params.nextEligibleCount),
        updatedAt: serverTimestamp(),
      });
    }
  } catch (err) {
    handleStorageError(err, 'leads');
  }
}

// --- Leads (Paginated 500 per page per list) ---
export const LEADS_PAGE_SIZE = 500;

export async function fetchLeadsByListPage(params: {
  uid: string;
  listId: string;
  cursor?: QueryDocumentSnapshot<DocumentData> | null;
  pageSize?: number;
}): Promise<{
  leads: Lead[];
  lastDoc: QueryDocumentSnapshot<DocumentData> | null;
  hasMore: boolean;
}> {
  const size = params.pageSize ?? LEADS_PAGE_SIZE;
  try {
    // PostgreSQL storage: leads are individual rows in the `leads` collection.
    const constraints = [
      where('ownerId', '==', params.uid),
      where('listId', '==', params.listId),
      ...(params.cursor ? [startAfter(params.cursor)] : []),
      limit(size),
    ];
    const q = query(collection(db, 'leads'), ...constraints);
    const snap = await getDocs(q);
    return {
      leads: snap.docs.map((d) => d.data() as Lead),
      lastDoc: snap.docs.length > 0 ? snap.docs[snap.docs.length - 1] : null,
      hasMore: snap.docs.length === size,
    };
  } catch (err) {
    handleStorageError(err, 'leads');
  }
}

export async function fetchWorkspaceLeadsSample(uid: string, maxCount = 500): Promise<Lead[]> {
  try {
    // PostgreSQL storage: query individual lead rows directly.
    const q = query(
      collection(db, 'leads'),
      where('ownerId', '==', uid),
      limit(maxCount)
    );
    const snap = await getDocs(q);
    return sortByUpdatedDesc(snap.docs.map((d) => d.data() as Lead));
  } catch (err) {
    handleStorageError(err, 'leads');
  }
}

export async function fetchAllWorkspaceLeads(params: {
  uid: string;
  lists: LeadList[];
  onProgress?: (leadsSoFar: Lead[], loadedCount: number, totalExpected: number) => void;
}): Promise<{ leads: Lead[] }> {
  const { uid, lists, onProgress } = params;
  const totalExpected = lists.reduce((sum, l) => sum + (l.eligibleCount || 0), 0);

  if (lists.length === 0) {
    return { leads: [] };
  }

  const cachedByList = await getCachedListsForUser(uid);
  const validListIds = new Set(lists.map((l) => l.id));

  // Prune deleted lists from cache
  for (const cachedListId of cachedByList.keys()) {
    if (!validListIds.has(cachedListId)) {
      void deleteCachedList(uid, cachedListId);
    }
  }

  const leadsByList = new Map<string, Lead[]>();
  const uncachedListIds = new Set<string>();

  for (const list of lists) {
    const cached = cachedByList.get(list.id);
    const listUpdatedMs = getListUpdatedMs(list);
    const isCacheValid =
      cached &&
      cached.eligibleCount === list.eligibleCount &&
      (list.eligibleCount === 0 || cached.leads.length === list.eligibleCount) &&
      (listUpdatedMs === 0 || cached.updatedAtMs >= listUpdatedMs);

    if (isCacheValid && cached) {
      leadsByList.set(list.id, cached.leads);
    } else if ((list.eligibleCount || 0) > 0) {
      uncachedListIds.add(list.id);
    } else {
      leadsByList.set(list.id, []);
    }
  }

  const combineOrdered = (): Lead[] => {
    const out: Lead[] = [];
    for (const list of lists) {
      const arr = leadsByList.get(list.id);
      if (arr && arr.length > 0) out.push(...arr);
    }
    return out;
  };

  if (uncachedListIds.size === 0) {
    const all = combineOrdered();
    onProgress?.(all, all.length, totalExpected);
    return { leads: all };
  }

  // Emit cached leads immediately before network fetch
  const initialCombined = combineOrdered();
  if (initialCombined.length > 0) {
    onProgress?.(initialCombined, initialCombined.length, totalExpected);
  }

  // PostgreSQL storage: load each uncached list's individual lead rows.
  const queuedLists = lists.filter((list) => uncachedListIds.has(list.id));
  let next = 0;
  async function loadLists() {
    while (next < queuedLists.length) {
      const list = queuedLists[next++];
      const loaded: Lead[] = [];
      let cursor: QueryDocumentSnapshot<DocumentData> | undefined;
      for (;;) {
        const page = await getDocs(query(
          collection(db, 'leads'), where('ownerId', '==', uid), where('listId', '==', list.id),
          ...(cursor ? [startAfter(cursor)] : []), limit(1000),
        ));
        for (const row of page.docs) loaded.push(row.data() as Lead);
        if (page.docs.length < 1000) break;
        cursor = page.docs.at(-1);
      }
      leadsByList.set(list.id, loaded);
      const combined = combineOrdered();
      onProgress?.(combined, combined.length, totalExpected);
      void saveCachedList({
        uid, listId: list.id, eligibleCount: list.eligibleCount,
        updatedAtMs: getListUpdatedMs(list), leads: loaded,
      });
    }
  }
  await Promise.all(Array.from({ length: Math.min(3, queuedLists.length) }, loadLists));
  return { leads: combineOrdered() };
}

export async function updateLeadFields(
  leadId: string,
  patch: Partial<
    Pick<
      Lead,
      | 'pipelineState'
      | 'tags'
      | 'doNotContact'
      | 'previouslyContacted'
      | 'stickyWhatsappAccountId'
      | 'stickyGmailAccountId'
      | 'dealValue'
      | 'notes'
    >
  >
): Promise<void> {
  try {
    // PostgreSQL storage: leads are individual rows, so a field update is a
    // single-row write.
    await updateDoc(doc(db, 'leads', leadId), {
      ...patch,
      ...(patch.tags ? { tags: patch.tags.slice(0, 20) } : {}),
      updatedAt: serverTimestamp(),
    });
  } catch (err) {
    handleStorageError(err, `leads/${leadId}`);
  }
}

// --- Sender Accounts (WhatsApp + Gmail, stored in PostgreSQL) ---
export async function listSenderAccounts(uid: string): Promise<SenderAccount[]> {
  try {
    const q = query(
      collection(db, 'senderAccounts'),
      where('ownerId', '==', uid),
      limit(100)
    );
    const snap = await getDocs(q);
    return sortByCreatedDesc(snap.docs.map((d) => d.data() as SenderAccount));
  } catch (err) {
    handleStorageError(err, 'senderAccounts');
  }
}

export async function createSenderAccount(
  uid: string,
  input: Omit<SenderAccount, 'id' | 'ownerId' | 'createdAt' | 'updatedAt'>
): Promise<SenderAccount> {
  const id = makeId('acct');
  const account: SenderAccount = {
    id,
    ownerId: uid,
    ...input,
  };
  try {
    await setDoc(doc(db, 'senderAccounts', id), {
      ...account,
      createdAt: serverTimestamp(),
      updatedAt: serverTimestamp(),
    });
    return account;
  } catch (err) {
    handleStorageError(err, `senderAccounts/${id}`);
  }
}

export async function updateSenderAccount(
  accountId: string,
  patch: Partial<
    Pick<
      SenderAccount,
      | 'identifier'
      | 'displayName'
      | 'photoUrl'
      | 'status'
      | 'dailyLimit'
      | 'sentToday'
      | 'warmupEnabled'
      | 'warmupDay'
      | 'isActive'
      | 'sessionId'
      | 'lastSentAt'
    >
  >
): Promise<void> {
  try {
    await updateDoc(doc(db, 'senderAccounts', accountId), {
      ...patch,
      updatedAt: serverTimestamp(),
    });
  } catch (err) {
    handleStorageError(err, `senderAccounts/${accountId}`);
  }
}

export async function deleteSenderAccount(accountId: string): Promise<void> {
  try {
    await deleteDoc(doc(db, 'senderAccounts', accountId));
  } catch (err) {
    handleStorageError(err, `senderAccounts/${accountId}`);
  }
}

// --- Campaigns ---
export async function listCampaigns(uid: string): Promise<Campaign[]> {
  try {
    const q = query(
      collection(db, 'campaigns'),
      where('ownerId', '==', uid),
      limit(200)
    );
    const snap = await getDocs(q);
    return sortByCreatedDesc(snap.docs.map((d) => d.data() as Campaign));
  } catch (err) {
    handleStorageError(err, 'campaigns');
  }
}

export async function createCampaign(
  uid: string,
  input: Omit<Campaign, 'id' | 'ownerId' | 'createdAt' | 'updatedAt'>
): Promise<Campaign> {
  const id = makeId('camp');
  const docData: Campaign = {
    id,
    ownerId: uid,
    ...input,
    selectedAccountIds: input.selectedAccountIds.slice(0, 50),
  };
  try {
    await setDoc(doc(db, 'campaigns', id), {
      ...docData,
      createdAt: serverTimestamp(),
      updatedAt: serverTimestamp(),
    });
    return docData;
  } catch (err) {
    handleStorageError(err, `campaigns/${id}`);
  }
}

export async function updateCampaign(
  campaignId: string,
  patch: Partial<Pick<Campaign, 'status' | 'sentCount' | 'replyCount' | 'interestedCount'>>
): Promise<void> {
  try {
    await updateDoc(doc(db, 'campaigns', campaignId), {
      ...patch,
      updatedAt: serverTimestamp(),
    });
  } catch (err) {
    handleStorageError(err, `campaigns/${campaignId}`);
  }
}

// --- Automations / Make.com Pipelines ---
export async function listPipelines(uid: string): Promise<Pipeline[]> {
  try {
    const q = query(
      collection(db, 'pipelines'),
      where('ownerId', '==', uid),
      limit(50)
    );
    const snap = await getDocs(q);
    return sortByCreatedDesc(snap.docs.map((d) => d.data() as Pipeline));
  } catch (err) {
    handleStorageError(err, 'pipelines');
  }
}

export async function createPipeline(
  uid: string,
  input: Omit<Pipeline, 'id' | 'ownerId' | 'createdAt' | 'updatedAt'>
): Promise<Pipeline> {
  const id = makeId('pipe');
  const docData: Pipeline = {
    id,
    ownerId: uid,
    ...input,
  };
  try {
    await setDoc(doc(db, 'pipelines', id), {
      ...docData,
      createdAt: serverTimestamp(),
      updatedAt: serverTimestamp(),
    });
    return docData;
  } catch (err) {
    handleStorageError(err, `pipelines/${id}`);
  }
}

export async function updatePipeline(
  pipelineId: string,
  patch: Partial<Omit<Pipeline, 'id' | 'ownerId' | 'createdAt' | 'updatedAt'>>
): Promise<void> {
  try {
    await updateDoc(doc(db, 'pipelines', pipelineId), {
      ...patch,
      updatedAt: serverTimestamp(),
    });
  } catch (err) {
    handleStorageError(err, `pipelines/${pipelineId}`);
  }
}

export async function deletePipeline(pipelineId: string): Promise<void> {
  try {
    await deleteDoc(doc(db, 'pipelines', pipelineId));
  } catch (err) {
    handleStorageError(err, `pipelines/${pipelineId}`);
  }
}

// --- Permanent OutreachLog Exclusion Ledger ---
export async function listOutreachLogs(uid: string, maxRows = 5000): Promise<OutreachLog[]> {
  try {
    const q = query(
      collection(db, 'outreachLogs'),
      where('ownerId', '==', uid),
      limit(maxRows)
    );
    const snap = await getDocs(q);
    return sortByCreatedDesc(snap.docs.map((d) => d.data() as OutreachLog));
  } catch (err) {
    handleStorageError(err, 'outreachLogs');
  }
}

export async function createOutreachLog(
  uid: string,
  input: Omit<OutreachLog, 'id' | 'ownerId' | 'createdAt' | 'updatedAt'>
): Promise<OutreachLog> {
  const id = makeId('log');
  const log: OutreachLog = {
    id,
    ownerId: uid,
    ...input,
  };
  try {
    await setDoc(doc(db, 'outreachLogs', id), {
      ...log,
      createdAt: serverTimestamp(),
      updatedAt: serverTimestamp(),
    });
    return log;
  } catch (err) {
    handleStorageError(err, `outreachLogs/${id}`);
  }
}

// --- Unified Inbox Conversations & Messages ---
export async function listConversations(uid: string): Promise<Conversation[]> {
  try {
    const q = query(
      collection(db, 'conversations'),
      where('ownerId', '==', uid),
      limit(500)
    );
    const snap = await getDocs(q);
    return sortByUpdatedDesc(snap.docs.map((d) => d.data() as Conversation));
  } catch (err) {
    handleStorageError(err, 'conversations');
  }
}

export async function upsertConversation(
  uid: string,
  convId: string,
  data: Omit<Conversation, 'id' | 'ownerId' | 'createdAt' | 'updatedAt'>,
  isExisting: boolean
): Promise<Conversation> {
  const full: Conversation = {
    id: convId,
    ownerId: uid,
    ...data,
  };
  try {
    if (isExisting) {
      await updateDoc(doc(db, 'conversations', convId), {
        lastMessagePreview: data.lastMessagePreview.slice(0, 500),
        unreadCount: data.unreadCount,
        pipelineState: data.pipelineState,
        leadTags: data.leadTags.slice(0, 20),
        threadId: data.threadId,
        updatedAt: serverTimestamp(),
      });
    } else {
      await setDoc(doc(db, 'conversations', convId), {
        ...full,
        lastMessagePreview: full.lastMessagePreview.slice(0, 500),
        leadTags: full.leadTags.slice(0, 20),
        createdAt: serverTimestamp(),
        updatedAt: serverTimestamp(),
      });
    }
    return full;
  } catch (err) {
    handleStorageError(err, `conversations/${convId}`);
  }
}

export async function listConversationMessages(
  uid: string,
  convId: string
): Promise<ConversationMessage[]> {
  try {
    const q = query(
      collection(db, 'conversations', convId, 'messages'),
      where('ownerId', '==', uid),
      limit(200)
    );
    const snap = await getDocs(q);
    return sortByCreatedAsc(snap.docs.map((d) => d.data() as ConversationMessage));
  } catch (err) {
    handleStorageError(err, `conversations/${convId}/messages`);
  }
}

export async function addConversationMessage(
  uid: string,
  convId: string,
  input: Omit<ConversationMessage, 'id' | 'ownerId' | 'conversationId' | 'createdAt' | 'updatedAt'>
): Promise<ConversationMessage> {
  const id = makeId('msg');
  const msg: ConversationMessage = {
    id,
    ownerId: uid,
    conversationId: convId,
    ...input,
  };
  try {
    await setDoc(doc(db, 'conversations', convId, 'messages', id), {
      ...msg,
      body: msg.body.slice(0, 16000),
      createdAt: serverTimestamp(),
      updatedAt: serverTimestamp(),
    });
    return msg;
  } catch (err) {
    handleStorageError(err, `conversations/${convId}/messages/${id}`);
  }
}
