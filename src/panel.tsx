import React, { useEffect, useState } from 'react';
import { createRoot } from 'react-dom/client';
import { Sidebar } from './components/Sidebar';
import { PanelSettings } from './components/PanelSettings';
import type { AgentBrowserAPI, AgentLogEntry, AgentStatus, ApprovalRequest, AssistantFeedItem } from './types';
import './index.css';

/* eslint-disable @typescript-eslint/no-explicit-any */
declare const chrome: any;

// Every call travels through the extension's connector to the Tabhaus service on this computer.
const listeners = new Map<string, Set<(p: any) => void>>();
const waiting = new Map<number, { resolve: (v: any) => void; reject: (e: Error) => void }>();
let seq = 0;
let port: any;

function open() {
  port = chrome.runtime.connect({ name: 'panel' });
  port.onMessage.addListener((m: any) => {
    if (m.event === 'reply') {
      const w = waiting.get(m.id);
      waiting.delete(m.id);
      if (m.error) w?.reject(new Error(m.error));
      else w?.resolve(m.result);
    } else listeners.get(m.event === 'panel' ? m.name : m.event)?.forEach((cb) => cb(m.event === 'panel' ? m.payload : m.connected));
  });
  port.onDisconnect.addListener(() => {
    for (const w of waiting.values()) w.reject(new Error('Disconnected.'));
    waiting.clear();
    setTimeout(open, 500);
  });
}
open();
// Keeps the extension's worker awake while the panel is open.
setInterval(() => {
  try {
    port.postMessage({ ping: 1 });
  } catch {
    // Reconnecting
  }
}, 20_000);

const on = (name: string) => (cb: (p: any) => void) => {
  const set = listeners.get(name) ?? new Set();
  listeners.set(name, set.add(cb));
  return () => void set.delete(cb);
};
// A reply can be lost (the connector or service restarting mid-call), so no call waits forever. Starting a
// task answers once its tab is ready, well inside the shorter limit; the rest may run a model and get longer.
const QUICK = new Set(['startAgentTask', 'resumeAgentTask', 'stopAgentTask', 'steerAgentTask', 'stopSubTask', 'approveAgentAction', 'getAgentState', 'queueAgentTask', 'unqueueAgentTask']);
const call = (method: string) => (...args: any[]) =>
  new Promise<any>((resolve, reject) => {
    const rpc = ++seq;
    const timer = setTimeout(() => {
      if (!waiting.delete(rpc)) return;
      reject(new Error("Tabhaus's local service did not answer. Try again; if it keeps happening, restart Tabhaus."));
    }, QUICK.has(method) ? 90_000 : 600_000);
    const done = <T,>(f: (v: T) => void) => (v: T) => {
      clearTimeout(timer);
      f(v);
    };
    waiting.set(rpc, { resolve: done(resolve), reject: done(reject) });
    port.postMessage({ rpc, method, args });
  });

const METHODS = [
  'startAgentTask', 'stopAgentTask', 'steerAgentTask', 'stopSubTask', 'approveAgentAction', 'focusAgentWindow', 'readResume', 'getAgentState',
  'resumeAgentTask', 'dismissUnfinished', 'openDeliverable', 'revealDeliverable', 'queueAgentTask', 'unqueueAgentTask',
  'getSettings', 'saveSettings', 'testModelEndpoint', 'getUserProfile', 'saveUserProfile', 'getModelStatus', 'openModelsFolder', 'suggestModels',
  'openSetup', 'serviceInfo', 'setAutostart', 'getMemories', 'saveMemory', 'deleteMemory', 'clearMemories', 'getScheduledTasks', 'scheduleTask',
  'cancelScheduledTask', 'toggleScheduledTask', 'runScheduledTaskNow', 'getScheduledResults', 'getDeliverables', 'deleteDeliverableFile',
  'readDeliverableFile', 'getApprovedFolders', 'addApprovedFolder', 'removeApprovedFolder', 'getSites', 'addSite', 'removeSite', 'getMcpServers',
  'saveMcpServer', 'removeMcpServer', 'listMcpTools', 'getSavedCredentials', 'saveCredential', 'deleteCredential', 'passwordStatus',
];

/** The browser cannot hand a file's path to an extension, so the chosen file is copied to the service. */
function pickFile(opts?: { keep?: boolean }): Promise<string | null> {
  return new Promise((resolve, reject) => {
    const input = document.createElement('input');
    input.type = 'file';
    input.style.display = 'none';
    document.body.append(input);
    let settled = false;
    const finish = (v: string | null, err?: unknown) => {
      if (settled) return;
      settled = true;
      input.remove();
      if (err) reject(err);
      else resolve(v);
    };
    input.addEventListener('cancel', () => finish(null));
    input.addEventListener('change', async () => {
      const file = input.files?.[0];
      if (!file) return finish(null);
      if (file.size > 40_000_000) return finish(null, new Error('That file is over 40 MB. Choose a smaller one.'));
      const bytes = new Uint8Array(await file.arrayBuffer());
      let bin = '';
      for (let i = 0; i < bytes.length; i += 0x8000) bin += String.fromCharCode(...bytes.subarray(i, i + 0x8000));
      call('saveUpload')(file.name, btoa(bin), opts?.keep === true).then((p) => finish(p), (e) => finish(null, e));
    });
    input.click();
  });
}

