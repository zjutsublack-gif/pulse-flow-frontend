import { useCallback, useEffect, useMemo, useState } from 'react';
import {
  Activity, ArrowRight, Bot, Check, Clock3, Database, GitFork, Mail,
  MessageCircle, Pause, Play, Plus, Save, ShieldCheck, Sparkles, Trash2,
  UserRound, X,
} from 'lucide-react';
import { apiFetch } from '../lib/backend';
import { useWorkspace } from '../context/WorkspaceContext.tsx';
import type { Pipeline, PipelineEdge, PipelineNode, PipelineNodeType } from '../types/index.ts';

const COLORS: Record<PipelineNodeType, { color: string; icon: typeof UserRound; label: string }> = {
  trigger_leads: { color: '#4F46E5', icon: UserRound, label: 'Lead list' },
  guard_exclusion: { color: '#D97706', icon: ShieldCheck, label: 'Dedupe & consent' },
  ai_personalizer: { color: '#9333EA', icon: Bot, label: 'AI message' },
  router_split: { color: '#18181B', icon: GitFork, label: 'Route by channel' },
  whatsapp_sender: { color: '#16A34A', icon: MessageCircle, label: 'WhatsApp send' },
  gmail_sender: { color: '#4F46E5', icon: Mail, label: 'Email send' },
  wait_followup: { color: '#EA580C', icon: Clock3, label: 'Wait / follow-up' },
  delay: { color: '#EA580C', icon: Clock3, label: 'Delay' },
  crm_sync: { color: '#18181B', icon: Database, label: 'Update lead' },
  condition: { color: '#0891B2', icon: GitFork, label: 'If / else' },
};

const starterNodes = (): PipelineNode[] => [
  { id: 'trigger', type: 'trigger_leads', title: 'Choose leads', subtitle: 'List + tag filters', x: 48, y: 178, config: {} },
  { id: 'guard', type: 'guard_exclusion', title: 'Eligibility check', subtitle: 'Skip DNC / contacted', x: 282, y: 178, config: { excludeContacted: true } },
  { id: 'ai', type: 'ai_personalizer', title: 'Personalize message', subtitle: 'AI or template', x: 516, y: 178, config: { templateSubject: 'A quick idea for {{businessName}}', templateBody: 'Hi {{firstName}}, I noticed {{businessName}} in {{city}} and wanted to share an idea.' } },
  { id: 'router', type: 'router_split', title: 'Choose channel', subtitle: 'Use available contact', x: 750, y: 178, config: { strategy: 'AUTO' } },
  { id: 'email', type: 'gmail_sender', title: 'Send email', subtitle: 'Gmail account pool', x: 984, y: 82, config: {} },
  { id: 'whatsapp', type: 'whatsapp_sender', title: 'Send WhatsApp', subtitle: 'Connected numbers', x: 984, y: 274, config: {} },
  { id: 'wait', type: 'wait_followup', title: 'Wait before follow-up', subtitle: 'Stop if they reply', x: 1218, y: 178, config: { waitDays: 3 } },
  { id: 'crm', type: 'crm_sync', title: 'Update lead', subtitle: 'Set follow-up state', x: 1452, y: 178, config: { nextState: 'FOLLOW_UP' } },
];
const starterEdges = (): PipelineEdge[] => [
  { id: 'e1', source: 'trigger', target: 'guard' }, { id: 'e2', source: 'guard', target: 'ai' },
  { id: 'e3', source: 'ai', target: 'router' }, { id: 'e4', source: 'router', target: 'email', label: 'Has Email' },
  { id: 'e5', source: 'router', target: 'whatsapp', label: 'Has Phone' }, { id: 'e6', source: 'email', target: 'wait' },
  { id: 'e7', source: 'whatsapp', target: 'wait' }, { id: 'e8', source: 'wait', target: 'crm' },
];
const idFor = (prefix: string) => `${prefix}_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 6)}`;
const titleFor = (type: PipelineNodeType) => ({ ...COLORS[type] }).label;
const asText = (value: unknown) => String(value ?? '');
const asNumber = (value: unknown, fallback: number) => Number.isFinite(Number(value)) ? Number(value) : fallback;

type RunRecord = { id: string; pipelineId?: string; status: string; totalCount?: number; processedCount?: number; sentCount?: number; failedCount?: number; skippedCount?: number; uncertainCount?: number; createdAt?: string | { seconds?: number }; pauseReason?: string; sendLimit?: number };
const normalizeRun = (run: any): RunRecord => ({
  id: String(run?.id || ''), pipelineId: run?.pipelineId, status: String(run?.status || 'UNKNOWN'),
  totalCount: Number(run?.totalCount ?? run?.total ?? run?.queued ?? 0),
  processedCount: Number(run?.processedCount ?? 0), sentCount: Number(run?.sentCount ?? run?.sent ?? 0),
  failedCount: Number(run?.failedCount ?? run?.failed ?? 0), skippedCount: Number(run?.skippedCount ?? run?.skipped ?? 0),
  uncertainCount: Number(run?.uncertainCount ?? 0), createdAt: run?.createdAt,
  pauseReason: run?.pauseReason ?? run?.notice, sendLimit: Number(run?.sendLimit ?? 0),
});

