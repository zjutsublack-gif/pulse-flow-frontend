import { apiFetch, backendUrl } from '../lib/backend';
import React, { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState } from 'react';
import type { User } from 'firebase/auth';
import {
  auth,
  authErrorMessage,
  onAuthStateChanged,
  registerWorkspaceWithEmail,
  sendWorkspacePasswordReset,
  signInWorkspaceWithEmail,
  signInWorkspaceWithGoogle,
  signOutWorkspace,
} from '../lib/firebase.ts';
import {
  ensureUserAndSettings,
  updateWorkspaceSettings,
  listLeadLists,
  fetchAllWorkspaceLeads,
  getListUpdatedMs,
  listSenderAccounts,
  createSenderAccount,
  updateSenderAccount,
  deleteSenderAccount,
  listCampaigns,
  createCampaign,
  updateCampaign,
  listPipelines,
  createPipeline,
  updatePipeline,
  deletePipeline,
  listOutreachLogs,
  createOutreachLog,
  listConversations,
  upsertConversation,
  addConversationMessage,
  listConversationMessages,
  updateLeadFields,
  makeId,
} from '../lib/firestore.ts';
import { deleteCachedList, saveCachedList } from '../lib/leadCache.ts';
import { renderTemplateForLead } from '../utils/spintax.ts';
import { findByPhone, normalizePhoneKey, phoneIndex, phonesMatch } from '../utils/phone.ts';
import type {
  Campaign,
  ChannelType,
  Conversation,
  Lead,
  LeadList,
  OutreachLog,
  Pipeline,
  PipelineState,
  SenderAccount,
  WorkspaceSettings,
} from '../types/index.ts';

export interface WhatsAppLiveSession {
  sessionId: string;
  status: 'INITIALIZING' | 'QR_REQUIRED' | 'CONNECTED' | 'DISCONNECTED' | 'ERROR';
  qrDataUrl: string | null;
  phoneNumber: string | null;
  pushName: string | null;
  errorMessage: string | null;
  updatedAt: string;
}

interface ToastMessage {
  id: string;
  type: 'success' | 'error' | 'info';
  text: string;
}

interface WorkspaceContextValue {
  user: User | null;
  authReady: boolean;
  loadingData: boolean;
  leadsSyncing: boolean;
  settings: WorkspaceSettings | null;
  leadLists: LeadList[];
  leads: Lead[];
  senderAccounts: SenderAccount[];
  campaigns: Campaign[];
  pipelines: Pipeline[];
  outreachLogs: OutreachLog[];
  conversations: Conversation[];
  waSessions: Record<string, WhatsAppLiveSession>;
  wsConnected: boolean;
  whatsappSupported: boolean;
  toasts: ToastMessage[];
  notify: (text: string, type?: 'success' | 'error' | 'info') => void;
  dismissToast: (id: string) => void;
  handleSignIn: () => Promise<void>;
  handleEmailSignIn: (email: string, password: string) => Promise<void>;
  handleEmailSignUp: (email: string, password: string, displayName: string) => Promise<void>;
  handlePasswordReset: (email: string) => Promise<void>;
  isAdmin: boolean;
  handleSignOut: () => Promise<void>;
  refreshWorkspace: () => Promise<void>;
  saveSettings: (patch: Partial<WorkspaceSettings>) => Promise<void>;
  removeSenderAccount: (accountId: string) => Promise<void>;
  toggleSenderActive: (accountId: string, isActive: boolean) => Promise<void>;
  updateSenderDailyLimit: (accountId: string, dailyLimit: number) => Promise<void>;
  startWhatsAppQrSession: (existingAccountId?: string) => Promise<{ sessionId: string; accountId: string }>;
  disconnectWhatsAppSession: (accountId: string, sessionId: string) => Promise<void>;
  changeLeadState: (leadId: string, nextState: PipelineState, dealValue?: number) => Promise<void>;
  updateLeadTagsAndNotes: (leadId: string, patch: { tags?: string[]; notes?: string; doNotContact?: boolean; dealValue?: number }) => Promise<void>;
  sendDirectMessage: (params: {
    lead: Lead;
    channel: ChannelType;
    account: SenderAccount;
    subject?: string;
    body: string;
    campaignId?: string;
    pipelineId?: string;
    threadId?: string;
    skipExclusionCheck?: boolean;
  }) => Promise<{ ok: boolean; skipped?: boolean; error?: string; conversationId?: string }>;
  launchLiveCampaign: (input: {
    name: string;
    channel: ChannelType;
    targetListId: string;
    targetTag: string;
    selectedAccountIds: string[];
    subjectTemplate: string;
    bodyTemplate: string;
    followUpTemplate: string;
    emailsPerHour: number;
    delayMinSec: number;
    delayMaxSec: number;
    /** Contacts matched before exclusion, shown on the campaign card. */
    audienceSize?: number;
    /** Hard stop: how many contacts this campaign may send to. */
    sendLimit?: number;
    eligibleLeads: Lead[];
    excludedCount: number;
  }) => Promise<Campaign>;
  toggleCampaignStatus: (campaign: Campaign) => Promise<void>;
  stopCampaign: (campaign: Campaign) => Promise<void>;
  deleteLiveCampaign: (campaign: Campaign) => Promise<void>;
  savePipeline: (pipeline: Omit<Pipeline, 'id' | 'ownerId' | 'createdAt' | 'updatedAt'>, existingId?: string) => Promise<Pipeline>;
  removePipeline: (pipelineId: string) => Promise<void>;
  syncGmailInboxForAccount: (account: SenderAccount) => Promise<number>;
  registerImportedList: (list: LeadList, importedLeads: Lead[]) => void;
  removeLeadListFromState: (listId: string) => void;
  removeLeadsFromState: (listId: string, leadIds: string[], nextEligibleCount: number) => void;
  contactedIdentifiersSet: Set<string>;
}

const WorkspaceContext = createContext<WorkspaceContextValue | null>(null);

function sentOnCurrentDay(account: SenderAccount): number {
  return account.lastSentAt && account.lastSentAt.slice(0, 10) !== new Date().toISOString().slice(0, 10)
    ? 0 : account.sentToday;
}

