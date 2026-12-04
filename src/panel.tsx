import React, { useEffect, useState } from 'react';
import { createRoot } from 'react-dom/client';
import { Sidebar } from './components/Sidebar';
import type { AgentBrowserAPI, AgentLogEntry, AgentStatus, ApprovalRequest } from './types';
import './index.css';

/* eslint-disable @typescript-eslint/no-explicit-any */
declare const chrome: any;

// The side panel reuses the app's assistant; these calls travel to the app instead of Electron.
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
const call = (method: string) => (...args: any[]) =>
  new Promise<any>((resolve, reject) => {
    const rpc = ++seq;
    waiting.set(rpc, { resolve, reject });
    port.postMessage({ rpc, method, args });
  });

const METHODS = ['startAgentTask', 'stopAgentTask', 'steerAgentTask', 'stopSubTask', 'approveAgentAction', 'focusAgentWindow', 'pickFile', 'readResume', 'getAgentState', 'resumeAgentTask', 'dismissUnfinished', 'openDeliverable', 'revealDeliverable', 'queueAgentTask', 'unqueueAgentTask'];
window.agentBrowser = {
  ...Object.fromEntries(METHODS.map((m) => [m, call(m)])),
  createTab: (url?: string) => chrome.tabs.create({ url }),
  onAgentLog: on('log'),
  onAgentStatus: on('status'),
  onAgentApprovalRequest: on('approval'),
  onOrchestratorPlan: on('plan'),
  onDeliverableCreated: on('deliverable'),
  onAgentQueue: on('queue'),
  onAgentRun: on('run'),
} as unknown as AgentBrowserAPI;

function Panel() {
  const [connected, setConnected] = useState<boolean | null>(null);
  const [status, setStatus] = useState<AgentStatus>('idle');
  const [logs, setLogs] = useState<AgentLogEntry[]>([]);
  const [approval, setApproval] = useState<ApprovalRequest | null>(null);
  const [url, setUrl] = useState('');
  useEffect(() => {
    const light = matchMedia('(prefers-color-scheme: light)');
    const theme = () => document.documentElement.classList.toggle('light', light.matches);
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
    const off = [
      on('connection')((v) => {
        setConnected(v);
        if (v) restore();
        if (!v) {
          setStatus('idle');
          setApproval(null);
        }
      }),
      on('log')((e) => setLogs((p) => [...p.slice(-200), e])),
      on('status')(setStatus),
      on('approval')(setApproval),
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
          Start Tabhaus's local service on this computer. It does the thinking for this panel. I try to start it for you; if it does not appear, run npm start in the Tabhaus folder.
        </p>
      )}
      <div className="flex-1 min-h-0 flex">
        <Sidebar expanded activeUrl={url} status={status} logs={logs} approvalRequest={approval} onClearLogs={() => setLogs([])} />
      </div>
    </div>
  );
}

createRoot(document.getElementById('root')!).render(<Panel />);