const platform = /Mac/i.test(navigator.platform) ? 'darwin' : /Win/i.test(navigator.platform) ? 'win32' : 'linux';

window.agentBrowser = {
  ...Object.fromEntries(METHODS.map((m) => [m, call(m)])),
  pickFile,
  platform,
  createTab: (url?: string) => chrome.tabs.create({ url }),
  onAgentLog: on('log'),
  onAgentStatus: on('status'),
  onAgentApprovalRequest: on('approval'),
  onOrchestratorPlan: on('plan'),
  onDeliverableCreated: on('deliverable'),
  onAgentQueue: on('queue'),
  onAgentRun: on('run'),
  onAssistantFeed: on('feed'),
  onSchedulesChanged: on('schedules'),
} as unknown as AgentBrowserAPI;

function Panel() {
  const [connected, setConnected] = useState<boolean | null>(null);
  const [status, setStatus] = useState<AgentStatus>('idle');
  const [logs, setLogs] = useState<AgentLogEntry[]>([]);
  const [approval, setApproval] = useState<ApprovalRequest | null>(null);
  const [url, setUrl] = useState('');
  const [settingsOpen, setSettingsOpen] = useState(false);
  const [isLight, setIsLight] = useState(false);
  const [noModel, setNoModel] = useState(false);
  useEffect(() => {
    const light = matchMedia('(prefers-color-scheme: light)');
    const theme = () => {
      document.documentElement.classList.toggle('light', light.matches);
      setIsLight(light.matches);
    };
    theme();
    light.addEventListener('change', theme);
    const refresh = () => chrome.tabs.query({ active: true, lastFocusedWindow: true }).then(([t]: any[]) => setUrl(t?.url ?? ''));
    refresh();
    chrome.tabs.onActivated.addListener(refresh);
    // A panel that was closed mid-task picks the task back up.
    const restore = () => void (window.agentBrowser as any).getAgentState().then((s: any) => {
      setStatus(s.status);
      setLogs(s.logs);
      setApproval(s.approval);
      listeners.get('plan')?.forEach((cb) => cb(s.plan));
      listeners.get('queue')?.forEach((cb) => cb(s.queue ?? []));
    }).catch(() => {});
    restore();
    // Scheduled results that arrived while the panel was closed, once each.
    const catchUp = () => void (window.agentBrowser as AgentBrowserAPI).getScheduledResults().then((items) => {
      const seen = Number(localStorage.getItem('tabhaus-feed-seen') || 0);
      const fresh = items.filter((i: AssistantFeedItem) => i.timestamp > seen);
      if (fresh.length) localStorage.setItem('tabhaus-feed-seen', String(fresh[fresh.length - 1].timestamp));
      for (const item of fresh) listeners.get('feed')?.forEach((cb) => cb(item));
    }).catch(() => {});
    const checkModel = () => void (window.agentBrowser as AgentBrowserAPI).serviceInfo().then((i) => setNoModel(!i.model)).catch(() => {});
    setTimeout(catchUp, 300);
    checkModel();
    const off = [
      on('connection')((v) => {
        setConnected(v);
        if (v) {
          restore();
          checkModel();
        }
        if (!v) {
          setStatus('idle');
          setApproval(null);
        }
      }),
      on('log')((e) => setLogs((p) => [...p.slice(-200), e])),
      on('status')(setStatus),
      on('approval')(setApproval),
      on('feed')((item: AssistantFeedItem) => localStorage.setItem('tabhaus-feed-seen', String(item.timestamp))),
    ];
    return () => off.forEach((f) => f());
  }, []);
  useEffect(() => {
    // Shows on the toolbar icon even when the panel is closed over.
    chrome.action?.setBadgeText({ text: approval ? '!' : '' });
  }, [approval]);
  return (
    <div className="h-screen flex flex-col bg-bg text-ink font-sans">
      {connected === false && (
        <p role="alert" className="px-3 py-2.5 text-[12.5px] leading-relaxed border-b border-line bg-warn-soft text-warn">
          Tabhaus's local service is not running. It does the thinking for this panel, and I try to start it for you. If it does not appear, open Tabhaus from your Applications folder or Start menu (or run npm start in your Tabhaus folder).
        </p>
      )}
      {connected && noModel && !settingsOpen && (
        <p role="alert" className="px-3 py-2.5 text-[12.5px] leading-relaxed border-b border-line bg-warn-soft text-warn">
          No model found on this computer yet.{' '}
          <button className="underline font-medium" onClick={() => void (window.agentBrowser as AgentBrowserAPI).openSetup()}>Get one</button> or{' '}
          <button className="underline font-medium" onClick={() => setSettingsOpen(true)}>choose your own</button>.
        </p>
      )}
      <div className="flex-1 min-h-0 flex relative">
        <Sidebar expanded activeUrl={url} status={status} logs={logs} approvalRequest={approval} onClearLogs={() => setLogs([])} onOpenSettings={() => setSettingsOpen(true)} />
        {settingsOpen && <PanelSettings isLight={isLight} onClose={() => { setSettingsOpen(false); void (window.agentBrowser as AgentBrowserAPI).serviceInfo().then((i) => setNoModel(!i.model)).catch(() => {}); }} />}
      </div>
    </div>
  );
}

createRoot(document.getElementById('root')!).render(<Panel />);