export function WorkspaceProvider({ children }: { children: React.ReactNode }) {
  const [user, setUser] = useState<User | null>(null);
  const [authReady, setAuthReady] = useState(false);
  const [isAdmin, setIsAdmin] = useState(false);
  const [loadingData, setLoadingData] = useState(false);
  const [leadsSyncing, setLeadsSyncing] = useState(false);

  const [settings, setSettings] = useState<WorkspaceSettings | null>(null);
  const [leadLists, setLeadLists] = useState<LeadList[]>([]);
  const [leads, setLeads] = useState<Lead[]>([]);
  const [senderAccounts, setSenderAccounts] = useState<SenderAccount[]>([]);
  const [campaigns, setCampaigns] = useState<Campaign[]>([]);
  const [pipelines, setPipelines] = useState<Pipeline[]>([]);
  const [outreachLogs, setOutreachLogs] = useState<OutreachLog[]>([]);
  const [conversations, setConversations] = useState<Conversation[]>([]);

  const [waSessions, setWaSessions] = useState<Record<string, WhatsAppLiveSession>>({});
  const [wsConnected, setWsConnected] = useState(false);
  const [whatsappSupported, setWhatsappSupported] = useState(true);
  const [toasts, setToasts] = useState<ToastMessage[]>([]);

  const leadsRef = useRef<Lead[]>([]);
  leadsRef.current = leads;
  const leadListsRef = useRef<LeadList[]>([]);
  leadListsRef.current = leadLists;
  const senderAccountsRef = useRef<SenderAccount[]>([]);
  senderAccountsRef.current = senderAccounts;
  const conversationsRef = useRef<Conversation[]>([]);
  conversationsRef.current = conversations;

  const rotationIndexRef = useRef<Record<ChannelType, number>>({ WHATSAPP: 0, GMAIL: 0 });
  const whatsappAccountReadyAt = useRef(new Map<string, number>());
  const deletedCampaignIds = useRef(new Set<string>());
  const busyCampaignAccountsRef = useRef(new Set<string>());
  const campaignRunsRef = useRef(new Map<string, {
    paused: boolean;
    processing: boolean;
    schedule: (delay: number) => void;
  }>());
  const activeCampaignWorkersRef = useRef<Map<string, ReturnType<typeof setTimeout>>>(new Map());

  const notify = useCallback((text: string, type: 'success' | 'error' | 'info' = 'info') => {
    const id = `${Date.now()}_${Math.random().toString(36).slice(2, 6)}`;
    setToasts((prev) => [...prev.slice(-3), { id, type, text }]);
    setTimeout(() => {
      setToasts((prev) => prev.filter((t) => t.id !== id));
    }, 5000);
  }, []);

  const dismissToast = useCallback((id: string) => {
    setToasts((prev) => prev.filter((t) => t.id !== id));
  }, []);

  // Index leads by normalized phone so inbound matching is O(1) instead of
  // scanning every lead on every reply (was: leads.find with exact string compare,
  // which also missed trunk-zero / country-code format differences).
  const leadByPhoneIndex = useMemo(() => phoneIndex(leads, (l) => l.phoneE164), [leads]);
  const leadByPhoneRef = useRef(leadByPhoneIndex);
  leadByPhoneRef.current = leadByPhoneIndex;
  // Conversations keyed by normalized recipient digits for O(1) thread reuse.
  const conversationByRecipientRef = useRef(new Map<string, Conversation>());
  useEffect(() => {
    const map = new Map<string, Conversation>();
    for (const c of conversations) {
      const key = normalizePhoneKey(c.recipientIdentifier);
      if (key && !map.has(key)) map.set(key, c);
      const raw = c.recipientIdentifier.trim().toLowerCase();
      if (raw && !map.has(raw)) map.set(raw, c);
    }
    conversationByRecipientRef.current = map;
  }, [conversations]);

  const contactedIdentifiersSet = useMemo(() => {
    const set = new Set<string>();
    for (const log of outreachLogs) {
      if (log.status !== 'SKIPPED_EXCLUDED' && log.recipientIdentifier) {
        set.add(log.recipientIdentifier.toLowerCase());
        // Also index the normalized phone digits so format variants
        // ("+92 321..." vs "92321...") are recognised as already contacted.
        const key = normalizePhoneKey(log.recipientIdentifier);
        if (key) set.add(key);
      }
    }
    return set;
  }, [outreachLogs]);
  const contactedRef = useRef(contactedIdentifiersSet);
  contactedRef.current = contactedIdentifiersSet;

  const syncCacheForList = useCallback((uid: string, listId: string, updatedAllLeads: Lead[], explicitList?: LeadList) => {
    const listObj = explicitList || leadListsRef.current.find((l) => l.id === listId);
    if (!listObj) return;
    const listLeads = updatedAllLeads.filter((l) => l.listId === listId);
    if (listLeads.length === listObj.eligibleCount || listObj.eligibleCount === 0) {
      void saveCachedList({
        uid,
        listId,
        eligibleCount: listObj.eligibleCount,
        updatedAtMs: Math.max(getListUpdatedMs(listObj), Date.now()),
        leads: listLeads,
      });
    }
  }, []);

  const signInInProgress = useRef(false);
  const refreshVersion = useRef(0);
  const refreshWorkspace = useCallback(async () => {
    const currentUser = auth.currentUser;
    if (!currentUser) return;
    const generation = ++refreshVersion.current;
    const stillCurrent = () => generation === refreshVersion.current && auth.currentUser?.uid === currentUser.uid;
    setLoadingData(true);
    try {
      const uid = currentUser.uid;
      const [wsSettings, lists, accts, camps, pipes, logs, convs] = await Promise.all([
        ensureUserAndSettings({
          uid,
          email: currentUser.email || '',
          displayName: currentUser.displayName || '',
          photoURL: currentUser.photoURL || '',
        }),
        listLeadLists(uid),
        listSenderAccounts(uid),
        listCampaigns(uid),
        listPipelines(uid),
        listOutreachLogs(uid, 5000),
        listConversations(uid),
      ]);
      if (!stillCurrent()) return;
      setSettings(wsSettings);
      setLeadLists(lists);
      setSenderAccounts(accts);
      setCampaigns(camps.filter((campaign) => !deletedCampaignIds.current.has(campaign.id)));
      setPipelines(pipes);
      setOutreachLogs(logs);
      setConversations(convs);
      setLoadingData(false);

      setLeadsSyncing(true);
      try {
        const res = await fetchAllWorkspaceLeads({
          uid,
          lists,
          onProgress: (leadsSoFar) => {
            if (stillCurrent()) setLeads(leadsSoFar);
          },
        });
        if (!stillCurrent()) return;
        setLeads(res.leads);
      } finally {
        if (stillCurrent()) setLeadsSyncing(false);
      }
    } catch (err) {
      if (!stillCurrent()) return;
      setLoadingData(false);
      setLeadsSyncing(false);
      notify(err instanceof Error ? err.message : 'Failed to load workspace data', 'error');
    }
  }, [notify]);

  useEffect(() => {
    const unsub = onAuthStateChanged(auth, (fbUser) => {
      setUser(fbUser);
      setAuthReady(true);
    });
    return unsub;
  }, []);

  useEffect(() => {
    if (!authReady || !user || signInInProgress.current) return;
    void refreshWorkspace();
  }, [authReady, user, refreshWorkspace]);

  // Live WebSocket connection for WhatsApp QR codes, session status, and inbound messages
  useEffect(() => {
    let ws: WebSocket | null = null;
    let reconnectTimer: ReturnType<typeof setTimeout> | null = null;
    let closedByUnmount = false;

    const connect = async () => {
      if (closedByUnmount) return;
      try {
        const token = await auth.currentUser?.getIdToken();
        if (closedByUnmount || !token) return;
        const url = new URL(backendUrl('/ws/whatsapp'));
        url.protocol = url.protocol === 'https:' ? 'wss:' : 'ws:';
        ws = new WebSocket(url, ['pulse-flow', token]);
      } catch {
        if (!closedByUnmount) reconnectTimer = setTimeout(connect, 3000);
        return;
      }
      ws.onopen = () => setWsConnected(true);
      ws.onclose = () => {
        setWsConnected(false);
        if (!closedByUnmount) {
          reconnectTimer = setTimeout(connect, 3000);
        }
      };
      ws.onmessage = async (event) => {
        try {
          const payload = JSON.parse(event.data);
          if (payload.type === 'session_update' && payload.session) {
            const snap = payload.session as WhatsAppLiveSession;
            setWaSessions((prev) => ({ ...prev, [snap.sessionId]: snap }));

            // Sync connected WhatsApp status into senderAccounts (PostgreSQL)
            const currentUser = auth.currentUser;
            if (currentUser && snap.status === 'CONNECTED' && snap.phoneNumber) {
              setSenderAccounts((prev) => {
                const match = prev.find((a) => a.sessionId === snap.sessionId);
                if (match && (match.status !== 'CONNECTED' || match.identifier !== snap.phoneNumber)) {
                  void updateSenderAccount(match.id, {
                    status: 'CONNECTED',
                    identifier: snap.phoneNumber || match.identifier,
                    displayName: snap.pushName || match.displayName,
                  });
                  return prev.map((a) =>
                    a.id === match.id
                      ? {
                          ...a,
                          status: 'CONNECTED',
                          identifier: snap.phoneNumber || a.identifier,
                          displayName: snap.pushName || a.displayName,
                        }
                      : a
                  );
                }
                return prev;
              });
            }
          } else if (payload.type === 'inbound_message' && payload.inbound) {
            const currentUser = auth.currentUser;
            if (!currentUser) return;
            const inbound = payload.inbound as {
              sessionId: string;
              fromPhoneE164: string;
              unresolvedLid?: boolean;
              pushName: string;
              body: string;
              externalMessageId: string;
              timestamp: string;
            };

            // Match lead & sender account. Prefer the server resolver (indexed
            // Postgres lookup, writes straight into the inbox tables) and fall
            // back to the O(1) local phone index when Postgres is not configured.
            const matchedAccount = senderAccountsRef.current.find((a) => a.sessionId === inbound.sessionId);
            const isLid = Boolean(inbound.unresolvedLid) || inbound.fromPhoneE164.trim().endsWith('@lid');
            const matchedLead = isLid ? undefined : findByPhone(leadByPhoneRef.current, inbound.fromPhoneE164);

            let serverThread: Conversation | null = null;
            let serverLead: Lead | null = null;
            try {
              const resolveRes = await apiFetch('/api/inbox/resolve', {
                method: 'POST',
                headers: { 'Content-Type': 'application/json' },
                body: JSON.stringify({
                  fromPhoneE164: inbound.fromPhoneE164,
                  unresolvedLid: inbound.unresolvedLid,
                  pushName: inbound.pushName,
                  body: inbound.body,
                  externalMessageId: inbound.externalMessageId,
                  sessionId: inbound.sessionId,
                  senderAccountId: matchedAccount?.id || '',
                  senderIdentifier: matchedAccount?.identifier || '',
                }),
              });
              if (resolveRes.ok) {
                const resolved = await resolveRes.json();
                if (resolved?.thread) serverThread = resolved.thread as Conversation;
                if (resolved?.lead) serverLead = resolved.lead as Lead;
              }
            } catch {
              // Server resolve unavailable: fall back to the local path below.
            }

            // Optional Gemini reply classification
            let nextState: PipelineState = 'REPLIED';
            try {
              const clsRes = await apiFetch('/api/ai/classify-reply', {
                method: 'POST',
                headers: { 'Content-Type': 'application/json' },
                body: JSON.stringify({
                  messageBody: inbound.body,
                  businessName: serverLead?.businessName || matchedLead?.businessName || inbound.pushName,
                }),
              });
              if (clsRes.ok) {
                const cls = await clsRes.json();
                if (cls.recommendedState === 'INTERESTED') {
                  nextState = 'INTERESTED';
                }
              }
            } catch {
              // Default to REPLIED if AI classification unavailable
            }

            const effectiveLead = serverLead || matchedLead;
            if (effectiveLead) {
              // Server already updated the lead row; mirror locally without a rewrite.
              if (!serverLead) {
                void updateLeadFields(effectiveLead.id, { pipelineState: nextState });
              }
              setLeads((prev) => {
                const next = prev.map((l) => (l.id === effectiveLead.id ? { ...l, pipelineState: nextState } : l));
                syncCacheForList(currentUser.uid, effectiveLead.listId, next);
                return next;
              });
            }

            if (serverThread) {
              // Thread + message already persisted server-side in the inbox tables.
              const savedConv = { ...serverThread, pipelineState: nextState };
              setConversations((prev) => {
                const filtered = prev.filter((c) => c.id !== savedConv.id);
                return [savedConv, ...filtered];
              });
              notify(`New WhatsApp reply from ${savedConv.leadName}`, 'info');
            } else {
              const existingConv = isLid
                ? conversationsRef.current.find(
                    (c) => c.channel === 'WHATSAPP' && c.recipientIdentifier.toLowerCase() === inbound.fromPhoneE164.toLowerCase()
                  )
                : conversationByRecipientRef.current.get(normalizePhoneKey(inbound.fromPhoneE164)) ||
                  conversationsRef.current.find(
                    (c) => c.channel === 'WHATSAPP' && phonesMatch(c.recipientIdentifier, inbound.fromPhoneE164)
                  );
              const convId = existingConv?.id || makeId('conv');
              const convData: Omit<Conversation, 'id' | 'ownerId' | 'createdAt' | 'updatedAt'> = {
                leadId: effectiveLead?.id || existingConv?.leadId || '',
                leadName: effectiveLead?.businessName || inbound.pushName || inbound.fromPhoneE164,
                leadCategory: effectiveLead?.category || 'WhatsApp Contact',
                leadRating: effectiveLead?.rating || 0,
                leadReviews: effectiveLead?.reviewCount || 0,
                leadHighlight: effectiveLead?.reviewHighlight || '',
                leadCity: effectiveLead?.city || '',
                leadState: effectiveLead?.state || '',
                leadTags: effectiveLead?.tags || [],
                channel: 'WHATSAPP',
                senderAccountId: matchedAccount?.id || '',
                senderIdentifier: matchedAccount?.identifier || inbound.sessionId,
                // Keep the lead's real number when matched; never store a bare LID
                // as if it were a phone number.
                recipientIdentifier: effectiveLead?.phoneE164 || inbound.fromPhoneE164,
                threadId: '',
                lastMessagePreview: inbound.body.slice(0, 140),
                unreadCount: (existingConv?.unreadCount || 0) + 1,
                pipelineState: nextState,
              };

              const [savedConv] = await Promise.all([
                upsertConversation(currentUser.uid, convId, convData, Boolean(existingConv)),
                addConversationMessage(currentUser.uid, convId, {
                  direction: 'INBOUND',
                  channel: 'WHATSAPP',
                  senderIdentifier: inbound.fromPhoneE164,
                  subject: '',
                  body: inbound.body,
                  externalMessageId: inbound.externalMessageId,
                }),
              ]);

              setConversations((prev) => {
                const filtered = prev.filter((c) => c.id !== convId);
                return [savedConv, ...filtered];
              });
              notify(`New WhatsApp reply from ${convData.leadName}`, 'info');
            }
          }
        } catch {
          // Ignore malformed ws event
        }
      };
    };

    if (!user) return;
    setWhatsappSupported(true);
    void connect();
    return () => {
      closedByUnmount = true;
      if (reconnectTimer) clearTimeout(reconnectTimer);
      ws?.close();
    };
  }, [notify, syncCacheForList, user]);

  useEffect(() => {
    if (!user) {
      setIsAdmin(false);
      return;
    }
    let disposed = false;
    void apiFetch('/api/admin/me')
      .then((response) => (response.ok ? response.json() : { isAdmin: false }))
      .then((payload: { isAdmin?: boolean }) => {
        if (!disposed) setIsAdmin(Boolean(payload.isAdmin));
      })
      .catch(() => {
        if (!disposed) setIsAdmin(false);
      });
    return () => {
      disposed = true;
    };
  }, [user]);

  const handleSignIn = useCallback(async () => {
    if (signInInProgress.current) return;
    signInInProgress.current = true;
    try {
      const signedInUser = await signInWorkspaceWithGoogle();
      notify(`Signed in as ${signedInUser.email}`, 'success');
    } catch (err) {
      notify(authErrorMessage(err), 'error');
    } finally {
      if (auth.currentUser) await refreshWorkspace();
      signInInProgress.current = false;
    }
  }, [notify, refreshWorkspace]);

  const handleEmailSignIn = useCallback(
    async (email: string, password: string) => {
      if (signInInProgress.current) return;
      signInInProgress.current = true;
      try {
        const signedInUser = await signInWorkspaceWithEmail(email, password);
        notify(`Signed in as ${signedInUser.email}`, 'success');
        await refreshWorkspace();
      } finally {
        signInInProgress.current = false;
      }
    },
    [notify, refreshWorkspace]
  );

  const handleEmailSignUp = useCallback(
    async (email: string, password: string, displayName: string) => {
      if (signInInProgress.current) return;
      signInInProgress.current = true;
      try {
        const created = await registerWorkspaceWithEmail(email, password, displayName);
        notify(`Account created for ${created.email}`, 'success');
        await refreshWorkspace();
      } finally {
        signInInProgress.current = false;
      }
    },
    [notify, refreshWorkspace]
  );

  const handlePasswordReset = useCallback(
    async (email: string) => {
      await sendWorkspacePasswordReset(email);
      notify(`Password reset link sent to ${email.trim()}`, 'success');
    },
    [notify]
  );

  const handleSignOut = useCallback(async () => {
    refreshVersion.current++;
    for (const timer of activeCampaignWorkersRef.current.values()) {
      clearTimeout(timer);
    }
    activeCampaignWorkersRef.current.clear();
    campaignRunsRef.current.clear();
    await signOutWorkspace();
    setSettings(null);
    setLeadLists([]);
    setLeads([]);
    setSenderAccounts([]);
    setCampaigns([]);
    setPipelines([]);
    setOutreachLogs([]);
    setConversations([]);
  }, []);

  const saveSettings = useCallback(
    async (patch: Partial<WorkspaceSettings>) => {
      if (!user || !settings) return;
      await updateWorkspaceSettings(user.uid, patch);
      setSettings((prev) => (prev ? { ...prev, ...patch } : prev));
      notify('Settings saved', 'success');
    },
    [notify, settings, user]
  );

  const removeSenderAccount = useCallback(
    async (accountId: string) => {
      const target = senderAccounts.find((a) => a.id === accountId);
      if (target?.channel === 'WHATSAPP' && target.sessionId) {
        await apiFetch(`/api/whatsapp/sessions/${target.sessionId}/logout`, { method: 'POST' }).catch(() => undefined);
      }
      if (target?.channel === 'GMAIL') {
        const response = await apiFetch('/api/gmail/background/disconnect', {
          method: 'POST', headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ accountId }),
        });
        if (!response.ok) throw new Error('Could not disconnect Gmail before removing this account');
      }
      await deleteSenderAccount(accountId);
      setSenderAccounts((prev) => prev.filter((a) => a.id !== accountId));
      notify('Sender account removed', 'info');
    },
    [notify, senderAccounts]
  );

  const toggleSenderActive = useCallback(async (accountId: string, isActive: boolean) => {
    await updateSenderAccount(accountId, { isActive });
    setSenderAccounts((prev) => prev.map((a) => (a.id === accountId ? { ...a, isActive } : a)));
  }, []);

  const updateSenderDailyLimit = useCallback(async (accountId: string, dailyLimit: number) => {
    await updateSenderAccount(accountId, { dailyLimit });
    setSenderAccounts((prev) => prev.map((a) => (a.id === accountId ? { ...a, dailyLimit } : a)));
  }, []);

  const startWhatsAppQrSession = useCallback(
    async (existingAccountId?: string) => {
      if (!user) throw new Error('Sign in required');
      const existing = existingAccountId ? senderAccounts.find((a) => a.id === existingAccountId) : undefined;
      const sessionId = existing?.sessionId || `wa_${Date.now()}`;

      let accountId = existing?.id || '';
      if (!existing) {
        const created = await createSenderAccount(user.uid, {
          channel: 'WHATSAPP',
          identifier: 'Pending QR Scan',
          displayName: `WhatsApp Device`,
          photoUrl: '',
          status: 'QR_REQUIRED',
          dailyLimit: settings?.waDailyCap || 45,
          sentToday: 0,
          warmupEnabled: true,
          warmupDay: 1,
          isActive: true,
          sessionId,
          lastSentAt: '',
        });
        accountId = created.id;
        setSenderAccounts((prev) => [created, ...prev]);
      } else {
        await updateSenderAccount(existing.id, { status: 'QR_REQUIRED' });
        setSenderAccounts((prev) =>
          prev.map((a) => (a.id === existing.id ? { ...a, status: 'QR_REQUIRED' } : a))
        );
      }

      const res = await apiFetch('/api/whatsapp/sessions/start', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ sessionId }),
      });
      const data = await res.json();
      if (!res.ok) {
        throw new Error(data.error || 'Unable to start WhatsApp session');
      }
      if (data.session) {
        setWaSessions((prev) => ({ ...prev, [sessionId]: data.session }));
      }
      return { sessionId, accountId };
    },
    [senderAccounts, settings?.waDailyCap, user]
  );

  const disconnectWhatsAppSession = useCallback(
    async (accountId: string, sessionId: string) => {
      await apiFetch(`/api/whatsapp/sessions/${sessionId}/logout`, { method: 'POST' }).catch(() => undefined);
      await updateSenderAccount(accountId, { status: 'DISCONNECTED' });
      setSenderAccounts((prev) =>
        prev.map((a) => (a.id === accountId ? { ...a, status: 'DISCONNECTED' } : a))
      );
      notify('WhatsApp device disconnected', 'info');
    },
    [notify]
  );

  const changeLeadState = useCallback(
    async (leadId: string, nextState: PipelineState, dealValue?: number) => {
      const patch: Partial<Pick<Lead, 'pipelineState' | 'dealValue'>> = { pipelineState: nextState };
      if (typeof dealValue === 'number') patch.dealValue = dealValue;
      await updateLeadFields(leadId, patch);
      const target = leadsRef.current.find((l) => l.id === leadId);
      setLeads((prev) => {
        const next = prev.map((l) => (l.id === leadId ? { ...l, ...patch } : l));
        if (target && user) syncCacheForList(user.uid, target.listId, next);
        return next;
      });
      // Sync conversation pipelineState if a thread exists
      const conv = conversations.find((c) => c.leadId === leadId);
      if (conv && user) {
        await upsertConversation(
          user.uid,
          conv.id,
          { ...conv, pipelineState: nextState },
          true
        );
        setConversations((prev) =>
          prev.map((c) => (c.id === conv.id ? { ...c, pipelineState: nextState } : c))
        );
      }
    },
    [conversations, syncCacheForList, user]
  );

  const updateLeadTagsAndNotes = useCallback(
    async (
      leadId: string,
      patch: { tags?: string[]; notes?: string; doNotContact?: boolean; dealValue?: number }
    ) => {
      await updateLeadFields(leadId, patch);
      const target = leadsRef.current.find((l) => l.id === leadId);
      setLeads((prev) => {
        const next = prev.map((l) => (l.id === leadId ? { ...l, ...patch } : l));
        if (target && user) syncCacheForList(user.uid, target.listId, next);
        return next;
      });
    },
    [syncCacheForList, user]
  );

  const sendDirectMessage = useCallback(
    async (params: {
      lead: Lead;
      channel: ChannelType;
      account: SenderAccount;
      subject?: string;
      body: string;
      campaignId?: string;
      pipelineId?: string;
      threadId?: string;
      skipExclusionCheck?: boolean;
    }) => {
      if (!user) return { ok: false, error: 'Not signed in' };
      const { lead, channel, account, subject = '', body, campaignId = '', pipelineId = '', threadId = '' } = params;
      const recipientIdentifier = channel === 'WHATSAPP' ? lead.phoneE164 : lead.emailPrimary;
      if (!recipientIdentifier) {
        return { ok: false, error: `Lead has no ${channel === 'WHATSAPP' ? 'phone number' : 'email address'}.` };
      }

      const alreadyContacted = contactedRef.current.has(recipientIdentifier.toLowerCase()) ||
        (channel === 'WHATSAPP' && Boolean(normalizePhoneKey(recipientIdentifier)) &&
          contactedRef.current.has(normalizePhoneKey(recipientIdentifier)));
      if (!params.skipExclusionCheck && (lead.doNotContact || alreadyContacted)) {
        await createOutreachLog(user.uid, {
          leadId: lead.id,
          leadName: lead.businessName,
          campaignId,
          pipelineId,
          senderAccountId: account.id,
          senderIdentifier: account.identifier,
          channel,
          recipientIdentifier,
          subject,
          messageBody: body,
          status: 'SKIPPED_EXCLUDED',
          externalMessageId: '',
          threadId,
        });
        return { ok: false, skipped: true, error: 'Skipped: Previously contacted or Do-Not-Contact' };
      }

      let externalMessageId = '';
      let resolvedThreadId = threadId;

      if (channel === 'WHATSAPP') {
        const res = await apiFetch('/api/whatsapp/send', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            sessionId: account.sessionId,
            toPhoneE164: recipientIdentifier,
            text: body,
          }),
        });
        const data = await res.json();
        if (!res.ok) {
          return { ok: false, error: data.error || 'WhatsApp send failed' };
        }
        externalMessageId = data.messageId || '';
      } else {
        const res = await apiFetch('/api/gmail/send', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            accountId: account.id,
            toEmail: recipientIdentifier,
            subject: subject || `Quick note for ${lead.businessName}`,
            body,
            threadId: threadId || undefined,
          }),
        });
        const data = await res.json();
        if (!res.ok) {
          return { ok: false, error: data.error || 'Gmail send failed' };
        }
        externalMessageId = data.id || '';
        resolvedThreadId = data.threadId || resolvedThreadId;
      }

      contactedRef.current.add(recipientIdentifier.toLowerCase());

      // Record permanent OutreachLog
      const log = await createOutreachLog(user.uid, {
        leadId: lead.id,
        leadName: lead.businessName,
        campaignId,
        pipelineId,
        senderAccountId: account.id,
        senderIdentifier: account.identifier,
        channel,
        recipientIdentifier,
        subject,
        messageBody: body,
        status: 'SENT',
        externalMessageId,
        threadId: resolvedThreadId,
      });
      setOutreachLogs((prev) => [log, ...prev]);

      // Update sender quota & sticky-sender + state on lead
      const nowIso = new Date().toISOString();
      const currentAccount = senderAccountsRef.current.find((a) => a.id === account.id) || account;
      const sentToday = sentOnCurrentDay(currentAccount) + 1;
      await updateSenderAccount(account.id, {
        sentToday,
        lastSentAt: nowIso,
      });
      const applyCount = (accounts: SenderAccount[]) =>
        accounts.map((a) => a.id === account.id ? { ...a, sentToday, lastSentAt: nowIso } : a);
      senderAccountsRef.current = applyCount(senderAccountsRef.current);
      setSenderAccounts(applyCount);

      const nextLeadState: PipelineState =
        lead.pipelineState === 'NEW_LEAD' ? 'FOLLOW_UP' : lead.pipelineState;
      const stickyPatch =
        channel === 'WHATSAPP'
          ? { stickyWhatsappAccountId: account.id, pipelineState: nextLeadState, previouslyContacted: true }
          : { stickyGmailAccountId: account.id, pipelineState: nextLeadState, previouslyContacted: true };

      await updateLeadFields(lead.id, stickyPatch);
      setLeads((prev) => {
        const next = prev.map((l) => (l.id === lead.id ? { ...l, ...stickyPatch } : l));
        syncCacheForList(user.uid, lead.listId, next);
        return next;
      });

      // Sync conversation thread in Inbox (indexed lookup instead of a full scan).
      const existingConv = channel === 'WHATSAPP'
        ? conversationByRecipientRef.current.get(normalizePhoneKey(recipientIdentifier)) ||
          conversations.find((c) => c.channel === channel && phonesMatch(c.recipientIdentifier, recipientIdentifier))
        : conversations.find(
            (c) => c.channel === channel && c.recipientIdentifier.toLowerCase() === recipientIdentifier.toLowerCase()
          );
      const convId = existingConv?.id || makeId('conv');
      const [savedConv] = await Promise.all([
        upsertConversation(
          user.uid,
          convId,
          {
            leadId: lead.id,
            leadName: lead.businessName,
            leadCategory: lead.category,
            leadRating: lead.rating,
            leadReviews: lead.reviewCount,
            leadHighlight: lead.reviewHighlight,
            leadCity: lead.city,
            leadState: lead.state,
            leadTags: lead.tags,
            channel,
            senderAccountId: account.id,
            senderIdentifier: account.identifier,
            recipientIdentifier,
            threadId: resolvedThreadId,
            lastMessagePreview: body.slice(0, 140),
            unreadCount: existingConv?.unreadCount || 0,
            pipelineState: nextLeadState,
          },
          Boolean(existingConv)
        ),
        addConversationMessage(user.uid, convId, {
          direction: 'OUTBOUND',
          channel,
          senderIdentifier: account.identifier,
          subject,
          body,
          externalMessageId,
        }),
      ]);

      setConversations((prev) => [savedConv, ...prev.filter((c) => c.id !== convId)]);
      return { ok: true, conversationId: convId };
    },
    [conversations, user]
  );

  const launchLiveCampaign: WorkspaceContextValue['launchLiveCampaign'] = useCallback(
    async (input) => {
      if (!user) throw new Error('Sign in required');
      if (input.channel === 'GMAIL') {
        const response = await apiFetch('/api/gmail/campaigns', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            ...input,
            eligibleLeads: undefined,
            jobs: input.eligibleLeads.map((lead) => ({
              leadId: lead.id,
              subject: renderTemplateForLead(input.subjectTemplate, lead),
              body: renderTemplateForLead(input.bodyTemplate, lead),
            })),
          }),
        });
        const result = await response.json();
        if (!response.ok) throw new Error(result.error || 'Gmail campaign could not be queued');
        const campaign = result as Campaign;
        setCampaigns((prev) => [campaign, ...prev]);
        notify(`Campaign "${campaign.name}" is queued on the server`, 'success');
        return campaign;
      }
      const response = await apiFetch('/api/whatsapp/campaigns', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          name: input.name,
          targetListId: input.targetListId,
          targetTag: input.targetTag,
          selectedAccountIds: input.selectedAccountIds,
          subjectTemplate: input.subjectTemplate,
          bodyTemplate: input.bodyTemplate,
          followUpTemplate: input.followUpTemplate,
          messagesPerHour: input.emailsPerHour,
          delayMinSec: input.delayMinSec,
          delayMaxSec: input.delayMaxSec,
          totalAudience: input.audienceSize,
          sendLimit: input.sendLimit,
          excludedCount: input.excludedCount,
          jobs: input.eligibleLeads.map((lead) => ({
            leadId: lead.id,
            body: renderTemplateForLead(input.bodyTemplate, lead),
          })),
        }),
      });
      const queued = await response.json();
      if (!response.ok) throw new Error(queued.error || 'WhatsApp campaign could not be queued');
      const campaign = queued as Campaign;
      setCampaigns((prev) => [campaign, ...prev]);
      notify(`Campaign "${campaign.name}" is queued on the server`, 'success');
      return campaign;
    },
    [notify, user]
  );

  const setBackendCampaignStatus = useCallback(async (campaign: Campaign, status: Campaign['status']) => {
    try {
      const endpoint = campaign.channel === 'WHATSAPP' ? 'whatsapp' : 'gmail';
      const response = await apiFetch(`/api/${endpoint}/campaigns/${encodeURIComponent(campaign.id)}/status`, {
        method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ status }),
      });
      const result = await response.json();
      if (!response.ok) throw new Error(result.error || 'Campaign status could not be saved');
      setCampaigns((prev) => prev.map((row) => row.id === campaign.id ? result as Campaign : row));
    } catch (error) {
      notify(error instanceof Error ? error.message : 'Campaign status could not be saved', 'error');
    }
  }, [notify]);

  useEffect(() => {
    if (!user) return;
    let disposed = false;
    let running = false;
    const poll = async () => {
      if (running || document.visibilityState !== 'visible') return;
      running = true;
      try {
        const [records, serverQueue] = await Promise.all([
          listCampaigns(user.uid),
          apiFetch('/api/campaigns')
            .then((response) => (response.ok ? response.json() : { campaigns: [] }))
            .then((payload) => (payload.campaigns || []) as Campaign[])
            .catch(() => [] as Campaign[]),
        ]);
        // The workspace store and the server queue can both return the same campaign
        // (Postgres mode reads the same rows), so merge by id instead of concatenating.
        const merged = new Map<string, Campaign>();
        for (const row of [...records, ...serverQueue]) {
          if (row.execution !== 'BACKEND' || deletedCampaignIds.current.has(row.id)) continue;
          merged.set(row.id, row);
        }
        const backend = [...merged.values()];
        if (!disposed && backend.length) {
          setCampaigns((prev) => {
            const received = new Set(backend.map((row) => row.id));
            return [...backend, ...prev.filter((row) => !received.has(row.id))];
          });
        }
      } catch {
        // Keep the most recently loaded progress until the API is available again.
      } finally {
        running = false;
      }
    };
    const timer = setInterval(() => void poll(), 15000);
    return () => { disposed = true; clearInterval(timer); };
  }, [user]);

  const toggleCampaignStatus = useCallback(async (campaign: Campaign) => {
    if (campaign.execution === 'BACKEND') {
      return setBackendCampaignStatus(campaign, campaign.status === 'LIVE' ? 'PAUSED' : 'LIVE');
    }
    const run = campaignRunsRef.current.get(campaign.id);
    if (!run) {
      notify('This campaign has no active queue in this browser tab.', 'error');
      return;
    }
    const nextStatus = campaign.status === 'LIVE' ? 'PAUSED' : 'LIVE';
    run.paused = nextStatus === 'PAUSED';
    if (run.paused) {
      clearTimeout(activeCampaignWorkersRef.current.get(campaign.id));
      activeCampaignWorkersRef.current.delete(campaign.id);
    }
    try {
      await updateCampaign(campaign.id, { status: nextStatus });
      setCampaigns((prev) => prev.map((c) => c.id === campaign.id ? { ...c, status: nextStatus } : c));
    } finally {
      if (!run.paused) run.schedule(0);
    }
  }, [notify, setBackendCampaignStatus]);

  const stopCampaign = useCallback(async (campaign: Campaign) => {
    if (campaign.execution === 'BACKEND') return setBackendCampaignStatus(campaign, 'STOPPED');
    clearTimeout(activeCampaignWorkersRef.current.get(campaign.id));
    activeCampaignWorkersRef.current.delete(campaign.id);
    campaignRunsRef.current.delete(campaign.id);
    await updateCampaign(campaign.id, { status: 'STOPPED' });
    setCampaigns((prev) => prev.map((c) => c.id === campaign.id ? { ...c, status: 'STOPPED' } : c));
  }, [setBackendCampaignStatus]);

  const deleteLiveCampaign = useCallback(async (campaign: Campaign) => {
    const run = campaignRunsRef.current.get(campaign.id);
    if (run?.processing) throw new Error('A message is being sent. Pause and try again after it finishes.');
    const wasPaused = run?.paused;
    if (run) run.paused = true;
    clearTimeout(activeCampaignWorkersRef.current.get(campaign.id));
    activeCampaignWorkersRef.current.delete(campaign.id);
    try {
      const response = await apiFetch(`/api/campaigns/${encodeURIComponent(campaign.id)}/delete`, {
        method: 'POST', headers: { 'Content-Type': 'application/json' }, body: '{}',
      });
      if (!response.ok) {
        const result = await response.json().catch(() => ({}));
        throw new Error(result.error || 'Could not delete the campaign');
      }
      campaignRunsRef.current.delete(campaign.id);
      deletedCampaignIds.current.add(campaign.id);
      setCampaigns((prev) => prev.filter((item) => item.id !== campaign.id));
      notify('Campaign deleted', 'success');
    } catch (error) {
      if (run && !wasPaused) {
        run.paused = false;
        run.schedule(0);
      }
      throw error;
    }
  }, [notify]);

  const savePipeline = useCallback(
    async (
      pipelineInput: Omit<Pipeline, 'id' | 'ownerId' | 'createdAt' | 'updatedAt'>,
      existingId?: string
    ): Promise<Pipeline> => {
      if (!user) throw new Error('Sign in required');
      if (existingId) {
        await updatePipeline(existingId, pipelineInput);
        const updated: Pipeline = {
          id: existingId,
          ownerId: user.uid,
          ...pipelineInput,
        };
        setPipelines((prev) => prev.map((p) => (p.id === existingId ? updated : p)));
        return updated;
      }
      const created = await createPipeline(user.uid, pipelineInput);
      setPipelines((prev) => [created, ...prev]);
      return created;
    },
    [user]
  );

  const removePipeline = useCallback(async (pipelineId: string) => {
    await deletePipeline(pipelineId);
    setPipelines((prev) => prev.filter((p) => p.id !== pipelineId));
  }, []);

  const syncGmailInboxForAccount = useCallback(
    async (account: SenderAccount): Promise<number> => {
      if (!user) return 0;
      const res = await apiFetch(`/api/gmail/inbox?maxResults=15&accountId=${encodeURIComponent(account.id)}`);
      const data = await res.json();
      if (!res.ok) {
        throw new Error(data.error || 'Failed to sync Gmail inbox');
      }
      const messages = (data.messages || []) as Array<{
        id: string;
        threadId: string;
        from: string;
        to: string;
        subject: string;
        date: string;
        body: string;
        isUnread: boolean;
      }>;

      let importedCount = 0;
      // Dedupe per MESSAGE, not per thread: a thread may already be imported
      // while a newer reply in it is not. The old thread-level check updated
      // the preview but silently dropped every later message in that thread.
      // Message ids already stored locally (loaded for this sync) are skipped;
      // already-imported threads only refresh preview/unread.
      const knownThreadIds = new Set(conversations.filter((c) => c.channel === 'GMAIL' && c.threadId).map((c) => c.threadId));
      const knownExternalIdsByThread = new Map<string, Set<string>>();
      const threadsToCheck = [...new Set(
        messages
          .filter((gm) => knownThreadIds.has(gm.threadId))
          .map((gm) => gm.threadId)
      )];
      await Promise.all(threadsToCheck.map(async (threadId) => {
        const conv = conversations.find((c) => c.channel === 'GMAIL' && c.threadId === threadId);
        if (!conv) return;
        try {
          const existing = await listConversationMessages(user.uid, conv.id);
          knownExternalIdsByThread.set(
            threadId,
            new Set(existing.map((m) => m.externalMessageId).filter(Boolean))
          );
        } catch {
          // If stored messages cannot be read, fall back to thread-level dedupe
          // for this thread (no duplicates, at worst a missed message this sync).
          knownExternalIdsByThread.set(threadId, new Set(messages.filter((m) => m.threadId === threadId).map((m) => m.id)));
        }
      }));
      const seenInBatch = new Set<string>();
      // Threads created/updated by THIS batch: the `conversations` closure is a
      // stale snapshot, so a second message from the same Gmail thread in one
      // batch would otherwise create a duplicate thread with a new id.
      const batchThreadIds = new Map<string, string>(); // gmailThreadId -> convId
      const batchThreadByRecipient = new Map<string, string>(); // senderClean -> convId
      for (const gm of messages) {
        const emailMatch = gm.from.match(/<([^>]+)>/)?.[1] || gm.from;
        const senderClean = emailMatch.trim().toLowerCase();
        if (senderClean === account.identifier.toLowerCase()) continue;
        const dedupeKey = `${gm.threadId}:${gm.id}`;
        if (seenInBatch.has(dedupeKey)) continue;
        seenInBatch.add(dedupeKey);
        // Already-imported message: only refresh preview/unread, never re-add it.
        // A NEW message in an already-imported thread still gets added below.
        const alreadyImported = knownExternalIdsByThread.get(gm.threadId)?.has(gm.id) ?? false;

        const matchedLead = leadsRef.current.find(
          (l) => l.emailPrimary.toLowerCase() === senderClean || l.emailSecondary.toLowerCase() === senderClean
        );
        const snapshotConv = conversations.find(
          (c) => c.channel === 'GMAIL' && (c.threadId === gm.threadId || c.recipientIdentifier.toLowerCase() === senderClean)
        );
        const batchConvId = batchThreadIds.get(gm.threadId) || batchThreadByRecipient.get(senderClean);
        const convId = batchConvId || snapshotConv?.id || makeId('conv');
        const existingConv = batchConvId
          ? { ...snapshotConv, id: batchConvId }
          : snapshotConv;
        const nextState: PipelineState = matchedLead?.pipelineState === 'INTERESTED' ? 'INTERESTED' : 'REPLIED';

        if (matchedLead && matchedLead.pipelineState !== 'INTERESTED' && matchedLead.pipelineState !== 'WON') {
          void updateLeadFields(matchedLead.id, { pipelineState: 'REPLIED' });
          setLeads((prev) => {
            const next = prev.map((l) => (l.id === matchedLead.id ? { ...l, pipelineState: 'REPLIED' as const } : l));
            syncCacheForList(user.uid, matchedLead.listId, next);
            return next;
          });
        }

        const convPromise = upsertConversation(
          user.uid,
          convId,
          {
            leadId: matchedLead?.id || existingConv?.leadId || '',
            leadName: matchedLead?.businessName || gm.from.replace(/<[^>]+>/, '').trim() || senderClean,
            leadCategory: matchedLead?.category || 'Gmail Thread',
            leadRating: matchedLead?.rating || 0,
            leadReviews: matchedLead?.reviewCount || 0,
            leadHighlight: matchedLead?.reviewHighlight || '',
            leadCity: matchedLead?.city || '',
            leadState: matchedLead?.state || '',
            leadTags: matchedLead?.tags || [],
            channel: 'GMAIL',
            senderAccountId: account.id,
            senderIdentifier: account.identifier,
            recipientIdentifier: senderClean,
            threadId: gm.threadId,
            lastMessagePreview: gm.body.slice(0, 140),
            unreadCount: alreadyImported
              ? (existingConv?.unreadCount || 0)
              : ((existingConv?.unreadCount || 0) + (gm.isUnread ? 1 : 0)),
            pipelineState: nextState,
          },
          Boolean(existingConv)
        );
        const writes: Array<Promise<unknown>> = [convPromise];
        if (!alreadyImported) {
          writes.push(addConversationMessage(user.uid, convId, {
            direction: 'INBOUND',
            channel: 'GMAIL',
            senderIdentifier: senderClean,
            subject: gm.subject,
            body: gm.body,
            externalMessageId: gm.id,
          }));
        }
        const [conv] = await Promise.all(writes);
        batchThreadIds.set(gm.threadId, convId);
        batchThreadByRecipient.set(senderClean, convId);
        if (!alreadyImported) {
          const ids = knownExternalIdsByThread.get(gm.threadId) || new Set<string>();
          ids.add(gm.id);
          knownExternalIdsByThread.set(gm.threadId, ids);
        }
        setConversations((prev) => [conv as Conversation, ...prev.filter((c) => c.id !== convId)]);
        if (!alreadyImported) importedCount++;
      }

      return importedCount;
    },
    [conversations, notify, syncCacheForList, user]
  );

  const registerImportedList = useCallback(
    (list: LeadList, importedLeads: Lead[]) => {
      setLeadLists((prev) => [list, ...prev.filter((l) => l.id !== list.id)]);
      setLeads((prev) => [...importedLeads, ...prev.filter((l) => l.listId !== list.id)]);
      if (user) {
        void saveCachedList({
          uid: user.uid,
          listId: list.id,
          eligibleCount: list.eligibleCount,
          updatedAtMs: Date.now(),
          leads: importedLeads,
        });
      }
    },
    [user]
  );

  const removeLeadListFromState = useCallback(
    (listId: string) => {
      setLeadLists((prev) => prev.filter((l) => l.id !== listId));
      setLeads((prev) => prev.filter((l) => l.listId !== listId));
      if (user) {
        void deleteCachedList(user.uid, listId);
      }
    },
    [user]
  );

  const removeLeadsFromState = useCallback(
    (listId: string, leadIds: string[], nextEligibleCount: number) => {
      const idSet = new Set(leadIds);
      const updatedList = leadListsRef.current.find((l) => l.id === listId);
      const nextListObj = updatedList
        ? { ...updatedList, eligibleCount: Math.max(0, nextEligibleCount) }
        : undefined;
      setLeadLists((prev) =>
        prev.map((l) => (l.id === listId ? { ...l, eligibleCount: Math.max(0, nextEligibleCount) } : l))
      );
      setLeads((prev) => {
        const next = prev.filter((l) => !idSet.has(l.id));
        if (user && nextListObj) {
          syncCacheForList(user.uid, listId, next, nextListObj);
        }
        return next;
      });
    },
    [syncCacheForList, user]
  );

  const value: WorkspaceContextValue = {
    user,
    authReady,
    loadingData,
    leadsSyncing,
    settings,
    leadLists,
    leads,
    senderAccounts,
    campaigns,
    pipelines,
    outreachLogs,
    conversations,
    waSessions,
    wsConnected,
    whatsappSupported,
    toasts,
    notify,
    dismissToast,
    handleSignIn,
    handleEmailSignIn,
    handleEmailSignUp,
    handlePasswordReset,
    isAdmin,
    handleSignOut,
    refreshWorkspace,
    saveSettings,
    removeSenderAccount,
    toggleSenderActive,
    updateSenderDailyLimit,
    startWhatsAppQrSession,
    disconnectWhatsAppSession,
    changeLeadState,
    updateLeadTagsAndNotes,
    sendDirectMessage,
    launchLiveCampaign,
    toggleCampaignStatus,
    stopCampaign,
    deleteLiveCampaign,
    savePipeline,
    removePipeline,
    syncGmailInboxForAccount,
    registerImportedList,
    removeLeadListFromState,
    removeLeadsFromState,
    contactedIdentifiersSet,
  };

  return <WorkspaceContext.Provider value={value}>{children}</WorkspaceContext.Provider>;
}

export function useWorkspace() {
  const ctx = useContext(WorkspaceContext);
  if (!ctx) throw new Error('useWorkspace must be used inside WorkspaceProvider');
  return ctx;
}
