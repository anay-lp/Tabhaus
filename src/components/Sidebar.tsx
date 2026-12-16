import React, { useEffect, useRef, useState } from 'react';
import {
  ArrowUp, BookOpen, ChevronRight, Clock, FileSpreadsheet, Globe, Loader2, Maximize2, Minimize2, Paperclip, Plus, Search, Settings, Square, Trash2, X, Zap,
} from 'lucide-react';
import { Markdown } from './Markdown';
import { ApprovalCard } from './ApprovalCard';
import { FileList, PlanView } from './TaskViews';
import { Logo } from './Logo';
import type { AgentLogEntry, AgentStatus, ApprovalRequest, TaskPlan, DeliverableItem } from '../types';

interface SidebarProps {
  width?: number;
  hidden?: boolean;
  activeUrl: string;
  status: AgentStatus;
  logs: AgentLogEntry[];
  approvalRequest: ApprovalRequest | null;
  onClearLogs: () => void;
  onClose?: () => void;
  expanded: boolean;
  onToggleExpand?: () => void;
  /** A task typed on the home page; run once, as if typed here. */
  queued?: { id: number; text: string } | null;
  onOpenSettings?: () => void;
}

const STATUS: Record<AgentStatus, { label: string; dot: string }> = {
  idle: { label: 'Ready', dot: 'bg-mute' },
  running: { label: 'Working', dot: 'bg-ember' },
  awaiting_approval: { label: 'Needs your answer', dot: 'bg-warn' },
  completed: { label: 'Done', dot: 'bg-ok' },
  error: { label: 'Not finished', dot: 'bg-bad' },
};

const IDEAS = [
  { icon: BookOpen, text: 'Find what assignments I have due this week and help me complete them' },
  { icon: Globe, text: 'Update WordPress on all my client websites' },
  { icon: Search, text: 'Research the best noise-cancelling headphones and compare the top three' },
  { icon: FileSpreadsheet, text: 'Create a monthly budget spreadsheet' },
];

export interface ThreadAction {
  id: string;
  timestamp: string;
  message: string;
}

export interface ThreadMessage {
  id: string;
  role: 'user' | 'assistant';
  content: string;
  timestamp: string;
  actions?: ThreadAction[];
  sourceUrl?: string;
  isError?: boolean;
  label?: string;
  plan?: TaskPlan;
  deliverables?: DeliverableItem[];
}

export interface ChatSession {
  id: string;
  title: string;
  createdAt: number;
  updatedAt: number;
  messages: ThreadMessage[];
}

const STORAGE_KEY = 'agent_browser_chat_sessions_v2';
const CURRENT_SESSION_KEY = 'agent_browser_current_session_v2';

function loadStoredSessions(): ChatSession[] {
  try {
    const raw = localStorage.getItem(STORAGE_KEY);
    if (raw) {
      const parsed = JSON.parse(raw);
      if (Array.isArray(parsed) && parsed.length > 0) return parsed;
    }
  } catch {}
  return [
    {
      id: `session-${Date.now()}`,
      title: 'New Conversation',
      createdAt: Date.now(),
      updatedAt: Date.now(),
      messages: [],
    },
  ];
}

