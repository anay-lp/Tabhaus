import React, { useCallback, useEffect, useState } from 'react';
import { Brain, Calendar, Cpu, ExternalLink, FolderOpen, Globe, Pencil, Play, Plug, Plus, Trash2, User } from 'lucide-react';
import type { DeliverableItem, McpServerConfig, MemoryItem, ModelStatus, ScheduledTask, UserProfile } from '../types';

const CATEGORIES: MemoryItem['category'][] = ['profile', 'preference', 'workflow', 'project', 'fact'];

const PROFILE_FIELDS: Array<[keyof UserProfile, string]> = [
  ['firstName', 'First name'], ['lastName', 'Last name'], ['email', 'Email'], ['phone', 'Phone'],
  ['city', 'City'], ['country', 'Country'], ['address', 'Address'], ['postalCode', 'Postal code'],
  ['school', 'School'], ['degree', 'Degree'], ['major', 'Major'], ['graduationYear', 'Graduation year'], ['gpa', 'GPA'],
  ['linkedinUrl', 'LinkedIn'], ['githubUrl', 'GitHub'], ['portfolioUrl', 'Portfolio'],
];
const ELIGIBILITY: Array<[keyof UserProfile, string]> = [
  ['authorizedInUS', 'Authorized to work in the US'],
  ['authorizedInCanada', 'Authorized to work in Canada'],
  ['requireSponsorship', 'Needs visa sponsorship'],
];

const errText = (e: unknown) => (e instanceof Error ? e.message : String(e)).replace(/^Error invoking remote method '[^']+': (Error: )?/, '');

