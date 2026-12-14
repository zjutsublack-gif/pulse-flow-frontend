import { apiFetch } from '../lib/backend';
import { useEffect, useState } from 'react';
import {
  Mail,
  MessageSquare,
  Plus,
  QrCode,
  RefreshCw,
  ShieldCheck,
  Trash2,
  X,
  CheckCircle2,
  AlertTriangle,
} from 'lucide-react';
import { useWorkspace } from '../context/WorkspaceContext.tsx';
import type { ChannelType, SenderAccount } from '../types/index.ts';

export function AccountsPage() {
  const {
    senderAccounts,
    waSessions,
    whatsappSupported,
    settings,
    saveSettings,
    refreshWorkspace,
    removeSenderAccount,
    toggleSenderActive,
    updateSenderDailyLimit,
    startWhatsAppQrSession,
    disconnectWhatsAppSession,
    notify,
  } = useWorkspace();

  const [channelTab, setChannelTab] = useState<ChannelType>(() => new URLSearchParams(window.location.search).get('view') === 'gmail-accounts' ? 'GMAIL' : 'WHATSAPP');
  const [qrModalSessionId, setQrModalSessionId] = useState<string | null>(null);
  const [connectingGmail, setConnectingGmail] = useState(false);
  const [confirmDeleteAccount, setConfirmDeleteAccount] = useState<SenderAccount | null>(null);

  const waAccounts = senderAccounts.filter((a) => a.channel === 'WHATSAPP');
  const gmailAccounts = senderAccounts.filter((a) => a.channel === 'GMAIL');

  const [connections, setConnections] = useState<{ accountIds: string[]; inboxAccountIds: string[] }>({
    accountIds: [], inboxAccountIds: [],
  });

  async function loadConnections() {
    const response = await apiFetch('/api/gmail/background/accounts');
    if (!response.ok) throw new Error('Could not load Gmail connections');
    return await response.json() as typeof connections;
  }

  useEffect(() => {
    if (channelTab !== 'GMAIL') return;
    let disposed = false;
    const refresh = () => void loadConnections()
      .then((result) => { if (!disposed) setConnections(result); })
      .catch(() => undefined);
    refresh();
    window.addEventListener('focus', refresh);
    return () => {
      disposed = true;
      window.removeEventListener('focus', refresh);
    };
  }, [channelTab]);

  const disconnectGmail = async (account: SenderAccount) => {
    try {
      const response = await apiFetch('/api/gmail/background/disconnect', {
        method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ accountId: account.id }),
      });
      if (!response.ok) throw new Error('Gmail could not be disconnected');
      setConnections(await loadConnections());
      notify('Gmail disconnected', 'success');
    } catch (error) {
      notify(error instanceof Error ? error.message : 'Gmail could not be disconnected', 'error');
    }
  };

  const activeQrSession = qrModalSessionId ? waSessions[qrModalSessionId] : null;

  useEffect(() => {
    if (activeQrSession?.status === 'CONNECTED') {
      const timer = setTimeout(() => {
        setQrModalSessionId(null);
      }, 1400);
      return () => clearTimeout(timer);
    }
  }, [activeQrSession?.status]);

  const handleOpenWhatsAppQr = async (existingAccountId?: string) => {
    try {
      const { sessionId } = await startWhatsAppQrSession(existingAccountId);
      setQrModalSessionId(sessionId);
    } catch (err) {
      notify(err instanceof Error ? err.message : 'Unable to start WhatsApp session', 'error');
    }
  };

  const handleConnectGmail = async (accountId?: string) => {
    const popup = window.open('', 'pulseflow-gmail-connect', 'popup,width=520,height=700');
    if (!popup) {
      notify('Allow popups for Pulse Flow and try again.', 'error');
      return;
    }
    setConnectingGmail(true);
    try {
      const baseline = await loadConnections();
      const response = await apiFetch('/api/gmail/background/authorize', {
        method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ accountId }),
      });
      const result = await response.json();
      if (!response.ok) throw new Error(result.error || 'Could not connect Gmail');
      const googleUrl = new URL(result.url);
      if (googleUrl.origin !== 'https://accounts.google.com') throw new Error('Invalid Google authorization URL');
      await new Promise<void>((resolve, reject) => {
        let checking = false;
        const finish = (error?: Error) => {
          clearInterval(pollTimer);
          clearTimeout(timeout);
          window.removeEventListener('message', handleMessage);
          if (error) reject(error);
          else resolve();
        };
        const handleMessage = (event: MessageEvent) => {
          if (event.origin !== window.location.origin || event.source !== popup ||
              event.data?.type !== 'PULSEFLOW_GMAIL_CONNECTION') return;
          finish(event.data.ok ? undefined : new Error('Google did not complete the Gmail connection.'));
        };
        const pollTimer = window.setInterval(async () => {
          if (checking) return;
          checking = true;
          try {
            const current = await loadConnections();
            const changed = accountId
              ? (!baseline.accountIds.includes(accountId) && current.accountIds.includes(accountId))
                || (!baseline.inboxAccountIds.includes(accountId) && current.inboxAccountIds.includes(accountId))
              : current.accountIds.some((id) => !baseline.accountIds.includes(id));
            if (changed) finish();
          } catch {
            // Keep waiting while the OAuth popup completes.
          } finally {
            checking = false;
          }
        }, 3000);
        const timeout = window.setTimeout(() => finish(new Error('Google connection was not confirmed. Check Accounts before retrying.')), 180000);
        window.addEventListener('message', handleMessage);
        popup.location.replace(googleUrl.href);
      });
      setConnections(await loadConnections());
      await refreshWorkspace();
      notify('Gmail connected', 'success');
    } catch (error) {
      notify(error instanceof Error ? error.message : 'Gmail could not connect', 'error');
    } finally {
      popup.close();
      setConnectingGmail(false);
    }
  };

  return (
    <div className="space-y-5">
      {/* Top Channel Toggle + Action Header */}
      <div className="bg-white rounded-[22px] border border-black/[0.06] p-5 flex flex-col sm:flex-row sm:items-center justify-between gap-4">
        <div className="flex items-center gap-4">
          <div className="flex items-center gap-1 p-1 bg-[#F5F5F7] rounded-xl">
            <button
              onClick={() => setChannelTab('WHATSAPP')}
              className={`px-4 py-2 rounded-lg text-xs font-semibold flex items-center gap-2 transition-colors cursor-pointer whitespace-nowrap ${
                channelTab === 'WHATSAPP'
                  ? 'bg-[#18181B] text-white shadow-xs'
                  : 'text-zinc-600 hover:text-[#18181B]'
              }`}
            >
              <MessageSquare className="w-3.5 h-3.5" />
              WhatsApp ({waAccounts.length})
            </button>
            <button
              onClick={() => setChannelTab('GMAIL')}
              className={`px-4 py-2 rounded-lg text-xs font-semibold flex items-center gap-2 transition-colors cursor-pointer whitespace-nowrap ${
                channelTab === 'GMAIL'
                  ? 'bg-[#5B5CE6] text-white shadow-xs'
                  : 'text-zinc-600 hover:text-[#18181B]'
              }`}
            >
              <Mail className="w-3.5 h-3.5" />
              Gmail ({gmailAccounts.length})
            </button>
          </div>
        </div>

        {channelTab === 'WHATSAPP' ? (
          <button
            onClick={() => void handleOpenWhatsAppQr()}
            className="px-4 py-2.5 rounded-xl bg-[#18181B] text-white text-xs font-semibold hover:bg-zinc-800 transition-colors flex items-center gap-2 cursor-pointer whitespace-nowrap self-start sm:self-auto"
          >
            <QrCode className="w-4 h-4" />
            Connect WhatsApp Number
          </button>
        ) : (
          <button
            onClick={() => void handleConnectGmail()}
            disabled={connectingGmail}
            className="px-4 py-2.5 rounded-xl bg-[#5B5CE6] text-white text-xs font-semibold hover:bg-[#494AD5] disabled:opacity-50 transition-colors flex items-center gap-2 cursor-pointer whitespace-nowrap self-start sm:self-auto"
          >
            <Plus className="w-4 h-4" />
            {connectingGmail ? 'Connecting Gmail...' : 'Connect Gmail Account'}
          </button>
        )}
      </div>

      {/* WhatsApp Panel */}
      {channelTab === 'WHATSAPP' && (
        <div className="space-y-5">
          {!whatsappSupported && (
            <div className="bg-amber-50 border border-amber-200 rounded-[20px] p-4 flex items-start gap-3 text-xs text-amber-900">
              <AlertTriangle className="w-4 h-4 text-amber-600 shrink-0 mt-0.5" />
              <div className="space-y-1">
                <p className="font-semibold">
                  WhatsApp QR pairing requires a persistent Node worker
                </p>
                <p className="text-amber-800/90 leading-relaxed">
                  Serverless deployments (such as Vercel) cannot keep long-lived WhatsApp WebSocket sessions open. Gmail outreach, CSV imports, Campaigns, Inbox, and Gemini AI run directly on Vercel. To enable WhatsApp QR pairing on Vercel, host the Node server separately and set <code className="px-1 py-0.5 rounded bg-amber-100 font-mono text-[11px]">WHATSAPP_SERVICE_URL</code> and <code className="px-1 py-0.5 rounded bg-amber-100 font-mono text-[11px]">VITE_WHATSAPP_WS_URL</code> in your Vercel environment variables.
                </p>
              </div>
            </div>
          )}

          {waAccounts.length === 0 ? (
            <div className="bg-white rounded-[24px] border border-black/[0.06] p-12 text-center">
              <QrCode className="w-10 h-10 text-zinc-300 mx-auto" />
              <h3 className="mt-3 text-base font-semibold text-[#18181B]">
                No WhatsApp devices linked
              </h3>
              <p className="mt-1 text-xs text-zinc-500 max-w-md mx-auto">
                Link 1 to 20+ WhatsApp numbers by scanning a live multi-device QR code. Sessions persist across refreshes and rotate automatically.
              </p>
              <button
                onClick={() => void handleOpenWhatsAppQr()}
                className="mt-5 px-5 py-2.5 rounded-xl bg-[#18181B] text-white text-xs font-semibold cursor-pointer"
              >
                Generate QR Code
              </button>
            </div>
          ) : (
            <div className="grid grid-cols-1 md:grid-cols-2 xl:grid-cols-3 gap-5">
              {waAccounts.map((acc) => {
                const live = waSessions[acc.sessionId];
                // The live worker is the source of truth. A saved "CONNECTED" row must never
                // claim a session is up when the server has no connected socket for it.
                const effectiveStatus =
                  live?.status === 'CONNECTED'
                    ? 'CONNECTED'
                    : live?.status === 'QR_REQUIRED'
                      ? 'QR_REQUIRED'
                      : live
                        ? 'DISCONNECTED'
                        : acc.status === 'CONNECTED'
                          ? 'OFFLINE'
                          : acc.status;
                const needsRescan = effectiveStatus !== 'CONNECTED';
                const pct = Math.min(100, Math.round((acc.sentToday / Math.max(1, acc.dailyLimit)) * 100));

                return (
                  <div
                    key={acc.id}
                    className="bg-white rounded-[22px] border border-black/[0.06] p-5 flex flex-col justify-between space-y-4"
                  >
                    <div className="flex items-start justify-between gap-3">
                      <div className="min-w-0">
                        <div className="flex items-center gap-2">
                          <span
                            className={`w-2 h-2 rounded-full ${
                              effectiveStatus === 'CONNECTED' ? 'bg-emerald-500' : 'bg-amber-500'
                            }`}
                          />
                          <span className="text-xs font-semibold text-zinc-500">
                            {effectiveStatus === 'CONNECTED'
                              ? 'Connected'
                              : effectiveStatus === 'OFFLINE'
                                ? 'Session offline'
                                : effectiveStatus.replace('_', ' ')}
                          </span>
                        </div>
                        <h3 className="mt-1 text-base font-bold text-[#18181B] truncate">
                          {live?.phoneNumber || acc.identifier}
                        </h3>
                        <p className="text-xs text-zinc-500 truncate">
                          {live?.pushName || acc.displayName}
                        </p>
                      </div>

                      <button
                        onClick={() => void toggleSenderActive(acc.id, !acc.isActive)}
                        className={`px-2.5 py-1 rounded-lg text-[11px] font-semibold cursor-pointer ${
                          acc.isActive ? 'bg-emerald-50 text-emerald-700' : 'bg-zinc-100 text-zinc-500'
                        }`}
                      >
                        {acc.isActive ? 'Rotating' : 'Paused'}
                      </button>
                    </div>

                    <div>
                      <div className="flex justify-between text-xs mb-1.5 tabular-nums">
                        <span className="text-zinc-500">Daily Quota</span>
                        <div className="flex items-center gap-1.5">
                          <span className="font-semibold text-[#18181B]">{acc.sentToday} /</span>
                          <input
                            type="number"
                            min={1}
                            max={1000}
                            aria-label={`Daily message limit for ${live?.phoneNumber || acc.identifier}`}
                            defaultValue={acc.dailyLimit}
                            onBlur={(e) => {
                              const val = Math.max(1, Math.min(1000, Number(e.target.value) || 45));
                              e.target.value = String(val);
                              if (val !== acc.dailyLimit) {
                                void updateSenderDailyLimit(acc.id, val);
                              }
                            }}
                            className="w-16 px-1.5 py-0.5 rounded-md border border-black/10 text-xs font-semibold text-right tabular-nums outline-none focus:border-emerald-500"
                          />
                          <span className="text-[11px] font-medium text-zinc-500">sent</span>
                        </div>
                      </div>
                      <div className="h-2 rounded-full bg-zinc-100 overflow-hidden">
                        <div
                          className="h-full bg-emerald-500 transition-all"
                          style={{ width: `${pct}%` }}
                        />
                      </div>
                      <div className="mt-2 flex flex-wrap gap-1.5">
                        {[20, 45, 80, 120].map((limit) => (
                          <button
                            key={limit}
                            type="button"
                            onClick={() => {
                              if (limit !== acc.dailyLimit) void updateSenderDailyLimit(acc.id, limit);
                            }}
                            className={`rounded-lg px-2 py-1 text-[11px] font-semibold cursor-pointer ${
                              acc.dailyLimit === limit
                                ? 'bg-emerald-50 text-emerald-700 border border-emerald-200'
                                : 'border border-black/10 text-zinc-600 hover:bg-zinc-50'
                            }`}
                          >
                            {limit}/day
                          </button>
                        ))}
                      </div>
                    </div>

                    <div className="pt-2 border-t border-black/5 flex items-center justify-between gap-2">
                      <div className="flex items-center gap-2">
                        <button
                          onClick={() => void handleOpenWhatsAppQr(acc.id)}
                          className="px-3 py-1.5 rounded-xl border border-black/10 text-xs font-medium hover:bg-zinc-50 cursor-pointer inline-flex items-center gap-1"
                        >
                          <QrCode className="w-3.5 h-3.5" />
                          {effectiveStatus === 'CONNECTED'
                            ? 'Show Session'
                            : needsRescan
                              ? 'Reconnect / Scan QR'
                              : 'Scan QR'}
                        </button>
                        {effectiveStatus === 'CONNECTED' && (
                          <button
                            onClick={() => void disconnectWhatsAppSession(acc.id, acc.sessionId)}
                            className="px-3 py-1.5 rounded-xl border border-black/10 text-xs font-medium text-zinc-600 hover:bg-zinc-50 cursor-pointer"
                          >
                            Disconnect
                          </button>
                        )}
                      </div>
                      <button
                        onClick={() => setConfirmDeleteAccount(acc)}
                        className="p-2 rounded-xl text-zinc-400 hover:text-red-600 hover:bg-red-50 cursor-pointer"
                        title="Remove account"
                      >
                        <Trash2 className="w-4 h-4" />
                      </button>
                    </div>
                  </div>
                );
              })}
            </div>
          )}
        </div>
      )}

      {/* Gmail Panel */}
      {channelTab === 'GMAIL' && (
        <div className="space-y-5">
          {gmailAccounts.length === 0 ? (
            <div className="bg-white rounded-[24px] border border-black/[0.06] p-12 text-center">
              <Mail className="w-10 h-10 text-zinc-300 mx-auto" />
              <h3 className="mt-3 text-base font-semibold text-[#18181B]">
                No Gmail accounts connected
              </h3>
              <p className="mt-1 text-xs text-zinc-500 max-w-md mx-auto">
                Sign in with Google once to connect an account for campaigns and inbox access.
              </p>
              <button
                onClick={() => void handleConnectGmail()}
                className="mt-5 px-5 py-2.5 rounded-xl bg-[#5B5CE6] text-white text-xs font-semibold cursor-pointer"
              >
                Connect First Gmail Account
              </button>
            </div>
          ) : (
            <div className="grid grid-cols-1 md:grid-cols-2 xl:grid-cols-3 gap-5">
              {gmailAccounts.map((acc) => {
                const connected = connections.accountIds.includes(acc.id);
                const inboxEnabled = connections.inboxAccountIds.includes(acc.id);
                const pct = Math.min(100, Math.round((acc.sentToday / Math.max(1, acc.dailyLimit)) * 100));

                return (
                  <div
                    key={acc.id}
                    className="bg-white rounded-[22px] border border-black/[0.06] p-5 flex flex-col justify-between space-y-4"
                  >
                    <div className="flex items-start justify-between gap-3">
                      <div className="flex items-center gap-3 min-w-0">
                        {acc.photoUrl ? (
                          <img
                            src={acc.photoUrl}
                            alt={acc.displayName}
                            referrerPolicy="no-referrer"
                            className="w-10 h-10 rounded-full object-cover border border-black/10 shrink-0"
                          />
                        ) : (
                          <div className="w-10 h-10 rounded-full bg-[#5B5CE6]/10 text-[#5B5CE6] text-xs font-bold flex items-center justify-center shrink-0">
                            {acc.identifier.slice(0, 2).toUpperCase()}
                          </div>
                        )}
                        <div className="min-w-0">
                          <h3 className="text-sm font-bold text-[#18181B] truncate">{acc.identifier}</h3>
                          <p className="text-xs text-zinc-500 truncate">{acc.displayName}</p>
                        </div>
                      </div>

                      <button
                        onClick={() => void toggleSenderActive(acc.id, !acc.isActive)}
                        className={`px-2.5 py-1 rounded-lg text-[11px] font-semibold cursor-pointer shrink-0 ${
                          acc.isActive ? 'bg-[#5B5CE6]/10 text-[#5B5CE6]' : 'bg-zinc-100 text-zinc-500'
                        }`}
                      >
                        {acc.isActive ? 'In Rotation' : 'Paused'}
                      </button>
                    </div>

                    <div className="flex flex-wrap items-center justify-between gap-2 text-xs">
                      <span className={connected ? 'font-semibold text-emerald-700' : 'text-zinc-500'}>
                        {connected ? (inboxEnabled ? 'Connected' : 'Connected · sending only') : 'Disconnected'}
                      </span>
                      <div className="flex flex-wrap gap-3">
                        {!inboxEnabled && (
                          <button type="button" disabled={connectingGmail}
                            onClick={() => void handleConnectGmail(acc.id)}
                            className="font-semibold text-[#5B5CE6] hover:underline disabled:opacity-50">
                            {connected ? 'Allow inbox access' : 'Connect Gmail'}
                          </button>
                        )}
                        {connected && (
                          <button type="button" onClick={() => void disconnectGmail(acc)}
                            className="text-zinc-600 hover:underline">Disconnect</button>
                        )}
                      </div>
                    </div>

                    <div>
                      <div className="flex justify-between text-xs mb-1.5 tabular-nums">
                        <span className="text-zinc-500">Daily Email Cap</span>
                        <div className="flex items-center gap-1.5">
                          <span className="font-semibold text-[#18181B]">{acc.sentToday} /</span>
                          <input
                            type="number"
                            min={1}
                            max={500}
                            defaultValue={acc.dailyLimit}
                            onBlur={(e) => {
                              const val = Math.max(1, Math.min(500, Number(e.target.value) || 50));
                              if (val !== acc.dailyLimit) {
                                void updateSenderDailyLimit(acc.id, val);
                              }
                            }}
                            className="w-14 px-1.5 py-0.5 rounded-md border border-black/10 text-xs font-semibold text-right tabular-nums"
                          />
                        </div>
                      </div>
                      <div className="h-2 rounded-full bg-zinc-100 overflow-hidden">
                        <div
                          className="h-full bg-[#5B5CE6] transition-all"
                          style={{ width: `${pct}%` }}
                        />
                      </div>
                    </div>

                    <div className="pt-2 border-t border-black/5 flex items-center justify-between text-xs text-zinc-500">
                      <span>Saved in database</span>
                      <button
                        onClick={() => setConfirmDeleteAccount(acc)}
                        className="p-2 rounded-xl text-zinc-400 hover:text-red-600 hover:bg-red-50 cursor-pointer"
                        title="Delete Gmail account from database"
                      >
                        <Trash2 className="w-4 h-4" />
                      </button>
                    </div>
                  </div>
                );
              })}
            </div>
          )}
        </div>
      )}

      {/* Rotation & Anti-Ban Safeguards Card */}
      {settings && (
        <div className="bg-white rounded-[22px] border border-black/[0.06] p-6">
          <div className="flex items-center gap-2 mb-4">
            <ShieldCheck className="w-5 h-5 text-[#5B5CE6]" />
            <h3 className="text-base font-bold text-[#18181B]">
              {channelTab === 'WHATSAPP' ? 'WhatsApp' : 'Gmail'} Rotation & Anti-Ban Settings
            </h3>
          </div>

          <div className="grid grid-cols-1 md:grid-cols-3 gap-5">
            <div>
              <label className="block text-xs font-semibold text-zinc-700 mb-1.5">
                Rotation Strategy
              </label>
              <select
                value={settings.rotationStrategy}
                onChange={(e) =>
                  void saveSettings({
                    rotationStrategy: e.target.value as 'ROUND_ROBIN' | 'LEAST_USED' | 'WEIGHTED',
                  })
                }
                className="w-full h-10 px-3 rounded-xl border border-black/10 text-xs font-medium bg-white"
              >
                <option value="ROUND_ROBIN">Round-Robin Rotation</option>
                <option value="LEAST_USED">Least-Used Quota First</option>
                <option value="WEIGHTED">Weighted Distribution</option>
              </select>
            </div>

            <div>
              <label className="block text-xs font-semibold text-zinc-700 mb-1.5">
                Sticky-Sender Lock
              </label>
              <button
                onClick={() => void saveSettings({ stickySenderEnabled: !settings.stickySenderEnabled })}
                className={`w-full h-10 px-3.5 rounded-xl border text-xs font-semibold flex items-center justify-between cursor-pointer ${
                  settings.stickySenderEnabled
                    ? 'border-[#5B5CE6]/40 bg-[#5B5CE6]/5 text-[#5B5CE6]'
                    : 'border-black/10 text-zinc-500'
                }`}
              >
                <span>Keep same sender for follow-ups</span>
                <span>{settings.stickySenderEnabled ? 'ON' : 'OFF'}</span>
              </button>
            </div>

            <div>
              <label className="block text-xs font-semibold text-zinc-700 mb-1.5">
                Randomized Delay Range (sec)
              </label>
              <div className="flex items-center gap-2">
                <input
                  type="number"
                  min={5}
                  defaultValue={settings.delayMinSec}
                  onBlur={(e) => {
                    const val = Math.max(5, Number(e.target.value) || 30);
                    if (val !== settings.delayMinSec) {
                      void saveSettings({ delayMinSec: val });
                    }
                  }}
                  className="w-full h-10 px-3 rounded-xl border border-black/10 text-xs tabular-nums"
                />
                <span className="text-xs text-zinc-400">to</span>
                <input
                  type="number"
                  min={settings.delayMinSec}
                  defaultValue={settings.delayMaxSec}
                  onBlur={(e) => {
                    const val = Math.max(settings.delayMinSec, Number(e.target.value) || 120);
                    if (val !== settings.delayMaxSec) {
                      void saveSettings({ delayMaxSec: val });
                    }
                  }}
                  className="w-full h-10 px-3 rounded-xl border border-black/10 text-xs tabular-nums"
                />
              </div>
            </div>
          </div>
        </div>
      )}

      {/* WhatsApp QR Pairing Modal */}
      {qrModalSessionId && (
        <div className="fixed inset-0 z-50 bg-black/50 backdrop-blur-xs flex items-center justify-center p-4">
          <div className="bg-white rounded-[24px] border border-black/10 shadow-2xl max-w-md w-full p-6 text-center space-y-4">
            <div className="flex items-center justify-between">
              <h3 className="text-base font-bold text-[#18181B]">Pair WhatsApp Multi-Device</h3>
              <button
                onClick={() => setQrModalSessionId(null)}
                className="p-1.5 rounded-lg hover:bg-zinc-100 text-zinc-500 cursor-pointer"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            {activeQrSession?.status === 'CONNECTED' ? (
              <div className="py-8 space-y-2">
                <CheckCircle2 className="w-12 h-12 text-emerald-500 mx-auto" />
                <p className="text-sm font-bold text-[#18181B]">
                  Connected: {activeQrSession.phoneNumber}
                </p>
                <p className="text-xs text-zinc-500">Added to your WhatsApp rotation pool.</p>
              </div>
            ) : activeQrSession?.qrDataUrl ? (
              <div className="space-y-3">
                <div className="inline-block p-3 rounded-2xl border border-black/10 bg-white">
                  <img
                    src={activeQrSession.qrDataUrl}
                    alt="WhatsApp Multi-Device QR Code"
                    className="w-56 h-56 mx-auto"
                  />
                </div>
                <p className="text-xs text-zinc-600">
                  Open WhatsApp on your phone → <strong>Settings → Linked Devices → Link a Device</strong> and scan this QR code.
                </p>
              </div>
            ) : activeQrSession?.status === 'ERROR' ? (
              <div className="p-4 rounded-2xl bg-red-50 border border-red-200 text-xs text-red-700 space-y-2">
                <AlertTriangle className="w-6 h-6 mx-auto text-red-500" />
                <p className="font-semibold">Unable to reach WhatsApp Web Socket</p>
                <p>{activeQrSession.errorMessage}</p>
              </div>
            ) : (
              <div className="py-10 space-y-2">
                <RefreshCw className="w-8 h-8 text-[#5B5CE6] animate-spin mx-auto" />
                <p className="text-xs text-zinc-500">Generating multi-device QR code...</p>
              </div>
            )}
          </div>
        </div>
      )}

      {/* Delete Confirmation Dialog */}
      {confirmDeleteAccount && (
        <div className="fixed inset-0 z-50 bg-black/45 flex items-center justify-center p-4">
          <div className="bg-white rounded-2xl border border-black/10 shadow-xl max-w-sm w-full p-6 space-y-4">
            <h3 className="text-base font-bold text-[#18181B]">Remove Sender Account?</h3>
            <p className="text-xs text-zinc-600">
              Remove <strong>{confirmDeleteAccount.identifier}</strong> ({confirmDeleteAccount.channel}) from your rotation pool and database? This cannot be undone.
            </p>
            <div className="flex justify-end gap-2.5">
              <button
                onClick={() => setConfirmDeleteAccount(null)}
                className="px-4 py-2 rounded-xl border border-black/10 text-xs font-medium cursor-pointer"
              >
                Cancel
              </button>
              <button
                onClick={async () => {
                  await removeSenderAccount(confirmDeleteAccount.id);
                  setConfirmDeleteAccount(null);
                }}
                className="px-4 py-2 rounded-xl bg-red-600 text-white text-xs font-semibold cursor-pointer"
              >
                Delete Account
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
