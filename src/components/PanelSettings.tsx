import React, { useCallback, useEffect, useState } from 'react';
import { ArrowLeft, Check, Cpu, KeyRound, Lock, Plus, Server, Trash2, User } from 'lucide-react';
import type { AgentSettings, SavedCredential, ServiceInfo } from '../types';
import { ComputerSettings, ModelRolesPanel } from './ComputerSettings';

type Section = 'model' | 'computer' | 'passwords' | 'service';

const SECTIONS: Array<{ id: Section; label: string; icon: typeof Cpu }> = [
  { id: 'model', label: 'Model', icon: Cpu },
  { id: 'computer', label: 'You and your files', icon: User },
  { id: 'passwords', label: 'Passwords', icon: KeyRound },
  { id: 'service', label: 'Tabhaus', icon: Server },
];

const errText = (e: unknown) => (e instanceof Error ? e.message : String(e)).replace(/^Error invoking remote method '[^']+': (Error: )?/, '');

/** Everything the old app's settings window held, in the side panel. */
export const PanelSettings: React.FC<{ onClose: () => void; isLight: boolean; initial?: Section }> = ({ onClose, isLight, initial = 'model' }) => {
  const [section, setSection] = useState<Section>(initial);
  return (
    <div className="absolute inset-0 z-40 bg-bg text-ink flex flex-col" data-testid="panel-settings">
      <header className="h-11 shrink-0 pl-1.5 pr-2 flex items-center gap-1 border-b border-line">
        <button onClick={onClose} aria-label="Back to chat" title="Back to chat" className="w-7 h-7 rounded-md grid place-items-center text-mute hover:text-ink hover:bg-raise">
          <ArrowLeft className="w-4 h-4" />
        </button>
        <h1 className="text-[13px] font-medium">Settings</h1>
      </header>
      <nav className="shrink-0 flex gap-1 px-2 py-1.5 border-b border-line overflow-x-auto" role="tablist">
        {SECTIONS.map(({ id, label, icon: Icon }) => (
          <button
            key={id}
            role="tab"
            aria-selected={section === id}
            onClick={() => setSection(id)}
            className={`shrink-0 h-7 px-2.5 rounded-md flex items-center gap-1.5 text-[12px] whitespace-nowrap ${section === id ? 'bg-raise text-ink font-medium' : 'text-mute hover:text-ink hover:bg-raise'}`}
          >
            <Icon className="w-3.5 h-3.5" />
            {label}
          </button>
        ))}
      </nav>
      <div className="flex-1 overflow-y-auto overflow-x-hidden p-3 [scrollbar-gutter:stable]">
        <div className="max-w-3xl mx-auto space-y-4">
          {section === 'model' && <ModelSection isLight={isLight} />}
          {section === 'computer' && <ComputerSettings isLight={isLight} />}
          {section === 'passwords' && <PasswordSection />}
          {section === 'service' && <ServiceSection />}
        </div>
      </div>
    </div>
  );
};

const card = 'rounded-xl border border-line bg-panel p-4 space-y-3';
const field = 'w-full rounded-lg px-3 py-1.5 text-[12.5px] border border-line bg-bg text-ink focus:outline-none focus:border-accent';
const primary = 'h-8 px-3 rounded-lg bg-accent text-accent-ink hover:opacity-90 disabled:opacity-40 text-[12.5px] font-medium flex items-center gap-1.5';
const secondary = 'h-8 px-3 rounded-lg border border-line hover:bg-raise text-[12.5px] font-medium';
const label = 'block text-[12px] font-medium text-mute space-y-1';