export const ComputerSettings: React.FC<{ isLight: boolean }> = ({ isLight }) => {
  const api = window.agentBrowser;
  const [memories, setMemories] = useState<MemoryItem[]>([]);
  const [draft, setDraft] = useState<{ id?: string; category: MemoryItem['category']; key: string; value: string }>({ category: 'preference', key: '', value: '' });
  const [tasks, setTasks] = useState<ScheduledTask[]>([]);
  const [sched, setSched] = useState<{ id?: string; name: string; instruction: string; kind: string; amount: string; unit: string; time: string; day: string; when: string }>({
    name: '', instruction: '', kind: 'daily', amount: '1', unit: 'h', time: '09:00', day: 'mon', when: '',
  });
  const [running, setRunning] = useState<string | null>(null);
  const [files, setFiles] = useState<DeliverableItem[]>([]);
  const [folders, setFolders] = useState<string[]>([]);
  const [folderInput, setFolderInput] = useState('');
  const [servers, setServers] = useState<McpServerConfig[]>([]);
  const [mcp, setMcp] = useState({ name: '', command: '' });
  const [mcpInfo, setMcpInfo] = useState('');
  const [sites, setSites] = useState<Array<{ id: string; url: string }>>([]);
  const [siteInput, setSiteInput] = useState('');
  const [profile, setProfile] = useState<UserProfile | null>(null);
  const [savedProfile, setSavedProfile] = useState(false);
  const [error, setError] = useState<{ at: string; text: string } | null>(null);

  const attempt = useCallback(async (at: string, fn: () => Promise<unknown>) => {
    setError(null);
    try {
      await fn();
    } catch (e) {
      setError({ at, text: errText(e) });
    }
  }, []);

  const loadTasks = useCallback(() => api.getScheduledTasks().then(setTasks).catch(() => {}), [api]);
  useEffect(() => {
    api.getMemories().then(setMemories).catch(() => {});
    api.getDeliverables().then(setFiles).catch(() => {});
    api.getApprovedFolders().then(setFolders).catch(() => {});
    api.getMcpServers().then(setServers).catch(() => {});
    api.getUserProfile().then(setProfile).catch(() => {});
    api.getSites().then(setSites).catch(() => {});
    loadTasks();
    const offTasks = api.onSchedulesChanged(loadTasks);
    const offFiles = api.onDeliverableCreated(() => void api.getDeliverables().then(setFiles));
    return () => {
      offTasks();
      offFiles();
    };
  }, [api, loadTasks]);

  const card = `rounded-2xl border p-5 space-y-3 ${isLight ? 'bg-slate-50 border-slate-200' : 'bg-panel border-line'}`;
  const input = `rounded-lg px-3 py-1.5 text-xs border focus:outline-none focus:border-accent ${isLight ? 'bg-white border-slate-300 text-slate-900' : 'bg-bg border-zinc-700 text-zinc-100'}`;
  const row = `flex items-center gap-2 rounded-lg border px-3 py-2 text-xs ${isLight ? 'bg-white border-slate-200 text-slate-800' : 'bg-bg border-line text-zinc-200'}`;
  const primary = 'px-3 py-1.5 rounded-lg bg-accent text-accent-ink hover:brightness-110 disabled:opacity-40 text-xs font-semibold flex items-center gap-1.5';
  const icon = `p-1.5 rounded-md shrink-0 ${isLight ? 'hover:bg-slate-100 text-slate-500' : 'hover:bg-white/5 text-zinc-400'}`;
  const muted = isLight ? 'text-slate-500' : 'text-zinc-400';
  const heading = (Icon: typeof Cpu, text: string, extra?: React.ReactNode) => (
    <div className="flex items-center justify-between">
      <h3 className={`text-sm font-bold flex items-center gap-2 ${isLight ? 'text-slate-800' : 'text-zinc-100'}`}>
        <Icon className="w-4 h-4 text-accent" /> {text}
      </h3>
      {extra}
    </div>
  );
  const problem = (at: string) => error?.at === at && <p role="alert" className="text-xs text-rose-500">{error.text}</p>;

  const expr = () =>
    sched.kind === 'every' ? `every:${sched.amount}${sched.unit}`
      : sched.kind === 'weekly' ? `weekly:${sched.day}:${sched.time}`
        : sched.kind === 'once' ? `once:${sched.when}`
          : `daily:${sched.time}`;

  const editTask = (t: ScheduledTask) => {
    const e = t.scheduleExpr;
    const base = { ...sched, id: t.id, name: t.name, instruction: t.instruction };
    const every = e.match(/^every:(\d+)(\w)/);
    const weekly = e.match(/^weekly:(\w+):(\S+)/);
    if (every) setSched({ ...base, kind: 'every', amount: every[1], unit: every[2] });
    else if (weekly) setSched({ ...base, kind: 'weekly', day: weekly[1], time: weekly[2].padStart(5, '0') });
    else if (e.startsWith('once:')) {
      const d = new Date(e.slice(5));
      setSched({ ...base, kind: 'once', when: new Date(d.getTime() - d.getTimezoneOffset() * 60000).toISOString().slice(0, 16) });
    } else setSched({ ...base, kind: 'daily', time: e.slice(6).padStart(5, '0') });
  };

  return (
    <div className="max-w-3xl space-y-6 animate-fadeIn" data-testid="computer-settings">
      <div>
        <h2 className={`text-xl font-bold tracking-tight ${isLight ? 'text-slate-900' : 'text-zinc-100'}`}>Computer & Memory</h2>
        <p className={`text-xs mt-1 ${muted}`}>What the assistant remembers, runs on a schedule, and may touch. Everything here stays on this computer.</p>
      </div>

      <section className={card} data-testid="memory-section">
        {heading(Brain, 'Memory', memories.length > 0 && (
          <button
            className="text-xs text-rose-500 hover:underline"
            onClick={() => confirm('Delete every saved memory? This cannot be undone.') && attempt('memory', async () => { await api.clearMemories(); setMemories([]); })}
          >
            Clear all
          </button>
        ))}
        <form
          className="flex flex-wrap gap-2"
          onSubmit={(e) => {
            e.preventDefault();
            void attempt('memory', async () => {
              await api.saveMemory(draft);
              setDraft({ category: draft.category, key: '', value: '' });
              setMemories(await api.getMemories());
            });
          }}
        >
          <select aria-label="Memory type" className={input} value={draft.category} onChange={(e) => setDraft({ ...draft, category: e.target.value as MemoryItem['category'] })}>
            {CATEGORIES.map((c) => <option key={c}>{c}</option>)}
          </select>
          <input aria-label="Memory name" className={`${input} w-36`} placeholder="Name" value={draft.key} onChange={(e) => setDraft({ ...draft, key: e.target.value })} />
          <input aria-label="Memory value" className={`${input} flex-1 min-w-40`} placeholder="What to remember" value={draft.value} onChange={(e) => setDraft({ ...draft, value: e.target.value })} />
          <button className={primary} disabled={!draft.key.trim() || !draft.value.trim()}><Plus className="w-3 h-3" />{draft.id ? 'Save' : 'Add'}</button>
        </form>
        {problem('memory')}
        {memories.length === 0 && <p className={`text-xs ${muted}`}>Nothing saved yet. You can also say “remember that I prefer…” in chat.</p>}
        {memories.map((m) => (
          <div key={m.id} className={row}>
            <span className="px-1.5 py-0.5 rounded bg-accent-soft text-accent text-[10px]">{m.category}</span>
            <span className="font-semibold truncate max-w-40">{m.key}</span>
            <span className={`flex-1 truncate ${muted}`} title={m.value}>{m.value}</span>
            <button aria-label={`Edit ${m.key}`} className={icon} onClick={() => setDraft({ id: m.id, category: m.category, key: m.key, value: m.value })}><Pencil className="w-3 h-3" /></button>
            <button aria-label={`Delete ${m.key}`} className={icon} onClick={() => attempt('memory', async () => { await api.deleteMemory(m.id); setMemories(await api.getMemories()); })}><Trash2 className="w-3 h-3" /></button>
          </div>
        ))}
      </section>

      <section className={card} data-testid="schedule-section">
        {heading(Calendar, 'Scheduled tasks')}
        <p className={`text-xs ${muted}`}>These run in a hidden window while the app is open. They never send, submit or buy anything; a step that needs your approval stops and tells you.</p>
        <form
          className="space-y-2"
          onSubmit={(e) => {
            e.preventDefault();
            void attempt('schedule', async () => {
              await api.scheduleTask({ id: sched.id, name: sched.name, instruction: sched.instruction, scheduleExpr: expr() });
              setSched({ ...sched, id: undefined, name: '', instruction: '' });
              await loadTasks();
            });
          }}
        >
          <input aria-label="Task instruction" className={`${input} w-full`} placeholder="What should it do? e.g. Summarize today's top AI news" value={sched.instruction} onChange={(e) => setSched({ ...sched, instruction: e.target.value })} />
          <div className="flex flex-wrap gap-2">
            <input aria-label="Task name" className={`${input} w-40`} placeholder="Name (optional)" value={sched.name} onChange={(e) => setSched({ ...sched, name: e.target.value })} />
            <select aria-label="Repeat" className={input} value={sched.kind} onChange={(e) => setSched({ ...sched, kind: e.target.value })}>
              <option value="daily">Every day</option><option value="weekly">Every week</option><option value="every">Every…</option><option value="once">Once</option>
            </select>
            {sched.kind === 'weekly' && (
              <select aria-label="Day" className={input} value={sched.day} onChange={(e) => setSched({ ...sched, day: e.target.value })}>
                {['mon', 'tue', 'wed', 'thu', 'fri', 'sat', 'sun'].map((d) => <option key={d} value={d}>{d[0].toUpperCase() + d.slice(1)}</option>)}
              </select>
            )}
            {(sched.kind === 'daily' || sched.kind === 'weekly') && <input aria-label="Time" type="time" className={input} value={sched.time} onChange={(e) => setSched({ ...sched, time: e.target.value })} />}
            {sched.kind === 'every' && (
              <>
                <input aria-label="Amount" type="number" min={1} className={`${input} w-16`} value={sched.amount} onChange={(e) => setSched({ ...sched, amount: e.target.value })} />
                <select aria-label="Unit" className={input} value={sched.unit} onChange={(e) => setSched({ ...sched, unit: e.target.value })}>
                  <option value="m">minutes</option><option value="h">hours</option><option value="d">days</option>
                </select>
              </>
            )}
            {sched.kind === 'once' && <input aria-label="Date and time" type="datetime-local" className={input} value={sched.when} onChange={(e) => setSched({ ...sched, when: e.target.value })} />}
            <button className={primary} disabled={!sched.instruction.trim()}><Plus className="w-3 h-3" />{sched.id ? 'Save' : 'Schedule'}</button>
          </div>
        </form>
        {problem('schedule')}
        {tasks.map((t) => (
          <div key={t.id} className={`${row} flex-wrap`}>
            <input aria-label={`Enable ${t.name}`} type="checkbox" checked={t.enabled} onChange={(e) => attempt('schedule', async () => { await api.toggleScheduledTask(t.id, e.target.checked); await loadTasks(); })} />
            <div className="flex-1 min-w-0">
              <div className="font-semibold truncate">{t.name}</div>
              <div className={`text-[11px] ${muted}`}>{t.enabled ? `Next: ${new Date(t.nextRunAt).toLocaleString()}` : 'Off'}{t.lastRunAt ? ` · Last: ${t.lastStatus === 'needs_approval' ? 'needs you' : t.lastStatus}` : ''}</div>
            </div>
            <button aria-label={`Run ${t.name} now`} className={icon} disabled={running === t.id} onClick={() => { setRunning(t.id); void attempt('schedule', () => api.runScheduledTaskNow(t.id)).finally(() => { setRunning(null); void loadTasks(); }); }}><Play className={`w-3 h-3 ${running === t.id ? 'animate-pulse text-accent' : ''}`} /></button>
            <button aria-label={`Edit ${t.name}`} className={icon} onClick={() => editTask(t)}><Pencil className="w-3 h-3" /></button>
            <button aria-label={`Delete ${t.name}`} className={icon} onClick={() => attempt('schedule', async () => { await api.cancelScheduledTask(t.id); await loadTasks(); })}><Trash2 className="w-3 h-3" /></button>
            {t.lastResult && <p className={`basis-full text-[11px] line-clamp-3 whitespace-pre-wrap ${muted}`}>{t.lastResult}</p>}
          </div>
        ))}
      </section>

      <section className={card} data-testid="files-section">
        {heading(FolderOpen, 'Files and folders')}
        <p className={`text-xs ${muted}`}>Code runs in a private workspace without internet access. It can only reach the folders you allow here.</p>
        <form className="flex flex-wrap gap-2" onSubmit={(e) => { e.preventDefault(); if (folderInput.trim()) void attempt('files', async () => { setFolders(await api.addApprovedFolder(folderInput.trim())); setFolderInput(''); }); }}>
          <input aria-label="Folder path" className={`${input} flex-1 min-w-0 font-mono`} placeholder={api.platform === 'win32' ? 'C:\\Users\\you\\Documents\\Project' : '~/Documents/Project'} value={folderInput} onChange={(e) => setFolderInput(e.target.value)} />
          <button type="submit" className={primary} disabled={!folderInput.trim()}><Plus className="w-3 h-3" />Allow folder</button>
        </form>
        <p className={`text-[11px] ${muted}`}>Paste the folder's full path. In Finder, hold Option and right-click the folder, then choose Copy as Pathname; in Explorer, right-click it and choose Copy as path.</p>
        {problem('files')}
        {folders.map((f) => (
          <div key={f} className={row}><span className="flex-1 truncate font-mono">{f}</span><button aria-label={`Remove ${f}`} className={icon} onClick={() => attempt('files', async () => setFolders(await api.removeApprovedFolder(f)))}><Trash2 className="w-3 h-3" /></button></div>
        ))}
        {files.slice(0, 30).map((f) => (
          <div key={f.id} className={row}>
            <button className="flex-1 truncate text-left hover:underline" onClick={() => attempt('files', () => api.openDeliverable(f.filePath))}>{f.name}</button>
            <span className={`text-[11px] ${muted}`}>{f.sizeBytes < 1024 ? `${f.sizeBytes} B` : `${Math.round(f.sizeBytes / 1024)} KB`}</span>
            <button aria-label={`Show ${f.name} in Finder`} className={icon} onClick={() => attempt('files', () => api.revealDeliverable(f.filePath))}><ExternalLink className="w-3 h-3" /></button>
            <button aria-label={`Delete ${f.name}`} className={icon} onClick={() => confirm(`Delete ${f.name}? This cannot be undone.`) && attempt('files', async () => { await api.deleteDeliverableFile(f.filePath); setFiles(await api.getDeliverables()); })}><Trash2 className="w-3 h-3" /></button>
          </div>
        ))}
      </section>

      <section className={card} data-testid="sites-section">
        {heading(Globe, 'Client websites')}
        <p className={`text-xs ${muted}`}>Used for “update WordPress on all my client sites”. Sign-ins come from Passwords, matched to the exact site.</p>
        <form
          className="flex gap-2"
          onSubmit={(e) => {
            e.preventDefault();
            void attempt('sites', async () => {
              setSites(await api.addSite(siteInput));
              setSiteInput('');
            });
          }}
        >
          <input aria-label="Website address" className={`${input} flex-1 min-w-0`} placeholder="acme.com" value={siteInput} onChange={(e) => setSiteInput(e.target.value)} />
          <button className={primary} disabled={!siteInput.trim()}><Plus className="w-3 h-3" />Add</button>
        </form>
        {problem('sites')}
        {sites.map((s) => (
          <div key={s.id} className={row}><span className="flex-1 truncate">{s.url}</span><button aria-label={`Remove ${s.url}`} className={icon} onClick={() => attempt('sites', async () => setSites(await api.removeSite(s.id)))}><Trash2 className="w-3 h-3" /></button></div>
        ))}
      </section>

      <section className={card} data-testid="mcp-section">
        {heading(Plug, 'Connected tools (MCP)')}
        <p className={`text-xs ${muted}`}>A tool server runs on this computer with your permissions, outside the sandbox. Only add ones you trust. Each call asks first unless Turbo is on.</p>
        <form
          className="flex flex-wrap gap-2"
          onSubmit={(e) => {
            e.preventDefault();
            void attempt('mcp', async () => {
              const [command, ...args] = (mcp.command.match(/"[^"]*"|\S+/g) ?? []).map((p) => p.replace(/^"|"$/g, ''));
              setServers(await api.saveMcpServer({ name: mcp.name, command, args }));
              setMcp({ name: '', command: '' });
            });
          }}
        >
          <input aria-label="Server name" className={`${input} w-36`} placeholder="Name" value={mcp.name} onChange={(e) => setMcp({ ...mcp, name: e.target.value })} />
          <input aria-label="Server command" className={`${input} flex-1 min-w-52 font-mono`} placeholder="Command and arguments" value={mcp.command} onChange={(e) => setMcp({ ...mcp, command: e.target.value })} />
          <button className={primary} disabled={!mcp.name.trim() || !mcp.command.trim()}><Plus className="w-3 h-3" />Add</button>
        </form>
        {problem('mcp')}
        {servers.map((s) => (
          <div key={s.id} className={row}>
            <input aria-label={`Enable ${s.name}`} type="checkbox" checked={s.enabled} onChange={(e) => attempt('mcp', async () => setServers(await api.saveMcpServer({ ...s, enabled: e.target.checked })))} />
            <span className="font-semibold">{s.name}</span>
            <span className={`flex-1 truncate font-mono ${muted}`}>{[s.command, ...s.args].join(' ')}</span>
            <button aria-label={`Remove ${s.name}`} className={icon} onClick={() => attempt('mcp', async () => setServers(await api.removeMcpServer(s.id)))}><Trash2 className="w-3 h-3" /></button>
          </div>
        ))}
        {servers.length > 0 && (
          <button className="text-xs text-accent hover:underline" onClick={() => attempt('mcp', async () => { const r = await api.listMcpTools(); setMcpInfo([`${r.tools.length} tool(s): ${r.tools.map((t) => t.name).join(', ')}`, ...r.errors].join('\n')); })}>Test connections</button>
        )}
        {mcpInfo && <p className={`text-xs whitespace-pre-wrap ${muted}`}>{mcpInfo}</p>}
      </section>

      {profile && (
        <section className={card} data-testid="profile-section">
          {heading(User, 'Your profile')}
          <p className={`text-xs ${muted}`}>Used to fill in forms. Anything left blank is never guessed; the assistant asks you instead.</p>
          <form
            className="grid grid-cols-1 sm:grid-cols-2 gap-2 [&>*]:min-w-0"
            onSubmit={(e) => {
              e.preventDefault();
              void attempt('profile', async () => {
                const { fullName: _ignored, ...rest } = profile;
                setProfile(await api.saveUserProfile(rest));
                setSavedProfile(true);
                setTimeout(() => setSavedProfile(false), 2000);
              });
            }}
          >
            <div className={`sm:col-span-2 text-[11px] ${muted}`}>Resume
              <div className="flex gap-2 mt-0.5">
                <button type="button" className={`${input} flex-1 min-w-0 text-left truncate`} onClick={() => attempt('profile', async () => {
                  const file = await api.pickFile({ keep: true });
                  if (!file) return;
                  setProfile({ ...profile, resumePath: file });
                  const found = await api.readResume(file);
                  setProfile((cur) => {
                    if (!cur) return cur;
                    const blanks = Object.fromEntries(Object.entries(found).filter(([k, v]) => v && !cur[k as keyof UserProfile]));
                    return { ...cur, ...blanks, resumePath: file };
                  });
                })}>{profile.resumePath ? profile.resumePath.split(/[\\/]/).pop()?.replace(/^\d{13}-/, '') : 'Choose a file; blank details are filled in from it'}</button>
                {profile.resumePath && <button type="button" className={icon} aria-label="Remove resume" onClick={() => setProfile({ ...profile, resumePath: '' })}><Trash2 className="w-3 h-3" /></button>}
              </div>
            </div>
            {PROFILE_FIELDS.map(([k, label]) => (
              <label key={k} className={`text-[11px] ${muted}`}>{label}
                <input className={`${input} w-full mt-0.5`} value={String(profile[k] ?? '')} onChange={(e) => setProfile({ ...profile, [k]: e.target.value })} />
              </label>
            ))}
            {ELIGIBILITY.map(([k, label]) => (
              <label key={k} className={`text-[11px] ${muted}`}>{label}
                <select className={`${input} w-full mt-0.5`} value={profile[k] === null ? '' : String(profile[k])} onChange={(e) => setProfile({ ...profile, [k]: e.target.value === '' ? null : e.target.value === 'true' })}>
                  <option value="">Ask me</option><option value="true">Yes</option><option value="false">No</option>
                </select>
              </label>
            ))}
            <div className="sm:col-span-2 flex items-center gap-3"><button className={primary}>Save profile</button>{savedProfile && <span className="text-xs text-emerald-500">Saved</span>}</div>
          </form>
          {problem('profile')}
        </section>
      )}
    </div>
  );
};

const ROLE_TEXT: Record<string, string> = {
  planner: 'Plans and writes',
  action: 'Fast browser steps',
  vision: 'Sees screenshots',
  coder: 'Writes code and files',
};

export const ModelRolesPanel: React.FC<{ isLight: boolean; roles: Record<string, { baseUrl: string; model: string; apiKey?: string } | undefined>; onChange: (roles: Record<string, { baseUrl: string; model: string } | undefined>) => void }> = ({ isLight, roles, onChange }) => {
  const [status, setStatus] = useState<ModelStatus | null>(null);
  useEffect(() => {
    window.agentBrowser.getModelStatus().then(setStatus).catch(() => {});
  }, []);
  const muted = isLight ? 'text-slate-500' : 'text-zinc-400';
  const options = [
    ...(status?.embedded.map((m) => ({ baseUrl: 'local://embedded', model: m, label: m })) ?? []),
    ...(status?.discovered?.ggufs.map((g) => ({ baseUrl: 'local://embedded', model: g.file, label: `${g.name} (${g.source})` })) ?? []),
    ...(status?.servers.flatMap((s) => s.models.map((m) => ({ baseUrl: s.baseUrl, model: m, label: m }))) ?? []),
  ].filter((x, i, all) => all.findIndex((y) => y.baseUrl === x.baseUrl && y.model === x.model) === i);
  const found = (status?.discovered?.ollama.length ?? 0) + (status?.discovered?.ggufs.length ?? 0);
  const activeName = status?.active?.model.split(/[\\/]/).pop();
  const select = `rounded-lg px-2 py-1.5 text-xs border max-w-64 ${isLight ? 'bg-white border-slate-300 text-slate-900' : 'bg-bg border-zinc-700 text-zinc-100'}`;
  return (
    <div className={`rounded-2xl border p-5 space-y-3 ${isLight ? 'bg-slate-50 border-slate-200' : 'bg-panel border-line'}`} data-testid="model-roles">
      <h3 className={`text-sm font-bold ${isLight ? 'text-slate-800' : 'text-zinc-100'}`}>Models by role</h3>
      <p className={`text-xs ${muted}`}>Automatic picks the best model found on this computer (Ollama, llama-server, LM Studio, or a GGUF file).</p>
      <div className={`flex flex-wrap items-center gap-3 text-xs ${isLight ? 'text-slate-700' : 'text-zinc-300'}`} data-testid="model-discovery">
        <span>
          {found ? `${found} model${found === 1 ? '' : 's'} found on this computer.` : 'No models found yet.'}
          {activeName && <> Using <b>{activeName}</b>.</>}
        </span>
        {!found && (
          <button
            type="button"
            data-testid="suggest-models"
            onClick={() => void window.agentBrowser.suggestModels()}
            className={`rounded-lg border px-2.5 py-1 font-semibold ${isLight ? 'border-slate-300 bg-white hover:bg-slate-100' : 'border-zinc-700 bg-zinc-800 hover:bg-zinc-700'}`}
          >
            Suggest models for this computer
          </button>
        )}
        <button
          type="button"
          onClick={() => void window.agentBrowser.openModelsFolder()}
          className={`rounded-lg border px-2.5 py-1 font-semibold ${isLight ? 'border-slate-300 hover:bg-white' : 'border-zinc-700 hover:bg-zinc-800'}`}
        >
          Open models folder
        </button>
      </div>
      {(status?.roles ?? []).map((r) => {
        const o = roles[r.role];
        return (
          <div key={r.role} className={`flex items-center gap-3 text-xs ${isLight ? 'text-slate-800' : 'text-zinc-200'}`}>
            <div className="w-36"><div className="font-semibold capitalize">{r.role}</div><div className={`text-[10px] ${muted}`}>{ROLE_TEXT[r.role]}</div></div>
            <div className={`flex-1 truncate ${muted}`}>
              {r.model ?? 'None found. Try: ollama pull qwen2.5vl'}
              {r.model && <span className={`ml-2 text-[10px] ${r.local ? 'text-emerald-500' : 'text-amber-500'}`}>{r.local ? 'on this computer' : 'remote'}</span>}
            </div>
            <select
              aria-label={`${r.role} model`}
              className={select}
              value={o ? `${o.baseUrl}|${o.model}` : ''}
              onChange={(e) => {
                const i = e.target.value.lastIndexOf('|');
                onChange({ ...roles, [r.role]: e.target.value ? { baseUrl: e.target.value.slice(0, i), model: e.target.value.slice(i + 1) } : undefined });
              }}
            >
              <option value="">Automatic</option>
              {options.map((x) => <option key={`${x.baseUrl}|${x.model}`} value={`${x.baseUrl}|${x.model}`}>{x.label}</option>)}
            </select>
          </div>
        );
      })}
    </div>
  );
};
