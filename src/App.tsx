import { LegalPage } from './pages/LegalPage';
import { LegalFooter } from './components/LegalFooter';
import { lazy, Suspense, useEffect, useState } from 'react';
import { ErrorBoundary } from './components/ErrorBoundary.tsx';
import { WorkspaceProvider, useWorkspace } from './context/WorkspaceContext.tsx';
import { AppShell } from './components/AppShell.tsx';
import { DashboardPage } from './pages/DashboardPage.tsx';
import type { NavPage } from './types/index.ts';

const WorkspaceMigrationPage = lazy(() => import('./pages/WorkspaceMigrationPage').then((module) => ({ default: module.WorkspaceMigrationPage })));
const PipelinePage = lazy(() => import('./pages/PipelinePage.tsx').then((module) => ({ default: module.PipelinePage })));
const ClientsPage = lazy(() => import('./pages/ClientsPage.tsx').then((module) => ({ default: module.ClientsPage })));
const LeadsPage = lazy(() => import('./pages/LeadsPage.tsx').then((module) => ({ default: module.LeadsPage })));
const SalesFunnelPage = lazy(() => import('./pages/SalesFunnelPage.tsx').then((module) => ({ default: module.SalesFunnelPage })));
const AccountsPage = lazy(() => import('./pages/AccountsPage.tsx').then((module) => ({ default: module.AccountsPage })));
const CampaignsPage = lazy(() => import('./pages/CampaignsPage.tsx').then((module) => ({ default: module.CampaignsPage })));
const AutomationsPage = lazy(() => import('./pages/AutomationsPage.tsx').then((module) => ({ default: module.AutomationsPage })));
const InboxPage = lazy(() => import('./pages/InboxPage.tsx').then((module) => ({ default: module.InboxPage })));
const SettingsPage = lazy(() => import('./pages/SettingsPage.tsx').then((module) => ({ default: module.SettingsPage })));
const CsvImporterModal = lazy(() => import('./components/CsvImporterModal.tsx').then((module) => ({ default: module.CsvImporterModal })));

function LoadingView() {
  return <p className="px-4 py-6 text-sm text-zinc-500" role="status">Loading…</p>;
}