function ModelSection({ isLight }: { isLight: boolean }) {
  const api = window.agentBrowser;
  const [s, setS] = useState<AgentSettings | null>(null);
  const [saved, setSaved] = useState(false);
  const [test, setTest] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  useEffect(() => {
    api.getSettings().then(setS).catch((e) => setError(errText(e)));
  }, [api]);
  if (!s) return <p className="text-[12.5px] text-mute">{error ?? 'Loading…'}</p>;
  const save = async () => {
    setError(null);
    try {
      setS(await api.saveSettings(s));
      setSaved(true);
      setTimeout(() => setSaved(false), 1800);
    } catch (e) {
      setError(errText(e));
    }
  };
  return (
    <>
      <section className={card} data-testid="model-section">
        <div>
          <h2 className="text-[14px] font-semibold">Your model</h2>
          <p className="text-[12px] text-mute mt-0.5">Any OpenAI-compatible server on this computer: Ollama, llama.cpp, LM Studio. Or a .gguf file, with <code>local://embedded</code>.</p>
        </div>
        <label className={label}>
          <span>Server address</span>
          <input className={`${field} font-mono`} value={s.baseUrl} onChange={(e) => setS({ ...s, baseUrl: e.target.value })} placeholder="http://localhost:11434/v1" />
        </label>
        <label className={label}>
          <span>Model</span>
          <input className={`${field} font-mono`} value={s.model} onChange={(e) => setS({ ...s, model: e.target.value })} placeholder="gemma4:26b-a4b-it-qat" />
        </label>
        <label className={label}>
          <span>API key (only if your server needs one)</span>
          <input type="password" className={`${field} font-mono`} value={s.apiKey ?? ''} onChange={(e) => setS({ ...s, apiKey: e.target.value })} autoComplete="off" />
        </label>
        <div className="flex flex-wrap items-center gap-2">
          <button className={primary} onClick={() => void save()}><Check className="w-3.5 h-3.5" />Save</button>
          <button
            className={secondary}
            onClick={async () => {
              setTest('Testing…');
              try {
                const r = await api.testModelEndpoint({ baseUrl: s.baseUrl, model: s.model, apiKey: s.apiKey });
                setTest(r.ok ? `Works (${r.latencyMs} ms).` : r.message);
              } catch (e) {
                setTest(errText(e));
              }
            }}
          >
            Test
          </button>
          <button className={secondary} onClick={() => void api.openSetup().catch((e) => setError(errText(e)))}>Suggest models for this computer</button>
          {saved && <span className="text-[12px] text-ok">Saved.</span>}
          {test && <span className="text-[12px] text-mute" role="status">{test}</span>}
        </div>
        {error && <p className="text-[12px] text-bad" role="alert">{error}</p>}
      </section>
      <ModelRolesPanel isLight={isLight} roles={s.roles ?? {}} onChange={(roles) => setS({ ...s, roles: roles as AgentSettings['roles'] })} />
      <p className="text-[11.5px] text-mute px-1">Changes to models by role are kept when you press Save above.</p>
    </>
  );
}

