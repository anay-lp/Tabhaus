import React, { useEffect, useRef, useState } from 'react';
import { Check, Eye, Paperclip } from 'lucide-react';
import type { ApprovalRequest, ApprovalResponse, IntakeField } from '../types';

const input =
  'w-full h-8 rounded-md bg-bg border border-line px-2.5 text-[13px] text-ink placeholder:text-mute focus:outline-none focus:border-mute transition-colors';
const primary =
  'h-8 px-3.5 rounded-md bg-accent text-accent-ink text-[12.5px] font-medium hover:opacity-85 disabled:opacity-30 transition flex items-center justify-center gap-1.5 whitespace-nowrap';
const quiet = 'h-8 px-3 rounded-md text-[12.5px] text-mute hover:text-ink hover:bg-raise transition-colors whitespace-nowrap';

const TITLES: Record<string, string> = {
  intake: 'I need your answer to start',
  account_batch: 'Choose accounts',
  account_single: 'Sign in to this account?',
  form_submit: 'Review before continuing',
  generic: 'Your turn',
};

export const ApprovalCard: React.FC<{ req: ApprovalRequest; typed?: { id: number; text: string } | null }> = ({ req, typed }) => {
  const [values, setValues] = useState<Record<string, unknown>>({});
  const [picked, setPicked] = useState<Set<string>>(new Set());
  const [zoomed, setZoomed] = useState(false);
  const [note, setNote] = useState('');

  useEffect(() => {
    setValues(Object.fromEntries((req.fields ?? []).map((f) => [f.key, f.type === 'checklist' ? f.options ?? [] : f.suggestions?.[0] ?? ''])));
    setPicked(new Set(req.accounts?.map((a) => a.id)));
    setZoomed(false);
    setNote('');
  }, [req]);

  const reply = (r: boolean | ApprovalResponse) => void window.agentBrowser.approveAgentAction(r, req.id);
  const set = (key: string, v: unknown) => setValues((prev) => ({ ...prev, [key]: v }));
  const filled = (v: unknown) => (Array.isArray(v) ? v.length > 0 : Boolean(String(v ?? '').trim()));
  const validUrl = (v: unknown) => /^(https?:\/\/)?(localhost|127\.0\.0\.1|[\w-]+(\.[\w-]+)+)(:\d+)?(\/\S*)?$/i.test(String(v).trim());
  const bad = (f: IntakeField) => f.format === 'url' && filled(values[f.key]) && !validUrl(values[f.key]);
  // Bring the form to the user's attention, ready to type in.
  const card = useRef<HTMLElement>(null);
  useEffect(() => {
    if (!req.fields) return;
    const first = Array.from(card.current?.querySelectorAll<HTMLInputElement>('input:not([type=checkbox]), textarea') ?? []).find((el) => !el.value);
    first?.focus();
  }, [req]);
  // Something typed in the chat box while the form waits is meant as an answer.
  useEffect(() => {
    if (!typed || !req.fields) return;
    const f = req.fields.find((x) => (x.type === 'text' || x.type === 'long') && !filled(values[x.key])) ?? req.fields.find((x) => x.type === 'text');
    if (f) set(f.key, typed.text);
  }, [typed]);
  const ready = !(req.fields ?? []).some(bad) && (req.fields ?? []).every((f) => f.optional || filled(values[f.key]));

  const pickResume = async (key: string) => {
    const file = await window.agentBrowser.pickFile();
    if (!file) return;
    set(key, file);
    setNote('Reading your resume…');
    try {
      const found = (await window.agentBrowser.readResume(file)) as Record<string, string>;
      let count = 0;
      setValues((prev) => {
        const next = { ...prev };
        for (const f of req.fields ?? []) {
          const v = f.key.startsWith('profile.') ? found[f.key.slice(8)] : undefined;
          if (v && !filled(next[f.key])) {
            next[f.key] = v;
            count++;
          }
        }
        return next;
      });
      setNote(count ? 'Filled in from your resume. Please check it.' : 'Resume attached.');
    } catch (e) {
      setNote((e instanceof Error ? e.message : String(e)).replace(/^Error invoking.*?: (Error: )?/, ''));
    }
  };

  const type = req.type ?? 'generic';
  return (
    <section
      ref={card}
      data-testid="approval-card"
      aria-label={TITLES[type]}
      className="w-[calc(100%-24px)] max-w-3xl self-center mt-3 rounded-lg border border-line bg-panel shadow-[0_1px_2px_rgba(0,0,0,0.06),0_8px_24px_-12px_rgba(0,0,0,0.25)] max-h-[70%] shrink-0 flex flex-col overflow-hidden"
    >
      <div className="overflow-y-auto p-3.5 space-y-3.5">
        <header className="min-w-0">
          <h3 className="flex items-center gap-2 text-[13px] font-medium text-ink"><span className="w-1.5 h-1.5 rounded-full bg-ember shrink-0" />{TITLES[type]}</h3>
          <p className="text-[13px] text-mute leading-relaxed mt-1">{req.actionSummary}</p>
        </header>

        {req.previewText && (
          <pre data-testid="approval-preview" className="p-3 rounded-md bg-bg border border-line text-[12.5px] leading-relaxed text-ink whitespace-pre-wrap break-words max-h-64 overflow-y-auto select-text font-sans">
            {req.previewText}
          </pre>
        )}
        {req.previewScreenshot && (
          <button type="button" onClick={() => setZoomed(!zoomed)} title={zoomed ? 'Collapse' : 'Expand'} className={`block w-full rounded-lg overflow-hidden border border-line ${zoomed ? '' : 'max-h-40'}`}>
            <img src={req.previewScreenshot} alt="The page as it looks now" className="w-full object-cover object-top" />
          </button>
        )}

        {req.fields?.map((f) => (
          <div key={f.key} className="space-y-1">
            <label htmlFor={`f-${f.key}`} className="text-[12px] font-medium text-ink flex justify-between">
              {f.label}
              {f.optional && <span className="text-mute font-normal">Optional</span>}
            </label>
            {f.type === 'long' ? (
              <textarea id={`f-${f.key}`} rows={4} className={`${input} h-auto py-2`} placeholder={f.hint} value={String(values[f.key] ?? '')} onChange={(e) => set(f.key, e.target.value)} />
            ) : f.type === 'choice' ? (
              <div className="flex flex-wrap gap-1.5" role="radiogroup" aria-label={f.label}>
                {f.options?.map((o) => (
                  <button key={o} type="button" role="radio" aria-checked={values[f.key] === o} onClick={() => set(f.key, o)} className={`h-7 px-3 rounded-md border text-[12.5px] transition-colors ${values[f.key] === o ? 'border-ink bg-raise text-ink' : 'border-line text-mute hover:text-ink'}`}>
                    {o}
                  </button>
                ))}
              </div>
            ) : f.type === 'checklist' ? (
              <div className="rounded-lg border border-line divide-y divide-line max-h-52 overflow-y-auto">
                {f.options?.map((o) => {
                  const list = (values[f.key] as string[]) ?? [];
                  return (
                    <label key={o} className="flex items-center gap-2.5 px-3 py-2 text-[13px] text-ink hover:bg-raise cursor-pointer">
                      <input type="checkbox" className="accent-[var(--accent)]" checked={list.includes(o)} onChange={(e) => set(f.key, e.target.checked ? [...list, o] : list.filter((x) => x !== o))} />
                      <span className="truncate">{o}</span>
                    </label>
                  );
                })}
              </div>
            ) : f.type === 'file' ? (
              <button id={`f-${f.key}`} type="button" onClick={() => void pickResume(f.key)} className={`${input} flex items-center gap-2 text-left`}>
                <Paperclip className="w-3.5 h-3.5 text-mute shrink-0" />
                <span className="truncate">{String(values[f.key] || '').split('/').pop() || 'Choose a file'}</span>
              </button>
            ) : (
              <input id={`f-${f.key}`} className={input} placeholder={f.hint} value={String(values[f.key] ?? '')} onChange={(e) => set(f.key, e.target.value)} />
            )}
            {f.suggestions && f.suggestions.length > 1 && (
              <div className="flex flex-wrap gap-1.5 pt-1">
                {f.suggestions.map((s) => (
                  <button key={s} type="button" onClick={() => set(f.key, s)} className={`h-6 px-2 rounded-md border text-[12px] max-w-full truncate transition-colors ${values[f.key] === s ? 'border-ink bg-raise text-ink' : 'border-line text-mute hover:text-ink'}`}>{s.replace(/^https?:\/\//, '')}</button>
                ))}
              </div>
            )}
            {f.suggestions?.[0] && values[f.key] === f.suggestions[0] && <p className="text-[11.5px] text-mute">Found in your tabs or history. Change it if it is wrong.</p>}
            {bad(f) && <p role="alert" className="text-[11.5px] text-bad">That is not a web address. Use something like moodle.school.edu.</p>}
            {f.type === 'file' && <p className="text-[11.5px] text-mute">{note || f.hint}</p>}
          </div>
        ))}

        {type === 'account_batch' && (
          <div className="rounded-lg border border-line divide-y divide-line max-h-56 overflow-y-auto">
            {req.accounts?.map((a) => (
              <label key={a.id} className="flex items-center gap-2.5 px-3 py-2 text-[13px] hover:bg-raise cursor-pointer">
                <input type="checkbox" className="accent-[var(--accent)]" checked={picked.has(a.id)} onChange={(e) => setPicked((prev) => { const n = new Set(prev); if (e.target.checked) n.add(a.id); else n.delete(a.id); return n; })} />
                <span className="text-ink truncate">{a.service}</span>
                <span className="text-mute truncate ml-auto">{a.username}</span>
              </label>
            ))}
          </div>
        )}
        {!req.fields && req.type !== 'account_batch' && <p className="text-[12px] text-mute truncate" title={req.elementLabel}>{req.elementLabel}</p>}
      </div>

      <footer className="px-3.5 py-2.5 border-t border-line flex flex-row-reverse items-center gap-1.5 flex-wrap">
        {type === 'account_batch' ? (
          <>
            <button className={primary} disabled={!picked.size} onClick={() => reply({ approved: true, mode: 'batch', selectedAccountIds: [...picked] })}>Sign in to {picked.size}</button>
            <button className={quiet} disabled={!picked.size} onClick={() => reply({ approved: true, mode: 'sequential', selectedAccountIds: [...picked] })}>One by one</button>
          </>
        ) : (
          <button className={primary} disabled={!ready} onClick={() => reply({ approved: true, mode: 'approve', values })}>
            <Check className="w-4 h-4" />
            {type === 'intake' ? (req.fields?.some((f) => f.type === 'checklist') ? 'Continue' : 'Save and start') : 'Approve'}
          </button>
        )}
        {type === 'account_single' && <button className={quiet} onClick={() => reply({ approved: false, mode: 'skip' })}>Skip</button>}
        {req.previewScreenshot && (
          <button className={quiet} title="Show the page" aria-label="Show the page" onClick={() => void window.agentBrowser.focusAgentWindow?.()}><Eye className="w-4 h-4" /></button>
        )}
        <button className={quiet} onClick={() => reply({ approved: false, mode: 'cancel' })}>Cancel</button>
      </footer>
    </section>
  );
};