export function AutomationsPage() {
  const { pipelines, leadLists, leads, senderAccounts, savePipeline, removePipeline, notify } = useWorkspace();
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [name, setName] = useState('New outreach workflow');
  const [mode, setMode] = useState<Pipeline['mode']>('MANUAL');
  const [status, setStatus] = useState<Pipeline['status']>('DRAFT');
  const [prompt, setPrompt] = useState('Write a short, personalized first message based on the lead’s business, location, and public profile. Be respectful and do not make unsupported claims.');
  const [listId, setListId] = useState('ALL');
  const [tag, setTag] = useState('ALL');
  const [excludeContacted, setExcludeContacted] = useState(true);
  const [sendLimit, setSendLimit] = useState(25);
  const [emailsPerHour, setEmailsPerHour] = useState(20);
  const [delayMin, setDelayMin] = useState(45);
  const [delayMax, setDelayMax] = useState(120);
  const [selectedAccountIds, setSelectedAccountIds] = useState<string[]>([]);
  const [nodes, setNodes] = useState<PipelineNode[]>(starterNodes);
  const [edges, setEdges] = useState<PipelineEdge[]>(starterEdges);
  const [selectedNodeId, setSelectedNodeId] = useState<string | null>(null);
  const [connectingFrom, setConnectingFrom] = useState<string | null>(null);
  const [connectionLabel, setConnectionLabel] = useState('');
  const [saving, setSaving] = useState(false);
  const [running, setRunning] = useState(false);
  const [generating, setGenerating] = useState(false);
  const [workflowBrief, setWorkflowBrief] = useState('For each eligible lead in my selected list, send a personalized email, wait 3 days, stop if they reply, then send one polite follow-up and update the lead stage.');
  const [runs, setRuns] = useState<RunRecord[]>([]);
  const [runsLoading, setRunsLoading] = useState(false);
  const selectedNode = nodes.find((n) => n.id === selectedNodeId) || null;
  const matched = useMemo(() => leads.filter((lead) => (listId === 'ALL' || lead.listId === listId) && (tag === 'ALL' || lead.tags.includes(tag))), [leads, listId, tag]);
  const eligible = useMemo(() => matched.filter((lead) => !lead.doNotContact && (!excludeContacted || !lead.previouslyContacted)), [matched, excludeContacted]);
  const tags = useMemo(() => ['ALL', ...Array.from(new Set(leads.flatMap((lead) => lead.tags))).sort()], [leads]);
  const channels = useMemo(() => new Set(senderAccounts.filter((a) => a.isActive && (selectedAccountIds.length === 0 || selectedAccountIds.includes(a.id))).map((a) => a.channel)), [senderAccounts, selectedAccountIds]);
  const errors = useMemo(() => {
    const issues: string[] = [];
    const ids = new Set(nodes.map((node) => node.id));
    if (!nodes.some((node) => node.type === 'trigger_leads')) issues.push('Add one lead-list trigger.');
    if (!nodes.some((node) => node.type === 'gmail_sender' || node.type === 'whatsapp_sender')) issues.push('Add at least one send step.');
    if (edges.some((edge) => !ids.has(edge.source) || !ids.has(edge.target))) issues.push('Remove connections to deleted steps.');
    if (sendLimit < 1 || sendLimit > 10000) issues.push('Send limit must be between 1 and 10,000.');
    if (delayMax < delayMin) issues.push('Maximum send delay must be greater than or equal to minimum delay.');
    return issues;
  }, [nodes, edges, sendLimit, delayMin, delayMax]);

  const loadPipeline = useCallback((pipeline: Pipeline) => {
    setSelectedId(pipeline.id); setName(pipeline.name); setMode(pipeline.mode); setStatus(pipeline.status);
    setPrompt(pipeline.aiMissionPrompt || ''); setListId(pipeline.targetListId || 'ALL'); setTag(pipeline.targetTag || 'ALL');
    setExcludeContacted(pipeline.excludeContacted ?? true); setSendLimit(asNumber(pipeline.sendLimit, 25));
    setEmailsPerHour(asNumber(pipeline.emailsPerHour, 20)); setDelayMin(pipeline.delayMinSec || 45); setDelayMax(pipeline.delayMaxSec || 120);
    setSelectedAccountIds(pipeline.selectedAccountIds || []); setNodes(pipeline.nodes?.length ? pipeline.nodes : starterNodes());
    setEdges(pipeline.edges?.length ? pipeline.edges : starterEdges()); setSelectedNodeId(null); setRuns([]);
  }, []);
  useEffect(() => { if (!selectedId && pipelines.length) loadPipeline(pipelines[0]); }, [pipelines, selectedId, loadPipeline]);

  const resetNew = () => {
    setSelectedId(null); setName(`Workflow ${pipelines.length + 1}`); setMode('MANUAL'); setStatus('DRAFT');
    setListId('ALL'); setTag('ALL'); setExcludeContacted(true); setSendLimit(25); setEmailsPerHour(20);
    setDelayMin(45); setDelayMax(120); setSelectedAccountIds([]); setNodes(starterNodes()); setEdges(starterEdges());
    setSelectedNodeId(null); setRuns([]);
  };
  const save = async (nextStatus = status) => {
    if (errors.length) { notify(errors[0], 'error'); return null; }
    setSaving(true);
    try {
      const saved = await savePipeline({
        name: name.trim() || 'Untitled workflow', mode, status: nextStatus, aiMissionPrompt: prompt,
        delayMinSec: delayMin, delayMaxSec: delayMax, excludeContacted, targetListId: listId, targetTag: tag,
        selectedAccountIds, nodes, edges, runsCount: pipelines.find((p) => p.id === selectedId)?.runsCount || 0,
        sendLimit, emailsPerHour,
      }, selectedId || undefined);
      setSelectedId(saved.id); setStatus(nextStatus); notify('Workflow saved', 'success'); return saved;
    } catch (error) { notify(error instanceof Error ? error.message : 'Workflow could not be saved', 'error'); return null; }
    finally { setSaving(false); }
  };
  const refreshRuns = useCallback(async () => {
    if (!selectedId) { setRuns([]); return; }
    try {
      setRunsLoading(true);
      const response = await apiFetch(`/api/pipelines/runs?pipelineId=${encodeURIComponent(selectedId)}`);
      const payload = await response.json();
      if (!response.ok) throw new Error(payload.error || 'Run history unavailable');
      setRuns(Array.isArray(payload.runs) ? payload.runs.map(normalizeRun) : []);
    } catch (error) { notify(error instanceof Error ? error.message : 'Run history unavailable', 'error'); }
    finally { setRunsLoading(false); }
  }, [selectedId, notify]);
  useEffect(() => { void refreshRuns(); if (!selectedId) return; const timer = window.setInterval(() => void refreshRuns(), 8000); return () => window.clearInterval(timer); }, [refreshRuns, selectedId]);

  const runNow = async () => {
    if (errors.length) { notify(errors[0], 'error'); return; }
    setRunning(true);
    try {
      const saved = await save('ACTIVE');
      if (!saved) return;
      const workflowId = saved.id;
      const response = await apiFetch(`/api/pipelines/${encodeURIComponent(workflowId)}/run`, {
        method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ sendLimit }),
      });
      const payload = await response.json();
      if (!response.ok) throw new Error(payload.error || 'Workflow could not be queued');
      setRuns((previous) => [normalizeRun(payload.run || payload), ...previous]);
      notify(`Workflow queued for up to ${sendLimit} eligible leads`, 'success');
    } catch (error) { notify(error instanceof Error ? error.message : 'Workflow could not be queued', 'error'); }
    finally { setRunning(false); }
  };
  const buildWithAI = async () => {
    if (!workflowBrief.trim()) { notify('Describe the workflow you want first.', 'error'); return; }
    setGenerating(true);
    try {
      const response = await apiFetch('/api/ai/build-workflow', {
        method: 'POST', headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ prompt: workflowBrief.trim(), targetListId: listId, targetTag: tag }),
      });
      const payload = await response.json();
      if (!response.ok) throw new Error(payload.error || 'AI could not draft this workflow');
      const draft = payload.workflow || payload;
      if (!Array.isArray(draft.nodes) || !Array.isArray(draft.edges)) throw new Error('AI returned an incomplete workflow draft');
      setSelectedId(null); setName(draft.name || 'AI workflow draft'); setMode('AI_AUTONOMOUS'); setStatus('DRAFT');
      setPrompt(draft.aiMissionPrompt || workflowBrief); setListId(draft.targetListId || listId); setTag(draft.targetTag || tag);
      setExcludeContacted(draft.excludeContacted !== false); setSendLimit(asNumber(draft.sendLimit, 25));
      setEmailsPerHour(asNumber(draft.emailsPerHour, 20)); setDelayMin(asNumber(draft.delayMinSec, 45));
      setDelayMax(asNumber(draft.delayMaxSec, 120)); setSelectedAccountIds(draft.selectedAccountIds || []);
      setNodes(draft.nodes); setEdges(draft.edges); setSelectedNodeId(null); setRuns([]);
      notify('AI draft created. Review the steps, connections, list and sender limits before running.', 'success');
    } catch (error) { notify(error instanceof Error ? error.message : 'AI workflow draft failed', 'error'); }
    finally { setGenerating(false); }
  };
  const changeRunStatus = async (run: RunRecord, nextStatus: 'RUNNING' | 'PAUSED' | 'STOPPED') => {
    if (!selectedId) return;
    if (nextStatus === 'STOPPED' && !window.confirm('Stop this run? Leads not yet processed will be skipped.')) return;
    try {
      const response = await apiFetch(`/api/pipelines/${encodeURIComponent(selectedId)}/status`, {
        method: 'POST', headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ runId: run.id, status: nextStatus }),
      });
      const payload = await response.json();
      if (!response.ok) throw new Error(payload.error || 'Run status could not be changed');
      const updated = normalizeRun(payload);
      setRuns((previous) => previous.map((item) => item.id === run.id ? updated : item));
      notify(nextStatus === 'RUNNING' ? 'Run resumed' : nextStatus === 'PAUSED' ? 'Run paused' : 'Run stopped', 'success');
    } catch (error) { notify(error instanceof Error ? error.message : 'Run status could not be changed', 'error'); }
  };
  const updateNode = (id: string, patch: Partial<PipelineNode> & { config?: Record<string, string | number | boolean> }) => setNodes((previous) => previous.map((node) => node.id === id ? { ...node, ...patch, config: patch.config ? { ...node.config, ...patch.config } : node.config } : node));
  const addNode = (type: PipelineNodeType) => {
    const sameType = nodes.filter((node) => node.type === type).length + 1;
    const node: PipelineNode = { id: idFor('step'), type, title: `${titleFor(type)} ${sameType}`, subtitle: 'Click to configure', x: 48 + ((nodes.length * 234) % 1400), y: 80 + (Math.floor(nodes.length / 6) % 3) * 150, config: type === 'delay' ? { delayMinutes: 15 } : type === 'wait_followup' ? { waitDays: 3 } : type === 'guard_exclusion' ? { excludeContacted: true } : {} };
    setNodes((previous) => [...previous, node]); setSelectedNodeId(node.id);
    if (nodes.length) { setConnectingFrom(nodes[nodes.length - 1].id); setConnectionLabel(''); }
  };
  const removeNode = (id: string) => { setNodes((previous) => previous.filter((node) => node.id !== id)); setEdges((previous) => previous.filter((edge) => edge.source !== id && edge.target !== id)); if (selectedNodeId === id) setSelectedNodeId(null); };
  const connectNodes = (source: string, target: string) => {
    if (source === target || edges.some((edge) => edge.source === source && edge.target === target)) return;
    setEdges((previous) => [...previous, { id: idFor('edge'), source, target, ...(connectionLabel.trim() ? { label: connectionLabel.trim() } : {}) }]);
    setConnectingFrom(null); setConnectionLabel('');
  };
  const label = (node: PipelineNode) => {
    if (node.type === 'trigger_leads') return `${listId === 'ALL' ? 'All lists' : leadLists.find((l) => l.id === listId)?.name || 'Selected list'} · ${matched.length} leads`;
    if (node.type === 'guard_exclusion') return `${eligible.length} eligible / ${matched.length} matched`;
    if (node.type === 'wait_followup') return `${node.config.waitDays || 3} day wait`;
    if (node.type === 'delay') return `${node.config.delayMinutes || 0} min delay`;
    if (node.type === 'gmail_sender') return `${senderAccounts.filter((a) => a.channel === 'GMAIL' && a.isActive).length} Gmail accounts`;
    if (node.type === 'whatsapp_sender') return `${senderAccounts.filter((a) => a.channel === 'WHATSAPP' && a.isActive).length} WhatsApp numbers`;
    return node.subtitle;
  };

  return <div className="space-y-4">
    <header className="flex flex-wrap items-start justify-between gap-4 rounded-[24px] border border-black/[0.06] bg-white p-5">
      <div><div className="flex items-center gap-2"><span className="grid h-9 w-9 place-items-center rounded-xl bg-indigo-50 text-indigo-600"><Activity size={18} /></span><div><h1 className="text-lg font-bold">Workflow builder</h1><p className="text-xs text-zinc-500">Build a sequence, choose its audience, then queue it on the server.</p></div></div></div>
      <div className="flex flex-wrap gap-2">
        <select value={selectedId || ''} onChange={(event) => { const item = pipelines.find((pipeline) => pipeline.id === event.target.value); if (item) loadPipeline(item); }} className="h-10 max-w-64 rounded-xl border border-black/10 bg-white px-3 text-sm">
          <option value="" disabled>Saved workflows ({pipelines.length})</option>{pipelines.map((pipeline) => <option key={pipeline.id} value={pipeline.id}>{pipeline.name} · {pipeline.status}</option>)}
        </select>
        <button onClick={resetNew} className="flex h-10 items-center gap-1.5 rounded-xl border border-black/10 px-3 text-sm font-semibold hover:bg-zinc-50"><Plus size={15} /> New</button>
        {selectedId && <button onClick={async () => { if (window.confirm('Delete this workflow?')) { await removePipeline(selectedId); resetNew(); notify('Workflow deleted', 'info'); } }} className="flex h-10 items-center gap-1.5 rounded-xl border border-red-200 px-3 text-sm font-semibold text-red-600 hover:bg-red-50"><Trash2 size={15} /> Delete</button>}
      </div>
      <div className="grid w-full gap-3 md:grid-cols-[minmax(200px,1.5fr)_1fr_1fr]">
        <label className="text-xs font-semibold text-zinc-600">Workflow name<input value={name} onChange={(event) => setName(event.target.value)} className="mt-1 h-10 w-full rounded-xl border border-black/10 px-3 text-sm font-medium text-zinc-900 outline-none focus:border-indigo-400" /></label>
        <label className="text-xs font-semibold text-zinc-600">Creation mode<select value={mode} onChange={(event) => setMode(event.target.value as Pipeline['mode'])} className="mt-1 h-10 w-full rounded-xl border border-black/10 bg-white px-3 text-sm text-zinc-900"><option value="MANUAL">Build steps manually</option><option value="AI_AUTONOMOUS">AI-assisted copy</option></select></label>
        <label className="text-xs font-semibold text-zinc-600">Status<select value={status} onChange={(event) => setStatus(event.target.value as Pipeline['status'])} className="mt-1 h-10 w-full rounded-xl border border-black/10 bg-white px-3 text-sm text-zinc-900"><option value="DRAFT">Draft</option><option value="PAUSED">Paused</option><option value="ACTIVE">Active</option><option value="COMPLETED">Completed</option></select></label>
      </div>
      <div className="flex w-full flex-wrap items-center justify-between gap-3 border-t border-zinc-100 pt-3">
        <div className="flex flex-wrap items-center gap-2 text-xs text-zinc-600"><span className="rounded-lg bg-indigo-50 px-3 py-2 font-semibold text-indigo-700">{matched.length} matched leads</span><span className="rounded-lg bg-emerald-50 px-3 py-2 font-semibold text-emerald-700">{eligible.length} eligible</span><span className="rounded-lg bg-zinc-100 px-3 py-2">{nodes.length} steps · {edges.length} connections</span></div>
        <div className="flex flex-wrap gap-2"><button onClick={() => void save()} disabled={saving} className="flex h-10 items-center gap-2 rounded-xl border border-black/10 px-4 text-sm font-semibold hover:bg-zinc-50 disabled:opacity-50"><Save size={15} /> {saving ? 'Saving…' : 'Save workflow'}</button><button onClick={() => void runNow()} disabled={running || errors.length > 0} title={errors[0]} className="flex h-10 items-center gap-2 rounded-xl bg-indigo-600 px-4 text-sm font-semibold text-white hover:bg-indigo-700 disabled:cursor-not-allowed disabled:opacity-50"><Play size={14} fill="currentColor" /> {running ? 'Queueing…' : 'Run workflow'}</button></div>
      </div>
    </header>

    <section className="grid gap-4 xl:grid-cols-[minmax(0,1fr)_330px]">
      <div className="overflow-hidden rounded-[24px] border border-black/[0.06] bg-white">
        <div className="flex flex-wrap items-center justify-between gap-3 border-b border-zinc-100 p-4">
          <div><h2 className="text-sm font-bold">Flow</h2><p className="text-[11px] text-zinc-500">Select a step to configure it. Use Connect to draw branches.</p></div>
          <div className="flex items-center gap-2"><select aria-label="Add workflow step" defaultValue="" onChange={(event) => { if (event.target.value) addNode(event.target.value as PipelineNodeType); event.currentTarget.value = ''; }} className="h-9 rounded-xl border border-black/10 bg-white px-3 text-xs font-semibold"><option value="">+ Add step…</option>{Object.entries(COLORS).map(([type, meta]) => <option key={type} value={type}>{meta.label}</option>)}</select><button onClick={() => { setConnectingFrom(connectingFrom ? null : selectedNodeId); setConnectionLabel(''); }} disabled={!selectedNodeId} className={`h-9 rounded-xl px-3 text-xs font-semibold ${connectingFrom ? 'bg-amber-500 text-white' : 'border border-black/10 hover:bg-zinc-50'} disabled:opacity-40`}>{connectingFrom ? 'Cancel connect' : 'Connect steps'}</button></div>
        </div>
        {errors.length > 0 && <div className="border-b border-amber-200 bg-amber-50 px-4 py-2 text-xs text-amber-800"><strong>Needs attention:</strong> {errors.join(' ')}</div>}
        {connectingFrom && <div className="flex flex-wrap items-center gap-2 border-b border-indigo-100 bg-indigo-50 px-4 py-2 text-xs text-indigo-800"><span>Now click a destination step to connect from “{nodes.find((node) => node.id === connectingFrom)?.title}”.</span><input value={connectionLabel} onChange={(event) => setConnectionLabel(event.target.value)} placeholder="Optional branch label (e.g. Has Email)" className="h-8 min-w-48 rounded-lg border border-indigo-200 px-2 text-xs" /><button onClick={() => setConnectingFrom(null)} className="rounded-lg border border-indigo-200 px-2 py-1">Cancel</button></div>}
        <div className="canvas-dots relative h-[570px] overflow-auto">
          <div className="relative min-h-[540px] min-w-[1740px]">
            <svg className="pointer-events-none absolute inset-0 h-full w-full overflow-visible">
              {edges.map((edge) => { const from = nodes.find((node) => node.id === edge.source); const to = nodes.find((node) => node.id === edge.target); if (!from || !to) return null; const x1 = from.x + 190; const y1 = from.y + 52; const x2 = to.x; const y2 = to.y + 52; const curve = Math.max(50, Math.abs(x2 - x1) * .45); return <g key={edge.id}><path d={`M${x1} ${y1} C${x1 + curve} ${y1},${x2 - curve} ${y2},${x2} ${y2}`} fill="none" stroke="#A5B4FC" strokeWidth="2.5" markerEnd="url(#arrow)" /><text x={(x1 + x2) / 2} y={(y1 + y2) / 2 - 7} textAnchor="middle" fontSize="10" fill="#5B5CE6">{edge.label || ''}</text></g>; })}
              <defs><marker id="arrow" markerWidth="8" markerHeight="8" refX="7" refY="4" orient="auto"><path d="M0 0L8 4L0 8" fill="#818CF8" /></marker></defs>
            </svg>
            {nodes.map((node) => { const meta = COLORS[node.type]; const Icon = meta.icon; const active = selectedNodeId === node.id; return <button key={node.id} onClick={() => { if (connectingFrom && connectingFrom !== node.id) connectNodes(connectingFrom, node.id); else { setSelectedNodeId(node.id); if (connectingFrom === node.id) setConnectingFrom(null); } }} style={{ left: node.x, top: node.y }} className={`absolute z-10 w-[190px] rounded-2xl border bg-white p-3 text-left shadow-sm transition hover:-translate-y-0.5 hover:shadow-md ${active ? 'border-indigo-500 ring-2 ring-indigo-100' : connectingFrom ? 'border-indigo-300' : 'border-black/10'}`}>
              <span className="flex items-start gap-2"><span className="grid h-9 w-9 shrink-0 place-items-center rounded-xl text-white" style={{ backgroundColor: meta.color }}><Icon size={17} /></span><span className="min-w-0"><span className="block truncate text-xs font-bold text-zinc-900">{node.title}</span><span className="mt-0.5 block truncate text-[10px] text-zinc-500">{meta.label}</span></span></span><span className="mt-2 block truncate rounded-lg bg-zinc-50 px-2 py-1 text-[10px] text-zinc-600">{label(node)}</span>
              </button>; })}
          </div>
        </div>
      </div>
      <aside className="space-y-4">
        <div className="rounded-[24px] border border-black/[0.06] bg-white p-5">
          <div className="mb-4 flex items-center gap-2"><span className="grid h-8 w-8 place-items-center rounded-xl bg-amber-50 text-amber-600"><Sparkles size={16} /></span><div><h2 className="text-sm font-bold">Audience & sending</h2><p className="text-[11px] text-zinc-500">Hard limits are applied by the queue.</p></div></div>
          <div className="space-y-3">
            <label className="block text-xs font-semibold text-zinc-600">Lead file / list<select value={listId} onChange={(event) => setListId(event.target.value)} className="mt-1 h-10 w-full rounded-xl border border-black/10 bg-white px-3 text-sm"><option value="ALL">All lists ({leads.length})</option>{leadLists.map((list) => <option key={list.id} value={list.id}>{list.name} ({list.eligibleCount})</option>)}</select></label>
            <label className="block text-xs font-semibold text-zinc-600">Tag filter<select value={tag} onChange={(event) => setTag(event.target.value)} className="mt-1 h-10 w-full rounded-xl border border-black/10 bg-white px-3 text-sm">{tags.map((item) => <option key={item} value={item}>{item === 'ALL' ? 'All tags' : item}</option>)}</select></label>
            <label className="block text-xs font-semibold text-zinc-600">Maximum contacts this run<input type="number" min={1} max={10000} value={sendLimit} onChange={(event) => setSendLimit(Math.max(1, Math.min(10000, Number(event.target.value) || 1)))} className="mt-1 h-10 w-full rounded-xl border border-black/10 px-3 text-sm" /></label>
            <label className="block text-xs font-semibold text-zinc-600">Max messages / hour<input type="number" min={1} max={3600} value={emailsPerHour} onChange={(event) => setEmailsPerHour(Math.max(1, Math.min(3600, Number(event.target.value) || 1)))} className="mt-1 h-10 w-full rounded-xl border border-black/10 px-3 text-sm" /></label>
            <div className="grid grid-cols-2 gap-2"><label className="text-xs font-semibold text-zinc-600">Min send delay (sec)<input type="number" min={0} value={delayMin} onChange={(event) => setDelayMin(Math.max(0, Number(event.target.value) || 0))} className="mt-1 h-10 w-full rounded-xl border border-black/10 px-3 text-sm" /></label><label className="text-xs font-semibold text-zinc-600">Max send delay (sec)<input type="number" min={0} value={delayMax} onChange={(event) => setDelayMax(Math.max(0, Number(event.target.value) || 0))} className="mt-1 h-10 w-full rounded-xl border border-black/10 px-3 text-sm" /></label></div>
            <label className="flex items-center gap-2 rounded-xl bg-zinc-50 p-3 text-xs font-medium text-zinc-700"><input type="checkbox" checked={excludeContacted} onChange={(event) => setExcludeContacted(event.target.checked)} /> Skip Do-Not-Contact and previously contacted leads</label>
            <div className="border-t border-zinc-100 pt-3"><p className="mb-2 text-xs font-semibold text-zinc-600">Sender accounts</p><div className="max-h-36 space-y-2 overflow-auto">{senderAccounts.filter((account) => account.isActive).map((account) => <label key={account.id} className="flex items-center justify-between gap-2 text-xs"><span className="flex min-w-0 items-center gap-2"><input type="checkbox" checked={selectedAccountIds.length === 0 || selectedAccountIds.includes(account.id)} onChange={(event) => { const base = selectedAccountIds.length === 0 ? senderAccounts.filter((a) => a.isActive).map((a) => a.id) : selectedAccountIds; setSelectedAccountIds(event.target.checked ? Array.from(new Set([...base, account.id])) : base.filter((id) => id !== account.id)); }} /><span className="truncate">{account.identifier}</span></span><span className="shrink-0 text-zinc-400">{account.channel} · {account.sentToday}/{account.dailyLimit}</span></label>)}</div><p className="mt-2 text-[10px] text-zinc-400">{selectedAccountIds.length ? `${selectedAccountIds.length} selected` : `All ${channels.size ? 'active' : 'available'} accounts`}</p></div>
          </div>
        </div>
        <div className="rounded-[24px] border border-black/[0.06] bg-white p-5"><div className="mb-2 flex items-center gap-2"><Sparkles size={16} className="text-violet-600" /><h2 className="text-sm font-bold">Create a flow with AI</h2></div><p className="mb-3 text-[11px] text-zinc-500">Describe the job in plain language. AI returns an editable draft; review before you launch it.</p><textarea value={workflowBrief} onChange={(event) => setWorkflowBrief(event.target.value)} rows={4} className="w-full resize-y rounded-xl border border-black/10 p-3 text-xs leading-relaxed outline-none focus:border-indigo-400" /><button onClick={() => void buildWithAI()} disabled={generating} className="mt-2 flex h-9 w-full items-center justify-center gap-2 rounded-xl bg-violet-600 text-xs font-semibold text-white hover:bg-violet-700 disabled:opacity-50"><Sparkles size={14} />{generating ? 'Drafting workflow…' : 'Generate editable draft'}</button><div className="my-4 border-t border-zinc-100" /><h3 className="mb-2 text-xs font-bold">AI writing instructions</h3><p className="mb-3 text-[11px] text-zinc-500">Used by the AI personalization step when the workflow runs.</p><textarea value={prompt} onChange={(event) => setPrompt(event.target.value)} rows={4} className="w-full resize-y rounded-xl border border-black/10 p-3 text-xs leading-relaxed outline-none focus:border-indigo-400" /></div>
      </aside>
    </section>

    <section className="grid gap-4 lg:grid-cols-[minmax(0,1fr)_minmax(300px,0.8fr)]">
      <div className="rounded-[24px] border border-black/[0.06] bg-white p-5"><div className="mb-3 flex items-center justify-between"><div><h2 className="text-sm font-bold">Run history</h2><p className="text-[11px] text-zinc-500">Server-side run progress refreshes automatically.</p></div><button onClick={() => void refreshRuns()} className="rounded-lg border border-black/10 px-3 py-1.5 text-xs font-semibold">{runsLoading ? 'Refreshing…' : 'Refresh'}</button></div>{runs.length ? <div className="space-y-2">{runs.map((run) => <div key={run.id} className="flex flex-wrap items-center justify-between gap-2 rounded-xl bg-zinc-50 px-3 py-2.5 text-xs"><div className="min-w-0"><p className="truncate font-semibold">Run {run.id.slice(0, 8)} · {run.status}</p><p className="text-zinc-500">{run.sentCount || 0} sent · {run.failedCount || 0} failed · {run.skippedCount || 0} skipped · {run.uncertainCount || 0} uncertain · limit {run.sendLimit || sendLimit}</p>{run.pauseReason && <p className="mt-1 text-amber-700">{run.pauseReason}</p>}</div><div className="flex items-center gap-2"><span className="rounded-lg bg-white px-2 py-1 text-[10px] text-zinc-500">{run.totalCount || 0} leads</span>{run.status === 'RUNNING' && <button onClick={() => void changeRunStatus(run,'PAUSED')} className="rounded-lg border border-black/10 px-2 py-1 font-semibold">Pause</button>}{run.status === 'PAUSED' && <button onClick={() => void changeRunStatus(run,'RUNNING')} className="rounded-lg border border-indigo-200 px-2 py-1 font-semibold text-indigo-700">Resume</button>}{['RUNNING','PAUSED'].includes(run.status) && <button onClick={() => void changeRunStatus(run,'STOPPED')} className="rounded-lg border border-red-200 px-2 py-1 font-semibold text-red-600">Stop</button>}</div></div>)}</div> : <p className="rounded-xl bg-zinc-50 p-4 text-xs text-zinc-500">{selectedId ? 'No runs yet. Save this workflow, then click Run workflow.' : 'Save the workflow to start tracking runs.'}</p>}</div>
      <div className="rounded-[24px] border border-black/[0.06] bg-white p-5"><h2 className="text-sm font-bold">Configure selected step</h2>{selectedNode ? <div className="mt-3 space-y-3"><div className="flex items-start justify-between gap-2"><div><p className="text-xs text-zinc-500">{COLORS[selectedNode.type].label}</p><input value={selectedNode.title} onChange={(event) => updateNode(selectedNode.id, { title: event.target.value })} className="mt-1 h-9 w-full rounded-lg border border-black/10 px-2 text-sm font-semibold" /></div><button onClick={() => removeNode(selectedNode.id)} title="Remove step" className="rounded-lg p-2 text-zinc-400 hover:bg-red-50 hover:text-red-600"><Trash2 size={16} /></button></div>
        {selectedNode.type === 'trigger_leads' && <p className="rounded-xl bg-indigo-50 p-3 text-xs text-indigo-800">The audience list and tag filters are set in the Audience & sending panel.</p>}
        {selectedNode.type === 'guard_exclusion' && <label className="flex items-center gap-2 rounded-xl bg-zinc-50 p-3 text-xs"><input type="checkbox" checked={Boolean(selectedNode.config.excludeContacted ?? excludeContacted)} onChange={(event) => updateNode(selectedNode.id, { config: { excludeContacted: event.target.checked } })} /> Exclude previously contacted recipients</label>}
        {selectedNode.type === 'ai_personalizer' && <><label className="block text-xs font-semibold text-zinc-600">Email subject template<input value={asText(selectedNode.config.templateSubject)} onChange={(event) => updateNode(selectedNode.id, { config: { templateSubject: event.target.value } })} className="mt-1 h-9 w-full rounded-lg border border-black/10 px-2 text-xs" placeholder="Quick idea for {{businessName}}" /></label><label className="block text-xs font-semibold text-zinc-600">Message body template<textarea rows={4} value={asText(selectedNode.config.templateBody)} onChange={(event) => updateNode(selectedNode.id, { config: { templateBody: event.target.value } })} className="mt-1 w-full rounded-lg border border-black/10 p-2 text-xs" /></label><p className="text-[10px] text-zinc-400">Variables include {'{{businessName}}'}, {'{{firstName}}'}, {'{{city}}'}, {'{{rating}}'}.</p></>}
        {(selectedNode.type === 'wait_followup' || selectedNode.type === 'delay') && <><label className="block text-xs font-semibold text-zinc-600">{selectedNode.type === 'delay' ? 'Delay minutes' : 'Wait days before follow-up'}<input type="number" min={0} max={365} value={asNumber(selectedNode.config[selectedNode.type === 'delay' ? 'delayMinutes' : 'waitDays'], selectedNode.type === 'delay' ? 15 : 3)} onChange={(event) => updateNode(selectedNode.id, { config: { [selectedNode.type === 'delay' ? 'delayMinutes' : 'waitDays']: Math.max(0, Number(event.target.value) || 0) } })} className="mt-1 h-9 w-full rounded-lg border border-black/10 px-2 text-xs" /></label>{selectedNode.type === 'wait_followup' && <><label className="block text-xs font-semibold text-zinc-600">Follow-up body template<textarea rows={3} value={asText(selectedNode.config.followUpTemplate)} onChange={(event) => updateNode(selectedNode.id, { config: { followUpTemplate: event.target.value } })} className="mt-1 w-full rounded-lg border border-black/10 p-2 text-xs" placeholder="Hi {{firstName}}, just following up…" /></label><p className="rounded-xl bg-amber-50 p-3 text-xs text-amber-800">The worker waits, checks for a reply, and stops the follow-up if the lead has replied or is marked Do Not Contact.</p></>}</>}
        {selectedNode.type === 'crm_sync' && <label className="block text-xs font-semibold text-zinc-600">Set lead pipeline stage<select value={asText(selectedNode.config.nextState || 'FOLLOW_UP')} onChange={(event) => updateNode(selectedNode.id, { config: { nextState: event.target.value } })} className="mt-1 h-9 w-full rounded-lg border border-black/10 bg-white px-2 text-xs">{['FOLLOW_UP','REPLIED','INTERESTED','WON','ARCHIVED'].map((state) => <option key={state}>{state}</option>)}</select></label>}
        {(selectedNode.type === 'gmail_sender' || selectedNode.type === 'whatsapp_sender') && <p className="rounded-xl bg-zinc-50 p-3 text-xs text-zinc-600">This step uses the matching active, connected accounts selected in Audience & sending. Daily account caps and the workflow rate limit are enforced by the server.</p>}
        {selectedNode.type === 'router_split' && <p className="rounded-xl bg-zinc-50 p-3 text-xs text-zinc-600">Add outgoing connections and label them “Has Email”, “Has Phone”, “True”, or “False”. The runner will follow the matching branch.</p>}
        {selectedNode.type === 'condition' && <><label className="block text-xs font-semibold text-zinc-600">Lead field<input value={asText(selectedNode.config.field)} onChange={(event) => updateNode(selectedNode.id, { config: { field: event.target.value } })} className="mt-1 h-9 w-full rounded-lg border border-black/10 px-2 text-xs" placeholder="rating / city / emailPrimary" /></label><label className="block text-xs font-semibold text-zinc-600">Operator<select value={asText(selectedNode.config.operator || 'equals')} onChange={(event) => updateNode(selectedNode.id, { config: { operator: event.target.value } })} className="mt-1 h-9 w-full rounded-lg border border-black/10 bg-white px-2 text-xs">{[['equals','Equals'],['not_equals','Does not equal'],['contains','Contains'],['gte','Greater than or equal'],['lte','Less than or equal'],['empty','Is empty'],['not_empty','Is not empty']].map(([value, text]) => <option key={value} value={value}>{text}</option>)}</select></label><label className="block text-xs font-semibold text-zinc-600">Expected value<input value={asText(selectedNode.config.value)} onChange={(event) => updateNode(selectedNode.id, { config: { value: event.target.value } })} className="mt-1 h-9 w-full rounded-lg border border-black/10 px-2 text-xs" /></label><p className="text-[10px] text-zinc-400">Connect outgoing edges labeled “True” and “False” to create branches.</p></>}
        <div><div className="mb-2 flex items-center justify-between"><p className="text-xs font-semibold text-zinc-600">Connections</p><span className="text-[10px] text-zinc-400">{edges.filter((edge) => edge.source === selectedNode.id || edge.target === selectedNode.id).length}</span></div><div className="space-y-1">{edges.filter((edge) => edge.source === selectedNode.id || edge.target === selectedNode.id).map((edge) => <div key={edge.id} className="flex items-center justify-between gap-2 rounded-lg bg-zinc-50 px-2 py-1.5 text-[10px]"><span className="truncate">{nodes.find((node) => node.id === edge.source)?.title} <ArrowRight className="mx-1 inline" size={10} /> {nodes.find((node) => node.id === edge.target)?.title}{edge.label ? ` · ${edge.label}` : ''}</span><button onClick={() => setEdges((previous) => previous.filter((item) => item.id !== edge.id))} className="text-zinc-400 hover:text-red-600"><X size={13} /></button></div>)}</div><div className="mt-2 flex gap-2"><select value={connectingFrom === selectedNode.id ? 'connect' : ''} onChange={(event) => { if (event.target.value) { setConnectingFrom(selectedNode.id); setConnectionLabel(''); } }} className="h-9 min-w-0 flex-1 rounded-lg border border-black/10 bg-white px-2 text-xs"><option value="">Add connection…</option><option value="connect">Choose target on canvas…</option></select>{connectingFrom === selectedNode.id && <span className="self-center text-[10px] text-indigo-600">Click target step</span>}</div></div>
      </div> : <p className="mt-3 rounded-xl bg-zinc-50 p-4 text-xs text-zinc-500">Select a step on the canvas to edit its settings, branch, or remove it.</p>}</div>
    </section>
  </div>;
}
