import React from 'react';
import { Check, ExternalLink, FileText, Loader2, Square, X } from 'lucide-react';
import type { DeliverableItem, TaskPlan } from '../types';

export const PlanView: React.FC<{ plan: TaskPlan; live: boolean }> = ({ plan, live }) => (
  <div data-testid={live ? 'live-plan' : 'done-plan'} className="rounded-lg border border-line bg-panel divide-y divide-line overflow-hidden">
    {plan.tasks.map((t) => (
      <details key={t.id} data-status={t.status} data-testid="subtask" className="text-[12.5px]">
        <summary className="flex items-center gap-2.5 px-3 py-2 cursor-pointer list-none hover:bg-raise transition-colors">
          <span className="w-4 grid place-items-center shrink-0">
            {t.status === 'completed' ? <Check className="w-3.5 h-3.5 text-ok" />
              : t.status === 'running' ? <Loader2 className="w-3.5 h-3.5 text-ember animate-spin" />
                : t.status === 'failed' ? <X className="w-3.5 h-3.5 text-bad" />
                  : <span className="w-2 h-2 rounded-full border border-mute" />}
          </span>
          <span className="min-w-0 flex-1">
            <span className="block truncate text-ink">{t.title}</span>
            {t.status === 'running' && t.progress && <span className="block truncate text-[11.5px] text-mute">{t.progress}</span>}
          </span>
          {t.startedAt && t.finishedAt && <span className="text-[11px] text-mute shrink-0 tnum">{Math.max(1, Math.round((t.finishedAt - t.startedAt) / 1000))}s</span>}
          {(t.status === 'skipped' || t.status === 'stopped') && <span className="text-[11px] text-mute">{t.status}</span>}
          {live && (t.status === 'running' || t.status === 'pending') && (
            <button
              type="button"
              aria-label={`Stop ${t.title}`}
              title="Stop this step"
              className="p-1 rounded text-mute hover:text-bad hover:bg-bg"
              onClick={(e) => {
                e.preventDefault();
                void window.agentBrowser.stopSubTask(t.id);
              }}
            >
              <Square className="w-2.5 h-2.5 fill-current" />
            </button>
          )}
        </summary>
        <div className="px-3 pb-3 pl-9 text-[12px] text-mute whitespace-pre-wrap max-h-44 overflow-y-auto select-text">{t.output || t.input}</div>
      </details>
    ))}
  </div>
);

export const FileList: React.FC<{ items: DeliverableItem[] }> = ({ items }) => (
  <div data-testid="deliverables" className="grid gap-1.5 [grid-template-columns:repeat(auto-fill,minmax(220px,1fr))]">
    {items.map((d) => (
      <div key={d.filePath} className="flex items-center rounded-lg border border-line bg-panel overflow-hidden">
        <button type="button" onClick={() => window.agentBrowser.openDeliverable(d.filePath).catch((e) => alert(e instanceof Error ? e.message : String(e)))} className="flex-1 min-w-0 flex items-center gap-2.5 px-3 py-2 text-left text-[12.5px] text-ink hover:bg-raise transition-colors">
          <FileText className="w-4 h-4 text-mute shrink-0" />
          <span className="truncate">{d.name}</span>
        </button>
        <button type="button" title="Show in Finder" aria-label={`Show ${d.name} in Finder`} onClick={() => void window.agentBrowser.revealDeliverable(d.filePath)} className="p-2.5 text-mute hover:text-ink hover:bg-raise transition-colors">
          <ExternalLink className="w-3.5 h-3.5" />
        </button>
      </div>
    ))}
  </div>
);
