import { LegalPage } from './pages/LegalPage';
import { lazy, Suspense, useEffect, useState } from 'react';
import { ErrorBoundary } from './components/ErrorBoundary.tsx';
import { WorkspaceProvider, useWorkspace } from './context/WorkspaceContext.tsx';
import { AppShell } from './components/AppShell.tsx';
import { SignInScreen } from './components/SignInScreen.tsx';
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
const AdminPage = lazy(() => import('./pages/AdminPage.tsx').then((module) => ({ default: module.AdminPage })));
const CsvImporterModal = lazy(() => import('./components/CsvImporterModal.tsx').then((module) => ({ default: module.CsvImporterModal })));

function LoadingView() {
  return <p className="px-4 py-6 text-sm text-zinc-500" role="status">Loading…</p>;
}

function WorkspaceApp() {
  const { user, authReady, isAdmin } = useWorkspace();
  const [activePage, setActivePage] = useState<NavPage>(() => new URLSearchParams(window.location.search).get('view') === 'gmail-accounts' ? 'accounts' : 'dashboard');
  const [csvModalOpen, setCsvModalOpen] = useState(false);
  const [csvModalMinimized, setCsvModalMinimized] = useState(false);
  const [globalSearch, setGlobalSearch] = useState('');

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
    return <SignInScreen />;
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
        <div key={activePage} className="ui-page-enter">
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
        {activePage === 'admin' && (isAdmin ? <AdminPage /> : <SettingsPage />)}
        </div>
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
