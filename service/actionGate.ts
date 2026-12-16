import type { WebContents } from './webContents';
import { safeExecute } from './agentVisuals';

/** Words that mean a click commits something. Checked in code; the model cannot opt out. */
export const COMMIT_SOURCE =
  '\\b(submit|send|reply all|forward|pay|buy|purchase|place (your )?order|order now|check ?out|complete|finish|confirm|publish|post|tweet|share|transfer|withdraw|donate|book|reserve|subscribe|unsubscribe|sign ?up|register|create account|join now|apply|easy apply|delete|remove|erase|discard|deactivate|cancel (order|subscription|account|plan)|approve|authorize|allow access|accept (and|&)|i agree|drop|claim|trade|propose|place bid|turn in|save changes|start attempt|attempt quiz|re-?attempt|(start|begin) (the )?(quiz|exam|test|assessment|attempt)|mark as (done|complete))\\b';

/** Graded coursework: anything that commits here waits for the user even in Turbo. */
export const isGradedPage = (url: string): boolean =>
  /(^|\.)(webassign\.net|gradescope\.com|cengage\.com|mylabmastering\.pearson\.com|mathxl\.com)$/i.test(hostOf(url)) ||
  /\/mod\/(quiz|assign|lti|workshop|hvp|lesson)\/|\/web\/Student\/Assignment-Responses\b|\/courses\/\d+\/(quizzes|assignments)\//i.test(url);

const hostOf = (url: string): string => {
  try {
    return new URL(url).hostname;
  } catch {
    return '';
  }
};

export interface TargetInfo {
  found: boolean;
  commit: boolean;
  reason: string;
  label: string;
}

/**
 * Decides whether activating a target could be irreversible. `mode: 'enter'` covers submitting a form
 * by pressing Enter in one of its fields.
 */
export async function classifyTarget(
  wc: WebContents,
  finderJs: string,
  mode: 'click' | 'enter' = 'click'
): Promise<TargetInfo> {
  const res = await safeExecute<TargetInfo>(
    wc,
    `(() => {
      let el = (${finderJs});
      if (!el) return { found: false, commit: true, reason: 'not found', label: '' };
      el = el.closest('button, a, input, textarea, select, summary, label, [role="button"], [role="link"], [role="menuitem"], [contenteditable="true"]') || el;
      const text = (el.getAttribute('aria-label') || el.innerText || el.value || el.title || '').replace(/\\s+/g, ' ').trim().slice(0, 120);
      const COMMIT = new RegExp(${JSON.stringify(COMMIT_SOURCE)}, 'i');
      const form = el.form || el.closest('form');
      const isSearch = (f) => {
        if (!f) return false;
        if (f.getAttribute('role') === 'search' || f.closest('[role="search"]')) return true;
        if (f.querySelector('input[type="password"], textarea[required], input[type="file"]')) return false;
        const fields = Array.from(f.querySelectorAll('input:not([type=hidden]):not([type=submit]):not([type=button]):not([type=checkbox]):not([type=radio]), textarea'));
        if (f.querySelector('input[type="search"]') && fields.length <= 2) return true;
        return (f.method || 'get').toLowerCase() === 'get' && fields.length === 1 &&
          /(^q$|query|search|keyword|find)/i.test((fields[0].name || '') + ' ' + (fields[0].id || '') + ' ' + (fields[0].placeholder || '') + ' ' + (fields[0].getAttribute('aria-label') || ''));
      };
      const out = (commit, reason) => ({ found: true, commit, reason, label: text });
      if (${JSON.stringify(mode)} === 'enter') {
        if (el.matches('[type="search"], [role="searchbox"]') || isSearch(form)) return out(false, 'search');
        if (form) return out(true, 'submits a form');
        // Chat-style composers send on Enter without any form.
        if (el.isContentEditable || el.tagName === 'TEXTAREA') return out(true, 'may send a message');
        return out(false, 'no form');
      }
      if (el.matches('input:not([type=submit]):not([type=button]):not([type=image]):not([type=reset]), textarea, select, [contenteditable="true"]')) return out(false, 'field');
      const longLink = el.tagName === 'A' && text.length > 40;
      // A plain "Apply now" link only opens the application form; sending it is what waits for the user.
      const href = el.tagName === 'A' ? (el.getAttribute('href') || '') : '';
      if (href && !/^(#|javascript:)/i.test(href) && /^apply( now| here| online| for this (job|role|position))?$/i.test(text) && !form) return out(false, 'opens the application');
      if (COMMIT.test(text) && !longLink && !/^(search|send feedback)$/i.test(text)) return out(true, 'button text');
      const type = (el.getAttribute('type') || '').toLowerCase();
      const submits = type === 'submit' || type === 'image' || (el.tagName === 'BUTTON' && form && type !== 'button' && type !== 'reset');
      if (form && submits && !isSearch(form)) return out(true, 'submits a form');
      return out(false, 'ordinary');
    })()`,
    2500
  );
  // If the page cannot be inspected, fail closed.
  return res ?? { found: false, commit: true, reason: 'could not inspect the page', label: '' };
}