export const Sidebar: React.FC<SidebarProps> = ({
  width,
  hidden,
  activeUrl,
  status,
  logs,
  approvalRequest,
  onClearLogs,
  onClose,
  expanded,
  onToggleExpand,
  queued,
  onOpenSettings,
}) => {
  const [prompt, setPrompt] = useState('');
  const [steeringText, setSteeringText] = useState('');
  const [attachedFilePath, setAttachedFilePath] = useState<string | null>(null);
  const [historyOpen, setHistoryOpen] = useState(false);
  const [sessions, setSessions] = useState<ChatSession[]>(loadStoredSessions);
  const [currentSessionId, setCurrentSessionId] = useState<string>(() => {
    try {
      const saved = localStorage.getItem(CURRENT_SESSION_KEY);
      if (saved) return saved;
    } catch {}
    return sessions[0]?.id || `session-${Date.now()}`;
  });
  const [turboMode, setTurboMode] = useState<boolean>(() => {
    try {
      return localStorage.getItem('agent_turbo_mode') === 'true';
    } catch {
      return false;
    }
  });

  const toggleTurboMode = () => {
    setTurboMode((prev) => {
      const next = !prev;
      try {
        localStorage.setItem('agent_turbo_mode', String(next));
      } catch {}
      return next;
    });
  };

  const logsEndRef = useRef<HTMLDivElement>(null);
  // Results belong to the conversation that started the task, even if the user switches chats meanwhile.
  const runSessionRef = useRef<string | null>(null);
  const currentIdRef = useRef(currentSessionId);
  currentIdRef.current = currentSessionId;
  const lastLoggedSuccessIdRef = useRef<string | null>(null);

  const [typed, setTyped] = useState<{ id: number; text: string } | null>(null);
  const [taskPlan, setTaskPlan] = useState<TaskPlan | null>(null);
  const [steerTarget, setSteerTarget] = useState('');
  const [waiting, setWaiting] = useState<string[]>([]);
  const [unfinished, setUnfinished] = useState<TaskPlan | null>(null);
  const planRef = useRef<TaskPlan | null>(null);
  planRef.current = taskPlan;
  const [deliverables, setDeliverables] = useState<DeliverableItem[]>([]);

  useEffect(() => {
    const unsubPlan = window.agentBrowser.onOrchestratorPlan?.((plan) => {
      setTaskPlan(plan);
      setDeliverables(plan?.tasks.flatMap((t) => t.artifacts ?? []) ?? []);
      if (!plan) setSteerTarget('');
    });
    const unsubFeed = window.agentBrowser.onAssistantFeed?.((item) => {
      const msg: ThreadMessage = {
        id: item.id,
        role: 'assistant',
        content: item.output,
        timestamp: new Date(item.timestamp).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' }),
        label: `Scheduled: ${item.taskName}`,
        isError: item.status === 'failed',
        deliverables: item.deliverables,
      };
      setSessions((prev) => prev.map((s) => (s.id === currentIdRef.current ? { ...s, updatedAt: Date.now(), messages: [...s.messages, msg] } : s)));
    });

    const unsubQueue = window.agentBrowser.onAgentQueue?.(setWaiting);
    // A queued task the app started on its own shows up as if it had just been asked.
    const unsubRun = window.agentBrowser.onAgentRun?.((text) => {
      const msg: ThreadMessage = { id: `user-${Date.now()}`, role: 'user', content: text, timestamp: new Date().toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' }) };
      setSessions((prev) => prev.map((s) => (s.id === currentIdRef.current ? { ...s, updatedAt: Date.now(), messages: [...s.messages, msg] } : s)));
      runSessionRef.current = currentIdRef.current;
      lastLoggedSuccessIdRef.current = null;
      onClearLogs();
    });

    return () => {
      unsubPlan?.();
      unsubFeed?.();
      unsubQueue?.();
      unsubRun?.();
    };
  }, []);


  // Offer to carry on with a task that closing the app or panel cut off.
  useEffect(() => {
    if (status === 'running' || status === 'awaiting_approval') return setUnfinished(null);
    if (status === 'idle') void window.agentBrowser.getAgentState?.().then((s) => setUnfinished(s.unfinished)).catch(() => {});
  }, [status]);

  const isRunning = status === 'running' || status === 'awaiting_approval';

  // Save sessions to localStorage
  useEffect(() => {
    try {
      localStorage.setItem(STORAGE_KEY, JSON.stringify(sessions));
      localStorage.setItem(CURRENT_SESSION_KEY, currentSessionId);
    } catch {}
  }, [sessions, currentSessionId]);

  // Current active session
  const currentSession =
    sessions.find((s) => s.id === currentSessionId) ||
    sessions[0] || {
      id: `session-${Date.now()}`,
      title: 'New Conversation',
      createdAt: Date.now(),
      updatedAt: Date.now(),
      messages: [],
    };

  // Auto-scroll to bottom of chat
  useEffect(() => {
    // Scroll only the chat list: scrollIntoView would also shift the whole window.
    const list = logsEndRef.current?.parentElement;
    list?.scrollTo({ top: list.scrollHeight, behavior: 'smooth' });
  }, [logs, currentSession.messages, status, isRunning]);

  // Extract logs
  const latestSuccessLog = [...logs].reverse().find((l) => l.level === 'success');
  const actionLogs = logs.filter((l) => l.level === 'action' || l.level === 'info');
  const errorLog = [...logs].reverse().find((l) => l.level === 'error');

  // Once an agent task completes or errors, persist the assistant answer to chat history
  useEffect(() => {
    if (status === 'completed' && latestSuccessLog) {
      if (lastLoggedSuccessIdRef.current === latestSuccessLog.id || sessions.some((s) => s.messages.some((m) => m.id === `asst-${latestSuccessLog.id}`))) return;
      lastLoggedSuccessIdRef.current = latestSuccessLog.id;

      const assistantMsg: ThreadMessage = {
        id: `asst-${latestSuccessLog.id}`,
        role: 'assistant',
        content: latestSuccessLog.message,
        timestamp:
          latestSuccessLog.timestamp ||
          new Date().toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' }),
        actions: actionLogs.map((l) => ({ id: l.id, timestamp: l.timestamp, message: l.message })),
        plan: planRef.current && planRef.current.tasks.length > 1 ? planRef.current : undefined,
        deliverables: planRef.current?.tasks.flatMap((t) => t.artifacts ?? []),
      };

      setSessions((prev) =>
        prev.map((s) =>
          s.id === (runSessionRef.current ?? currentSessionId)
            ? {
                ...s,
                updatedAt: Date.now(),
                messages: [...s.messages, assistantMsg],
              }
            : s
        )
      );
    } else if (status === 'error' && errorLog) {
      if (lastLoggedSuccessIdRef.current === errorLog.id || sessions.some((s) => s.messages.some((m) => m.id === `asst-${errorLog.id}`))) return;
      lastLoggedSuccessIdRef.current = errorLog.id;

      const assistantMsg: ThreadMessage = {
        id: `asst-${errorLog.id}`,
        role: 'assistant',
        content: errorLog.message,
        timestamp:
          errorLog.timestamp ||
          new Date().toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' }),
        isError: true,
        plan: planRef.current && planRef.current.tasks.length > 1 ? planRef.current : undefined,
        deliverables: planRef.current?.tasks.flatMap((t) => t.artifacts ?? []),
        actions: actionLogs.map((l) => ({ id: l.id, timestamp: l.timestamp, message: l.message })),
      };

      setSessions((prev) =>
        prev.map((s) =>
          s.id === (runSessionRef.current ?? currentSessionId)
            ? {
                ...s,
                updatedAt: Date.now(),
                messages: [...s.messages, assistantMsg],
              }
            : s
        )
      );
    }
  }, [status, latestSuccessLog, errorLog, currentSessionId, actionLogs, activeUrl]);


  const handlePickFile = async () => {
    const picked = await window.agentBrowser.pickFile();
    if (picked) setAttachedFilePath(picked);
  };

  const handleRun = async (overridePrompt?: string) => {
    const textToRun = (overridePrompt || prompt).trim();
    if (!textToRun) return;

    const userMsg: ThreadMessage = {
      id: `user-${Date.now()}`,
      role: 'user',
      content: textToRun,
      timestamp: new Date().toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' }),
    };

    const currentSession = sessions.find((s) => s.id === currentSessionId);
    const historyPayload = currentSession
      ? currentSession.messages.map((m) => ({ role: m.role, content: m.content }))
      : [];

    setSessions((prev) =>
      prev.map((s) => {
        if (s.id !== currentSessionId) return s;
        const newTitle =
          s.title === 'New Conversation'
            ? textToRun.slice(0, 32) + (textToRun.length > 32 ? '...' : '')
            : s.title;
        return {
          ...s,
          title: newTitle,
          updatedAt: Date.now(),
          messages: [...s.messages, userMsg],
        };
      })
    );

    setPrompt('');
    setAttachedFilePath(null);
    runSessionRef.current = currentSessionId;
    onClearLogs();
    lastLoggedSuccessIdRef.current = null;

    try {
      await window.agentBrowser.startAgentTask(textToRun, activeUrl, attachedFilePath || undefined, turboMode, historyPayload);
    } catch (err) {
      const content = err instanceof Error ? err.message : String(err);
      setSessions((prev) =>
        prev.map((s) =>
          s.id === currentSessionId
            ? { ...s, messages: [...s.messages, { id: `asst-err-${Date.now()}`, role: 'assistant', content, timestamp: '', isError: true }] }
            : s
        )
      );
    }
  };

  // Follow-ups written while a task runs start one by one when it is over.
  const serverQueue = Boolean(window.agentBrowser.queueAgentTask);
  useEffect(() => {
    if (serverQueue || !waiting.length || isRunning) return;
    const t = setTimeout(() => {
      setWaiting((w) => w.slice(1));
      void handleRun(waiting[0]);
    }, 700);
    return () => clearTimeout(t);
  }, [status, waiting]);

  const queuedRef = useRef<number | null>(null);
  useEffect(() => {
    if (!queued || queuedRef.current === queued.id) return;
    queuedRef.current = queued.id;
    void handleRun(queued.text);
  }, [queued]);

  const handleNewChat = () => {
    const fresh: ChatSession = {
      id: `session-${Date.now()}`,
      title: 'New Conversation',
      createdAt: Date.now(),
      updatedAt: Date.now(),
      messages: [],
    };
    setSessions((prev) => [fresh, ...prev]);
    setCurrentSessionId(fresh.id);
    onClearLogs();
    lastLoggedSuccessIdRef.current = null;
    setHistoryOpen(false);
  };

  const handleSelectSession = (sessionId: string) => {
    setCurrentSessionId(sessionId);
    onClearLogs();
    lastLoggedSuccessIdRef.current = null;
    setHistoryOpen(false);
  };

  const handleDeleteSession = (e: React.MouseEvent, sessionId: string) => {
    e.stopPropagation();
    setSessions((prev) => {
      const filtered = prev.filter((s) => s.id !== sessionId);
      if (filtered.length === 0) {
        const fresh: ChatSession = {
          id: `session-${Date.now()}`,
          title: 'New Conversation',
          createdAt: Date.now(),
          updatedAt: Date.now(),
          messages: [],
        };
        setCurrentSessionId(fresh.id);
        return [fresh];
      }
      if (currentSessionId === sessionId) {
        setCurrentSessionId(filtered[0].id);
      }
      return filtered;
    });
  };

  const handleClearAllHistory = () => {
    const fresh: ChatSession = {
      id: `session-${Date.now()}`,
      title: 'New Conversation',
      createdAt: Date.now(),
      updatedAt: Date.now(),
      messages: [],
    };
    setSessions([fresh]);
    setCurrentSessionId(fresh.id);
    onClearLogs();
    setHistoryOpen(false);
  };


  const handleSteer = async (e: React.SyntheticEvent) => {
    e.preventDefault();
    if (!steeringText.trim()) return;
    const instruction = steeringText.trim();
    setSteeringText('');
    if (approvalRequest?.fields) {
      setTyped({ id: Date.now(), text: instruction });
      return;
    }
    await window.agentBrowser.steerAgentTask(instruction, steerTarget || undefined);
  };

  const handleStop = async () => {
    setWaiting([]);
    await window.agentBrowser.stopAgentTask();
  };

  const openUrl = React.useCallback((url: string) => void window.agentBrowser.createTab(url), []);
  const iconBtn = 'w-7 h-7 grid place-items-center rounded-md text-mute hover:text-ink hover:bg-raise transition-colors shrink-0';
  const column = expanded ? 'w-full max-w-3xl mx-auto' : 'w-full';
  const empty = currentSession.messages.length === 0 && !isRunning;
  const steerable = taskPlan?.tasks.filter((t) => t.status === 'running' || t.status === 'pending') ?? [];

  const composer = (
    <div className={`${column} rounded-xl border border-line bg-panel focus-within:border-mute transition-colors shadow-[0_1px_2px_rgba(0,0,0,0.04)]`}>
      {waiting.map((w, i) => (
        <div key={i} className="flex items-center gap-2 px-3.5 pt-2.5 text-[12px] text-mute">
          <Clock className="w-3.5 h-3.5 shrink-0" />
          <span className="truncate flex-1">Next: {w}</span>
          <button onClick={() => (serverQueue ? void window.agentBrowser.unqueueAgentTask?.(i) : setWaiting((all) => all.filter((_, n) => n !== i)))} aria-label={`Remove ${w}`} className="hover:text-ink"><X className="w-3.5 h-3.5" /></button>
        </div>
      ))}
      {attachedFilePath && (
        <div className="flex items-center gap-2 px-3.5 pt-2.5 text-[12px] text-mute">
          <Paperclip className="w-3.5 h-3.5" />
          <span className="truncate">{attachedFilePath.split('/').pop()}</span>
          <button onClick={() => setAttachedFilePath(null)} aria-label="Remove attachment" className="hover:text-ink"><X className="w-3.5 h-3.5" /></button>
        </div>
      )}
      <textarea
        aria-label="Ask anything"
        value={isRunning ? steeringText : prompt}
        onChange={(e) => (isRunning ? setSteeringText : setPrompt)(e.target.value)}
        onKeyDown={(e) => {
          if (e.key !== 'Enter' || e.shiftKey || e.nativeEvent.isComposing) return;
          e.preventDefault();
          if (isRunning) void handleSteer(e);
          else if (prompt.trim()) void handleRun();
        }}
        rows={expanded ? 3 : 2}
        placeholder={approvalRequest?.fields ? 'Answer above, or type it here' : approvalRequest ? 'Waiting for your choice above' : isRunning ? 'Add guidance while it works' : 'Ask for anything'}
        className="w-full resize-none bg-transparent px-3.5 pt-3 text-[13.5px] leading-relaxed text-ink placeholder:text-mute focus:outline-none"
      />
      <div className="flex items-center gap-0.5 px-2 pb-2">
        <button type="button" onClick={handlePickFile} title="Attach a file" aria-label="Attach a file" className={iconBtn}><Paperclip className="w-4 h-4" /></button>
        <button
          type="button"
          onClick={toggleTurboMode}
          aria-pressed={turboMode}
          title={turboMode ? 'Turbo is on: it does not stop to ask' : 'Turbo is off: it asks before anything that cannot be undone'}
          className={`h-7 px-2 rounded-md flex items-center gap-1.5 text-[12px] whitespace-nowrap transition-colors ${turboMode ? 'bg-warn-soft text-warn' : 'text-mute hover:text-ink hover:bg-raise'}`}
        >
          <Zap className="w-3.5 h-3.5" /> <span className="max-[400px]:sr-only">Turbo</span>
        </button>
        {isRunning && steerable.length > 1 && (
          <select aria-label="Who to guide" value={steerTarget} onChange={(e) => setSteerTarget(e.target.value)} className="h-7 min-w-0 w-28 shrink rounded-md bg-transparent border border-line text-[12px] text-ink px-1.5">
            <option value="">All steps</option>
            {steerable.map((t) => <option key={t.id} value={t.id}>{t.title}</option>)}
          </select>
        )}
        <span className="flex-1" />
        {isRunning && !approvalRequest && (
          <button type="button" disabled={!steeringText.trim()} onClick={() => { const t = steeringText.trim(); if (serverQueue) void window.agentBrowser.queueAgentTask?.(t, turboMode); else setWaiting((w) => [...w, t]); setSteeringText(''); }} title="Start this when the current task is done" className="h-7 px-2 rounded-md text-[12px] whitespace-nowrap text-mute hover:text-ink hover:bg-raise disabled:opacity-30 max-[400px]:hidden">
            Do next
          </button>
        )}
        {isRunning && (
          <button type="button" onClick={handleStop} className="h-7 px-2 rounded-md flex items-center gap-1.5 text-[12px] whitespace-nowrap text-bad hover:bg-raise">
            <Square className="w-3 h-3 fill-current" /> Stop
          </button>
        )}
        <button
          type="button"
          aria-label={isRunning ? 'Send guidance' : 'Send'}
          disabled={isRunning ? !steeringText.trim() : !prompt.trim()}
          onClick={(e) => (isRunning ? handleSteer(e) : handleRun())}
          className="ml-1 w-7 h-7 shrink-0 grid place-items-center rounded-md bg-accent text-accent-ink disabled:bg-raise disabled:text-mute hover:opacity-85 transition"
        >
          <ArrowUp className="w-4 h-4" />
        </button>
      </div>
    </div>
  );

  return (
    <aside
      style={{ width: expanded ? undefined : width, display: hidden ? 'none' : undefined }}
      className={`${expanded ? 'flex-1' : 'shrink-0'} min-w-0 h-full bg-bg border-l border-line text-ink flex flex-col relative`}
    >
      <header className="h-11 shrink-0 pl-3 pr-2 flex items-center gap-0.5 border-b border-line">
        <span className="flex items-center gap-2 min-w-0 flex-1">
          <Logo size={18} className="shrink-0" />
          <span className="text-[13px] font-medium truncate">{currentSession.messages.length ? currentSession.title : 'Tabhaus'}</span>
          <span className="flex items-center gap-1.5 text-[12px] text-mute shrink-0 whitespace-nowrap" role="status"><span className={`w-1.5 h-1.5 rounded-full ${STATUS[status].dot}`} />{STATUS[status].label}</span>
        </span>
        <button onClick={handleNewChat} title="New chat" aria-label="New chat" className={iconBtn}><Plus className="w-4 h-4" /></button>
        <button onClick={() => setHistoryOpen(!historyOpen)} title="Chat history" aria-label="Chat history" aria-expanded={historyOpen} className={iconBtn}><Clock className="w-4 h-4" /></button>
        {onOpenSettings && <button onClick={onOpenSettings} title="Settings" aria-label="Settings" className={iconBtn}><Settings className="w-4 h-4" /></button>}
        {onToggleExpand && <button onClick={onToggleExpand} title={expanded ? 'Show the page' : 'Fill the window'} aria-label={expanded ? 'Show the page' : 'Fill the window'} className={iconBtn}>
          {expanded ? <Minimize2 className="w-4 h-4" /> : <Maximize2 className="w-4 h-4" />}
        </button>}
        {onClose && <button onClick={onClose} title="Close Assistant" aria-label="Close Assistant" className={iconBtn}><X className="w-4 h-4" /></button>}
      </header>

      {historyOpen && (
        <div className="absolute inset-x-0 top-11 bottom-0 z-30 bg-bg flex flex-col">
          <div className={`${column} flex-1 overflow-y-auto p-2 space-y-px`}>
            {sessions.map((sess) => (
              <div key={sess.id} className={`group flex items-center pr-1 rounded-md ${sess.id === currentSessionId ? 'bg-raise' : 'hover:bg-raise'}`}>
                <button onClick={() => handleSelectSession(sess.id)} className="flex-1 min-w-0 text-left px-2.5 py-2">
                  <span className="block truncate text-[13px]">{sess.title}</span>
                  <span className="block text-[11.5px] text-mute tnum">{new Date(sess.updatedAt).toLocaleString([], { month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit' })}</span>
                </button>
                <button onClick={(e) => handleDeleteSession(e, sess.id)} aria-label={`Delete ${sess.title}`} className={`${iconBtn} opacity-0 group-hover:opacity-100 focus:opacity-100`}><Trash2 className="w-3.5 h-3.5" /></button>
              </div>
            ))}
          </div>
          <div className="px-3 py-2 border-t border-line flex justify-between">
            <button onClick={() => confirm('Delete every conversation? This cannot be undone.') && handleClearAllHistory()} className="h-7 px-2 rounded-md text-[12px] text-bad hover:bg-raise">Clear all</button>
            <button onClick={() => setHistoryOpen(false)} className="h-7 px-2 rounded-md text-[12px] text-mute hover:text-ink hover:bg-raise">Back to chat</button>
          </div>
        </div>
      )}

      {unfinished && !isRunning && (
        <div data-testid="unfinished" className="px-3 py-2.5 border-b border-line bg-panel flex items-center gap-2 text-[12.5px]">
          <span className="min-w-0 flex-1"><span className="block text-mute">Unfinished, {unfinished.tasks.filter((t) => t.status === 'completed').length} of {unfinished.tasks.length} steps done</span><span className="block truncate text-ink">{unfinished.goal}</span></span>
          <button className="h-7 px-2.5 rounded-md bg-accent text-accent-ink text-[12px] font-medium hover:opacity-85" onClick={() => { runSessionRef.current = currentSessionId; onClearLogs(); lastLoggedSuccessIdRef.current = null; setUnfinished(null); void window.agentBrowser.resumeAgentTask?.(currentSession.messages.map((m) => ({ role: m.role, content: m.content }))); }}>Resume</button>
          <button aria-label="Dismiss" className={iconBtn} onClick={() => { void window.agentBrowser.dismissUnfinished?.(unfinished.id); setUnfinished(null); }}><X className="w-4 h-4" /></button>
        </div>
      )}
      {approvalRequest && <ApprovalCard key={approvalRequest.id} req={approvalRequest} typed={typed} />}

      <div className="flex-1 overflow-y-auto overflow-x-hidden px-4 py-5 [scrollbar-gutter:stable]">
        <div className={`${column} ${empty ? 'min-h-full flex flex-col justify-center' : 'space-y-5'}`}>
          {empty && (
            <div className="space-y-6">
              <div>
                <h2 className={`${expanded ? 'text-[26px]' : 'text-[19px]'} font-semibold tracking-[-0.02em] leading-tight`}>What can I take off your plate?</h2>
                <p className="text-[13px] text-mute mt-2 leading-relaxed max-w-[52ch]">I ask for what I need first, do the work here on your computer, and check with you before anything that cannot be undone.</p>
              </div>
              <div>
                <p className="text-[11.5px] font-medium text-mute mb-1.5">Try</p>
                <div className="rounded-lg border border-line bg-panel divide-y divide-line overflow-hidden">
                  {IDEAS.map(({ icon: Icon, text }) => (
                    <button key={text} onClick={() => setPrompt(text)} className="w-full flex items-start gap-2.5 text-left px-3 py-2.5 text-[13px] leading-snug text-ink hover:bg-raise transition-colors">
                      <Icon className="w-3.5 h-3.5 mt-[3px] text-mute shrink-0" /> {text}
                    </button>
                  ))}
                </div>
              </div>
            </div>
          )}

          {currentSession.messages.map((msg) =>
            msg.role === 'user' ? (
              <div key={msg.id} className="flex justify-end">
                <div className="max-w-[85%] rounded-lg bg-raise px-3 py-2 text-[13.5px] leading-relaxed whitespace-pre-wrap break-words select-text">{msg.content}</div>
              </div>
            ) : (
              <article key={msg.id} className="space-y-3">
                {(msg.label || msg.isError) && <p className={`text-[12px] font-medium ${msg.isError ? 'text-bad' : 'text-mute'}`}>{msg.label ?? 'Not finished'}</p>}
                <Markdown text={msg.content} onOpen={openUrl} />
                {msg.deliverables && msg.deliverables.length > 0 && <FileList items={msg.deliverables} />}
                {msg.plan && <PlanView plan={msg.plan} live={false} />}
                {msg.actions && msg.actions.length > 0 && (
                  <details className="text-[12px] text-mute group">
                    <summary className="cursor-pointer list-none flex items-center gap-1 hover:text-ink"><ChevronRight className="w-3 h-3 group-open:rotate-90 transition" /> {msg.actions.length} steps</summary>
                    <ol className="mt-2 space-y-1 max-h-52 overflow-y-auto border-l border-line pl-3 select-text">
                      {msg.actions.map((x) => <li key={x.id} className="break-words">{x.message.split('\n')[0]}</li>)}
                    </ol>
                  </details>
                )}
              </article>
            )
          )}

          {isRunning && (
            <div className="space-y-3" aria-live="polite">
              <p className="flex items-center gap-2 text-[13px] text-mute min-w-0">
                <Loader2 className="w-3.5 h-3.5 animate-spin text-ember shrink-0" />
                <span className={status === 'awaiting_approval' ? 'text-ink' : 'truncate'}>{status === 'awaiting_approval' ? (approvalRequest?.fields ? 'Paused. Fill in the form above and press Save and start.' : 'Paused. Choose above to continue.') : logs[logs.length - 1]?.message.split('\n')[0] ?? 'Planning'}</span>
              </p>
              {taskPlan && taskPlan.tasks.length > 0 && <PlanView plan={taskPlan} live />}
              {deliverables.length > 0 && <FileList items={deliverables} />}
            </div>
          )}
        </div>
        <div ref={logsEndRef} />
      </div>

      <div className="p-3 pt-0 shrink-0">{composer}</div>
    </aside>
  );
};