function WorkspaceApp() {
  const { user, authReady, handleSignIn } = useWorkspace();
  const [activePage, setActivePage] = useState<NavPage>(() => new URLSearchParams(window.location.search).get('view') === 'gmail-accounts' ? 'accounts' : 'dashboard');
  const [csvModalOpen, setCsvModalOpen] = useState(false);
  const [csvModalMinimized, setCsvModalMinimized] = useState(false);
  const [globalSearch, setGlobalSearch] = useState('');
  const [signingIn, setSigningIn] = useState(false);

  const openCsvModal = () => {
    setCsvModalOpen(true);
    setCsvModalMinimized(false);
  };

  if (!authReady) {
    return (
      <div className="min-h-screen bg-[#F5F5F7] flex items-center justify-center">
        <p className="text-xs font-medium text-zinc-500">Connecting workspace...</p>
      </div>
    );
  }

  if (!user) {
    return (
      <div className="min-h-screen bg-[#F5F5F7] flex flex-col items-center justify-center p-6">
        <div className="max-w-md w-full bg-white rounded-[28px] border border-black/[0.06] shadow-xl p-8 text-center space-y-6">
          <div className="w-12 h-12 rounded-2xl bg-[#18181B] text-white flex items-center justify-center mx-auto">
            <svg viewBox="0 0 32 32" className="w-6 h-6" fill="none">
              <path
                d="M16 4V28M5.6 10L26.4 22M26.4 10L5.6 22"
                stroke="currentColor"
                strokeWidth="3.2"
                strokeLinecap="round"
              />
            </svg>
          </div>

          <div>
            <h1 className="text-2xl font-bold tracking-tight text-[#18181B]">PulseFlow AI</h1>
            <p className="mt-2 text-xs text-zinc-500 leading-relaxed">
              Sign in with Google to save your uploaded Google Maps lead lists, WhatsApp &amp; Gmail sender accounts, live campaigns, inbox threads, and permanent exclusion logs across sessions.
            </p>
          </div>

          <button
            onClick={async () => {
              setSigningIn(true);
              try {
                await handleSignIn();
              } finally {
                setSigningIn(false);
              }
            }}
            disabled={signingIn}
            className="w-full h-11 rounded-xl border border-black/15 bg-white hover:bg-zinc-50 transition-colors flex items-center justify-center gap-3 text-sm font-medium text-[#18181B] cursor-pointer disabled:opacity-50"
          >
            <svg viewBox="0 0 48 48" className="w-5 h-5">
              <path
                fill="#EA4335"
                d="M24 9.5c3.54 0 6.71 1.22 9.21 3.6l6.85-6.85C35.9 2.38 30.47 0 24 0 14.62 0 6.51 5.38 2.56 13.22l7.98 6.19C12.43 13.72 17.74 9.5 24 9.5z"
              />
              <path
                fill="#4285F4"
                d="M46.98 24.55c0-1.57-.15-3.09-.38-4.55H24v9.02h12.94c-.58 2.96-2.26 5.48-4.78 7.18l7.73 6c4.51-4.18 7.09-10.36 7.09-17.65z"
              />
              <path
                fill="#FBBC05"
                d="M10.53 28.59c-.48-1.45-.76-2.99-.76-4.59s.27-3.14.76-4.59l-7.98-6.19C.92 16.46 0 20.12 0 24c0 3.88.92 7.54 2.56 10.78l7.97-6.19z"
              />
              <path
                fill="#34A853"
                d="M24 48c6.48 0 11.93-2.13 15.89-5.81l-7.73-6c-2.15 1.45-4.92 2.3-8.16 2.3-6.26 0-11.57-4.22-13.47-9.91l-7.98 6.19C6.51 42.62 14.62 48 24 48z"
              />
            </svg>
            <span>{signingIn ? 'Signing in...' : 'Sign in with Google'}</span>
          </button>
        </div>
        <LegalFooter />
      </div>
    );
  }

  return (
    <AppShell
      activePage={activePage}
      onNavigate={setActivePage}
      onOpenCsvModal={openCsvModal}
      globalSearch={globalSearch}
      onGlobalSearchChange={setGlobalSearch}
    >
      <Suspense fallback={<LoadingView /> }>
        {activePage === 'dashboard' && (
          <DashboardPage
            onNavigate={setActivePage}
            onOpenCsvModal={openCsvModal}
          />
        )}
        {activePage === 'pipeline' && <PipelinePage />}
        {activePage === 'clients' && <ClientsPage />}
        {activePage === 'leads' && (
          <LeadsPage
            onOpenCsvModal={openCsvModal}
            globalSearch={globalSearch}
          />
        )}
        {activePage === 'funnel' && <SalesFunnelPage />}
        {activePage === 'accounts' && <AccountsPage />}
        {activePage === 'campaigns' && (
          <CampaignsPage
            onNavigate={setActivePage}
            onOpenCsvModal={openCsvModal}
          />
        )}
        {activePage === 'automations' && <AutomationsPage />}
        {activePage === 'inbox' && <InboxPage />}
        {activePage === 'settings' && <SettingsPage />}

      </Suspense>

      {csvModalOpen && <Suspense fallback={null}>
      <CsvImporterModal
        isOpen={csvModalOpen}
        minimized={csvModalMinimized}
        onMinimizedChange={setCsvModalMinimized}
        onClose={() => {
          setCsvModalMinimized(false);
          setCsvModalOpen(false);
        }}
        onImported={(_listId, wasMinimized) => {
          if (!wasMinimized) {
            setActivePage('leads');
          }
        }}
      />
      </Suspense>}
    </AppShell>
  );
}

function GmailConnectionResult() {
  const connected = new URLSearchParams(window.location.search).get('gmailBackground') === 'connected';
  useEffect(() => {
    if (window.opener) {
      window.opener.postMessage({ type: 'PULSEFLOW_GMAIL_CONNECTION', ok: connected }, window.location.origin);
      if (connected) window.close();
    }
  }, [connected]);
  return (
    <main className="mx-auto max-w-lg p-8 text-zinc-900">
      <h1 className="text-xl font-semibold">{connected ? 'Gmail connected' : 'Gmail connection incomplete'}</h1>
      <p className="mt-3 text-sm">{connected ? 'You can close this window and return to Pulse Flow.' : 'Close this window and try again with the matching Google account.'}</p>
      <a className="mt-4 inline-block text-sm underline" href="/?view=gmail-accounts">Return to Gmail Accounts</a>
    </main>
  );
}

export default function App() {
  const path = window.location.pathname.replace(/\/$/, '');
  if (path === "/workspace-migration") return <ErrorBoundary><Suspense fallback={<LoadingView />}><WorkspaceMigrationPage /></Suspense></ErrorBoundary>;
  if (path === '/gmail-connect-result') return <GmailConnectionResult />;
  if (path === '/privacy') return <LegalPage document="privacy" />;
  if (path === '/terms') return <LegalPage document="terms" />;

  return (
    <ErrorBoundary>
      <WorkspaceProvider>
        <WorkspaceApp />
      </WorkspaceProvider>
    </ErrorBoundary>
  );
}
