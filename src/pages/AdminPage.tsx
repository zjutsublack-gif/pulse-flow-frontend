import { useCallback, useEffect, useMemo, useState } from 'react';
import {
  ShieldCheck,
  ShieldOff,
  UserPlus,
  Trash2,
  RefreshCw,
  Search,
  X,
  BadgeCheck,
  Clock,
} from 'lucide-react';
import { apiFetch } from '../lib/backend.ts';
import { useWorkspace } from '../context/WorkspaceContext.tsx';

interface AdminUserRow {
  uid: string;
  email: string;
  displayName: string;
  disabled: boolean;
  emailVerified: boolean;
  createdAt: string | null;
  lastSignInAt: string | null;
  providers: string[];
  isAdmin: boolean;
}

const PROVIDER_LABELS: Record<string, string> = {
  'google.com': 'Google',
  password: 'Email',
};

function providerLabel(providerId: string) {
  return PROVIDER_LABELS[providerId] || providerId;
}

function formatDate(value: string | null) {
  if (!value) return '—';
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return '—';
  return date.toLocaleDateString(undefined, { year: 'numeric', month: 'short', day: 'numeric' });
}

async function readJson(response: Response) {
  const payload = await response.json().catch(() => ({}));
  if (!response.ok) {
    throw new Error(
      typeof payload?.error === 'string' ? payload.error : 'The request could not be completed',
    );
  }
  return payload;
}