function PasswordSection() {
  const api = window.agentBrowser;
  const [list, setList] = useState<Array<Omit<SavedCredential, 'password'>>>([]);
  const [status, setStatus] = useState<{ encrypted: boolean; error: string | null } | null>(null);
  const [draft, setDraft] = useState({ url: '', username: '', password: '' });
  const [error, setError] = useState<string | null>(null);
  const load = useCallback(async () => {
    setStatus(await api.passwordStatus().catch(() => null));
    setList(await api.getSavedCredentials().catch(() => []));
  }, [api]);
  useEffect(() => {
    void load();
  }, [load]);
  return (
    <section className={card} data-testid="passwords-section">
      <div>
        <h2 className="text-[14px] font-semibold flex items-center gap-1.5"><Lock className="w-3.5 h-3.5 text-accent" />Saved logins</h2>
        <p className="text-[12px] text-mute mt-0.5">
          For scheduled tasks that run while your browser is closed: the agent signs in with these, after asking. Your browser keeps its own passwords for everything else.
        </p>
      </div>
      {status?.error ? (
        <p className="text-[12px] text-bad" role="alert">{status.error}</p>
      ) : (
        status && <p className="text-[12px] text-mute">{status.encrypted ? 'Encrypted with this computer’s credential store.' : 'Stored without encryption: this computer has no credential store Tabhaus can use (on Linux, install GNOME Keyring or KWallet).'}</p>
      )}
      <div className="rounded-lg border border-line divide-y divide-line overflow-hidden">
        {list.length === 0 && <p className="px-3 py-2.5 text-[12.5px] text-mute">No saved logins.</p>}
        {list.map((c) => (
          <div key={c.id} className="flex items-center gap-2 px-3 py-2 text-[12.5px] bg-bg">
            <span className="min-w-0 flex-1">
              <span className="block truncate">{c.name || c.url}</span>
              <span className="block truncate text-mute font-mono text-[11.5px]">{c.username}</span>
            </span>
            <button
              aria-label={`Delete login for ${c.name || c.url}`}
              className="w-7 h-7 rounded-md grid place-items-center text-mute hover:text-bad hover:bg-raise"
              onClick={() => confirm(`Delete the saved login for ${c.name || c.url}? This cannot be undone.`) && void api.deleteCredential(c.id).then(load)}
            >
              <Trash2 className="w-3.5 h-3.5" />
            </button>
          </div>
        ))}
      </div>
      <form
        className="grid gap-2 sm:grid-cols-3"
        onSubmit={async (e) => {
          e.preventDefault();
          setError(null);
          try {
            const host = new URL(/^https?:\/\//.test(draft.url) ? draft.url : `https://${draft.url}`).hostname;
            await api.saveCredential({ name: host, url: /^https?:\/\//.test(draft.url) ? draft.url : `https://${draft.url}`, username: draft.username, password: draft.password });
            setDraft({ url: '', username: '', password: '' });
            await load();
          } catch (err) {
            setError(errText(err));
          }
        }}
      >
        <input aria-label="Site" className={field} placeholder="Site (example.com)" value={draft.url} onChange={(e) => setDraft({ ...draft, url: e.target.value })} required />
        <input aria-label="Username" className={field} placeholder="Username or email" value={draft.username} onChange={(e) => setDraft({ ...draft, username: e.target.value })} autoComplete="off" required />
        <input aria-label="Password" type="password" className={field} placeholder="Password" value={draft.password} onChange={(e) => setDraft({ ...draft, password: e.target.value })} autoComplete="new-password" required />
        <button type="submit" className={`${primary} sm:col-span-3 justify-center`}><Plus className="w-3.5 h-3.5" />Save login</button>
      </form>
      {error && <p className="text-[12px] text-bad" role="alert">{error}</p>}
    </section>
  );
}

function ServiceSection() {
  const api = window.agentBrowser;
  const [info, setInfo] = useState<ServiceInfo | null>(null);
  const [error, setError] = useState<string | null>(null);
  useEffect(() => {
    api.serviceInfo().then(setInfo).catch((e) => setError(errText(e)));
  }, [api]);
  if (!info) return <p className="text-[12.5px] text-mute">{error ?? 'Loading…'}</p>;
  return (
    <>
      <section className={card} data-testid="service-section">
        <h2 className="text-[14px] font-semibold">Run scheduled tasks while the browser is closed</h2>
        <label className="flex items-start gap-2.5 text-[12.5px]">
          <input
            type="checkbox"
            className="mt-0.5 accent-[var(--accent)]"
            checked={info.autostart}
            onChange={async (e) => {
              setError(null);
              try {
                const on = await api.setAutostart(e.target.checked);
                setInfo({ ...info, autostart: on });
              } catch (err) {
                setError(errText(err));
              }
            }}
          />
          <span>
            Start Tabhaus when I log in to this computer
            <span className="block text-mute text-[12px]">Scheduled tasks then run on time even before you open the browser. Otherwise they run once the browser has started Tabhaus.</span>
          </span>
        </label>
        {error && <p className="text-[12px] text-bad" role="alert">{error}</p>}
      </section>
      <section className={card}>
        <h2 className="text-[14px] font-semibold">About</h2>
        <dl className="grid grid-cols-[max-content_1fr] gap-x-3 gap-y-1.5 text-[12px]">
          <dt className="text-mute">Version</dt>
          <dd>{info.version}</dd>
          <dt className="text-mute">Model</dt>
          <dd className="break-all">{info.model ? `${info.model}${info.modelSource ? ` (${info.modelSource})` : ''}` : 'None found yet'}</dd>
          <dt className="text-mute">Data folder</dt>
          <dd className="font-mono break-all">{info.dataFolder}</dd>
          <dt className="text-mute">Extension folder</dt>
          <dd className="font-mono break-all">{info.extensionFolder}</dd>
        </dl>
        <button className={secondary} onClick={() => void api.openSetup()}>Open the setup page</button>
      </section>
    </>
  );
}