export function AdminPage() {
  const { isAdmin, user, notify } = useWorkspace();
  const [users, setUsers] = useState<AdminUserRow[]>([]);
  const [loading, setLoading] = useState(true);
  const [refreshing, setRefreshing] = useState(false);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [query, setQuery] = useState('');
  const [pendingUid, setPendingUid] = useState<string | null>(null);
  const [deleteTarget, setDeleteTarget] = useState<AdminUserRow | null>(null);
  const [createOpen, setCreateOpen] = useState(false);
  const [form, setForm] = useState({ email: '', password: '', displayName: '' });
  const [formError, setFormError] = useState<string | null>(null);
  const [creating, setCreating] = useState(false);

  const loadUsers = useCallback(async (mode: 'initial' | 'refresh' = 'initial') => {
    if (mode === 'initial') setLoading(true);
    else setRefreshing(true);
    setLoadError(null);
    try {
      const payload = await readJson(await apiFetch('/api/admin/users'));
      setUsers(Array.isArray(payload.users) ? (payload.users as AdminUserRow[]) : []);
    } catch (error) {
      setLoadError(error instanceof Error ? error.message : 'User accounts could not load');
    } finally {
      setLoading(false);
      setRefreshing(false);
    }
  }, []);

  useEffect(() => {
    if (!isAdmin) {
      setLoading(false);
      return;
    }
    void loadUsers('initial');
  }, [isAdmin, loadUsers]);

  const filtered = useMemo(() => {
    const q = query.trim().toLowerCase();
    if (!q) return users;
    return users.filter(
      (row) =>
        row.email.toLowerCase().includes(q) ||
        row.displayName.toLowerCase().includes(q) ||
        row.providers.some((provider) => providerLabel(provider).toLowerCase().includes(q)),
    );
  }, [query, users]);

  const stats = useMemo(
    () => ({
      total: users.length,
      blocked: users.filter((row) => row.disabled).length,
      admins: users.filter((row) => row.isAdmin).length,
    }),
    [users],
  );

  const toggleDisabled = async (row: AdminUserRow) => {
    if (pendingUid) return;
    setPendingUid(row.uid);
    const nextDisabled = !row.disabled;
    try {
      const updated = await readJson(
        await apiFetch(`/api/admin/users/${encodeURIComponent(row.uid)}/status`, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ disabled: nextDisabled }),
        }),
      );
      setUsers((current) =>
        current.map((item) => (item.uid === row.uid ? { ...item, ...(updated as AdminUserRow) } : item)),
      );
      notify(nextDisabled ? `Blocked ${row.email}` : `Enabled ${row.email}`, 'success');
    } catch (error) {
      notify(error instanceof Error ? error.message : 'Account could not be updated', 'error');
    } finally {
      setPendingUid(null);
    }
  };

  const confirmDelete = async () => {
    if (!deleteTarget || pendingUid) return;
    const target = deleteTarget;
    setPendingUid(target.uid);
    try {
      await readJson(
        await apiFetch(`/api/admin/users/${encodeURIComponent(target.uid)}/delete`, { method: 'POST' }),
      );
      setUsers((current) => current.filter((item) => item.uid !== target.uid));
      notify(`Removed ${target.email}`, 'success');
      setDeleteTarget(null);
    } catch (error) {
      notify(error instanceof Error ? error.message : 'Account could not be removed', 'error');
    } finally {
      setPendingUid(null);
    }
  };

  const submitCreate = async () => {
    if (creating) return;
    setFormError(null);
    const email = form.email.trim();
    if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) {
      setFormError('Enter a valid email address.');
      return;
    }
    if (form.password.length < 8) {
      setFormError('Choose a password with at least 8 characters.');
      return;
    }
    setCreating(true);
    try {
      const created = (await readJson(
        await apiFetch('/api/admin/users', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ email, password: form.password, displayName: form.displayName }),
        }),
      )) as AdminUserRow;
      setUsers((current) => [created, ...current.filter((item) => item.uid !== created.uid)]);
      notify(`Created account for ${created.email}`, 'success');
      setForm({ email: '', password: '', displayName: '' });
      setCreateOpen(false);
    } catch (error) {
      setFormError(error instanceof Error ? error.message : 'Account could not be created');
    } finally {
      setCreating(false);
    }
  };

  if (!isAdmin) {
    return (
      <div className="bg-white rounded-[24px] border border-black/[0.06] p-12 text-center">
        <ShieldOff className="w-10 h-10 text-zinc-300 mx-auto" />
        <h2 className="mt-3 text-base font-semibold text-[#18181B]">Administrator access required</h2>
        <p className="mt-1 text-xs text-zinc-500">
          This page is limited to accounts listed in the backend’s <code className="font-mono">ADMIN_EMAILS</code> setting.
        </p>
      </div>
    );
  }

  return (
    <div className="space-y-5">
      <div className="bg-white rounded-[22px] border border-black/[0.06] p-6 flex flex-col gap-5 md:flex-row md:items-center md:justify-between">
        <div>
          <h2 className="text-lg font-bold text-[#18181B] flex items-center gap-2">
            <ShieldCheck className="w-[18px] h-[18px] text-[#5B5CE6]" />
            Account administration
          </h2>
          <p className="text-xs text-zinc-500 mt-0.5">
            Create accounts, block sign-in, and restore access for everyone using this workspace.
          </p>
        </div>
        <div className="flex items-center gap-2">
          <button
            type="button"
            onClick={() => void loadUsers('refresh')}
            disabled={refreshing}
            className="px-3.5 py-2 rounded-xl bg-white border border-black/10 text-xs font-medium text-[#18181B] hover:bg-zinc-50 transition-colors flex items-center gap-1.5 cursor-pointer disabled:opacity-50"
          >
            <RefreshCw className={`w-3.5 h-3.5 ${refreshing ? 'animate-spin' : ''}`} />
            Refresh
          </button>
          <button
            type="button"
            onClick={() => {
              setFormError(null);
              setCreateOpen(true);
            }}
            className="px-3.5 py-2 rounded-xl bg-[#18181B] text-white text-xs font-semibold hover:bg-zinc-800 transition-colors flex items-center gap-1.5 cursor-pointer"
          >
            <UserPlus className="w-3.5 h-3.5" />
            Create account
          </button>
        </div>
      </div>

      <div className="grid grid-cols-3 gap-3">
        {[
          { label: 'Accounts', value: stats.total },
          { label: 'Blocked', value: stats.blocked },
          { label: 'Admins', value: stats.admins },
        ].map((card) => (
          <div key={card.label} className="bg-white rounded-[18px] border border-black/[0.06] px-4 py-3.5">
            <p className="text-[11px] text-zinc-400">{card.label}</p>
            <p className="text-xl font-bold tabular-nums text-[#18181B]">{card.value}</p>
          </div>
        ))}
      </div>

      <div className="bg-white rounded-[22px] border border-black/[0.06] overflow-hidden">
        <div className="px-4 py-3 border-b border-black/5 flex items-center gap-3">
          <div className="relative flex-1 max-w-sm">
            <Search className="w-4 h-4 text-zinc-400 absolute left-3.5 top-1/2 -translate-y-1/2 pointer-events-none" />
            <input
              type="text"
              value={query}
              onChange={(event) => setQuery(event.target.value)}
              placeholder="Search by email, name, or provider..."
              className="w-full h-9 pl-9 pr-4 rounded-xl bg-[#F5F5F7] text-xs text-[#18181B] placeholder:text-zinc-400 border border-transparent focus:border-[#5B5CE6]/40 focus:bg-white outline-none transition-all"
            />
          </div>
          <span className="text-[11px] text-zinc-500 tabular-nums ml-auto">
            {filtered.length.toLocaleString()} of {users.length.toLocaleString()} shown
          </span>
        </div>

        {loading ? (
          <p className="px-4 py-8 text-xs text-zinc-500" role="status">
            Loading accounts…
          </p>
        ) : loadError ? (
          <div className="px-4 py-8 text-center">
            <p className="text-xs font-medium text-red-700">{loadError}</p>
            <button
              type="button"
              onClick={() => void loadUsers('initial')}
              className="mt-3 px-3.5 py-2 rounded-xl bg-[#18181B] text-white text-xs font-semibold cursor-pointer"
            >
              Try again
            </button>
          </div>
        ) : filtered.length === 0 ? (
          <p className="px-4 py-8 text-xs text-zinc-500">
            {users.length === 0 ? 'No accounts yet. Create the first one.' : `No accounts match “${query}”.`}
          </p>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full text-left text-xs">
              <thead className="bg-[#FAFAFB] text-[11px] uppercase tracking-wide text-zinc-400">
                <tr>
                  <th className="px-4 py-2.5 font-semibold">Account</th>
                  <th className="px-4 py-2.5 font-semibold">Sign-in</th>
                  <th className="px-4 py-2.5 font-semibold">Created</th>
                  <th className="px-4 py-2.5 font-semibold">Status</th>
                  <th className="px-4 py-2.5 font-semibold text-right">Actions</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-black/5">
                {filtered.map((row) => {
                  const isSelf = row.email.toLowerCase() === (user?.email || '').toLowerCase();
                  const locked = row.isAdmin || isSelf;
                  return (
                    <tr key={row.uid} className="hover:bg-zinc-50/60">
                      <td className="px-4 py-3">
                        <div className="flex items-center gap-2.5 min-w-0">
                          <div className="w-8 h-8 rounded-full bg-[#18181B] text-white text-[10px] font-semibold flex items-center justify-center shrink-0">
                            {(row.displayName || row.email).slice(0, 2).toUpperCase()}
                          </div>
                          <div className="min-w-0">
                            <p className="font-semibold text-[#18181B] truncate flex items-center gap-1.5">
                              {row.email}
                              {row.isAdmin && (
                                <span className="px-1.5 py-0.5 rounded-md bg-[#5B5CE6]/10 text-[#5B5CE6] text-[9px] font-bold uppercase">
                                  Admin
                                </span>
                              )}
                            </p>
                            <p className="text-[11px] text-zinc-500 truncate">
                              {row.displayName || 'No display name'}
                              {isSelf ? ' · you' : ''}
                            </p>
                          </div>
                        </div>
                      </td>
                      <td className="px-4 py-3">
                        <div className="flex flex-wrap gap-1">
                          {(row.providers.length > 0 ? row.providers : ['password']).map((provider) => (
                            <span
                              key={provider}
                              className="px-1.5 py-0.5 rounded-md bg-zinc-100 text-[10px] font-medium text-zinc-600"
                            >
                              {providerLabel(provider)}
                            </span>
                          ))}
                        </div>
                      </td>
                      <td className="px-4 py-3 text-zinc-500 tabular-nums whitespace-nowrap">
                        <span className="inline-flex items-center gap-1">
                          <Clock className="w-3 h-3" />
                          {formatDate(row.createdAt)}
                        </span>
                        {row.emailVerified && (
                          <span className="ml-2 inline-flex items-center gap-1 text-emerald-600">
                            <BadgeCheck className="w-3 h-3" />
                            Verified
                          </span>
                        )}
                      </td>
                      <td className="px-4 py-3">
                        <span
                          className={`inline-flex items-center gap-1 px-2 py-0.5 rounded-full text-[10px] font-semibold ${
                            row.disabled
                              ? 'bg-red-50 text-red-700'
                              : 'bg-emerald-50 text-emerald-700'
                          }`}
                        >
                          {row.disabled ? 'Blocked' : 'Active'}
                        </span>
                      </td>
                      <td className="px-4 py-3">
                        <div className="flex items-center justify-end gap-1.5">
                          <button
                            type="button"
                            onClick={() => void toggleDisabled(row)}
                            disabled={locked || pendingUid === row.uid}
                            title={
                              locked
                                ? 'Administrator accounts cannot be blocked'
                                : row.disabled
                                  ? 'Allow this account to sign in again'
                                  : 'Block this account and end its sessions'
                            }
                            className={`px-2.5 py-1.5 rounded-lg border text-[11px] font-semibold transition-colors cursor-pointer disabled:opacity-40 disabled:cursor-not-allowed ${
                              row.disabled
                                ? 'border-emerald-200 bg-emerald-50 text-emerald-700 hover:bg-emerald-100'
                                : 'border-amber-200 bg-amber-50 text-amber-800 hover:bg-amber-100'
                            }`}
                          >
                            {row.disabled ? 'Enable' : 'Block'}
                          </button>
                          <button
                            type="button"
                            onClick={() => setDeleteTarget(row)}
                            disabled={locked || pendingUid === row.uid}
                            title={locked ? 'Administrator accounts cannot be deleted' : 'Delete this account'}
                            className="p-1.5 rounded-lg border border-black/10 text-zinc-500 hover:text-red-600 hover:bg-red-50 transition-colors cursor-pointer disabled:opacity-40 disabled:cursor-not-allowed"
                          >
                            <Trash2 className="w-3.5 h-3.5" />
                          </button>
                        </div>
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        )}
      </div>

      {createOpen && (
        <div className="fixed inset-0 z-50 bg-black/30 flex items-center justify-center p-4" role="dialog" aria-modal="true">
          <div className="w-full max-w-md bg-white rounded-[24px] border border-black/10 shadow-2xl p-6 space-y-4">
            <div className="flex items-start justify-between">
              <div>
                <h3 className="text-base font-bold text-[#18181B]">Create account</h3>
                <p className="text-xs text-zinc-500 mt-0.5">
                  The person signs in with this email and password, then can change it later.
                </p>
              </div>
              <button
                type="button"
                onClick={() => setCreateOpen(false)}
                className="p-1.5 rounded-lg text-zinc-400 hover:text-zinc-700 hover:bg-zinc-100 cursor-pointer"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            <form
              className="space-y-3"
              onSubmit={(event) => {
                event.preventDefault();
                void submitCreate();
              }}
            >
              <label className="block">
                <span className="block mb-1.5 text-[11px] font-semibold uppercase tracking-wide text-zinc-500">
                  Email
                </span>
                <input
                  type="email"
                  value={form.email}
                  onChange={(event) => setForm((current) => ({ ...current, email: event.target.value }))}
                  required
                  placeholder="teammate@company.com"
                  className="w-full h-10 px-3 rounded-xl bg-[#F5F5F7] text-sm border border-transparent focus:border-[#5B5CE6]/40 focus:bg-white outline-none transition-all"
                />
              </label>
              <label className="block">
                <span className="block mb-1.5 text-[11px] font-semibold uppercase tracking-wide text-zinc-500">
                  Name
                </span>
                <input
                  type="text"
                  value={form.displayName}
                  onChange={(event) => setForm((current) => ({ ...current, displayName: event.target.value }))}
                  placeholder="Optional"
                  className="w-full h-10 px-3 rounded-xl bg-[#F5F5F7] text-sm border border-transparent focus:border-[#5B5CE6]/40 focus:bg-white outline-none transition-all"
                />
              </label>
              <label className="block">
                <span className="block mb-1.5 text-[11px] font-semibold uppercase tracking-wide text-zinc-500">
                  Temporary password
                </span>
                <input
                  type="text"
                  value={form.password}
                  onChange={(event) => setForm((current) => ({ ...current, password: event.target.value }))}
                  required
                  minLength={8}
                  placeholder="At least 8 characters"
                  className="w-full h-10 px-3 rounded-xl bg-[#F5F5F7] text-sm font-mono border border-transparent focus:border-[#5B5CE6]/40 focus:bg-white outline-none transition-all"
                />
              </label>

              {formError && (
                <p role="alert" className="rounded-xl bg-red-50 border border-red-200 px-3 py-2 text-xs font-medium text-red-700">
                  {formError}
                </p>
              )}

              <div className="flex items-center justify-end gap-2 pt-1">
                <button
                  type="button"
                  onClick={() => setCreateOpen(false)}
                  className="px-3.5 py-2 rounded-xl border border-black/10 text-xs font-medium text-[#18181B] hover:bg-zinc-50 cursor-pointer"
                >
                  Cancel
                </button>
                <button
                  type="submit"
                  disabled={creating}
                  className="px-3.5 py-2 rounded-xl bg-[#18181B] text-white text-xs font-semibold hover:bg-zinc-800 cursor-pointer disabled:opacity-50"
                >
                  {creating ? 'Creating…' : 'Create account'}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      {deleteTarget && (
        <div className="fixed inset-0 z-50 bg-black/30 flex items-center justify-center p-4" role="dialog" aria-modal="true">
          <div className="w-full max-w-sm bg-white rounded-[24px] border border-black/10 shadow-2xl p-6 space-y-4">
            <h3 className="text-base font-bold text-[#18181B]">Delete this account?</h3>
            <p className="text-xs text-zinc-500 leading-relaxed">
              <span className="font-semibold text-[#18181B]">{deleteTarget.email}</span> loses access immediately and
              cannot sign in again. Create a new account if you need to restore access.
            </p>
            <div className="flex items-center justify-end gap-2">
              <button
                type="button"
                onClick={() => setDeleteTarget(null)}
                className="px-3.5 py-2 rounded-xl border border-black/10 text-xs font-medium text-[#18181B] hover:bg-zinc-50 cursor-pointer"
              >
                Keep account
              </button>
              <button
                type="button"
                onClick={() => void confirmDelete()}
                disabled={pendingUid === deleteTarget.uid}
                className="px-3.5 py-2 rounded-xl bg-red-600 text-white text-xs font-semibold hover:bg-red-700 cursor-pointer disabled:opacity-50"
              >
                {pendingUid === deleteTarget.uid ? 'Deleting…' : 'Delete account'}
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
