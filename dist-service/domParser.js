"use strict";
Object.defineProperty(exports, "__esModule", { value: true });
exports.extractPageSnapshot = extractPageSnapshot;
exports.extractPageSnapshotFromWebContents = extractPageSnapshotFromWebContents;
exports.formatSnapshotForLLM = formatSnapshotForLLM;
exports.injectSetOfMarks = injectSetOfMarks;
exports.clearSetOfMarks = clearSetOfMarks;
async function extractPageSnapshot(page) {
    const maxAttempts = 6;
    for (let attempt = 1; attempt <= maxAttempts; attempt++) {
        try {
            if (page.isClosed()) {
                throw new Error('Browser page was closed.');
            }
            await page.waitForLoadState('domcontentloaded', { timeout: 8000 }).catch(() => { });
            const url = page.url();
            const title = await page.title().catch(() => '');
            const result = await page.evaluate(() => {
                const MAX_ELEMENTS = 90;
                const MAX_TEXT_LENGTH = 3600;
                // Clear previous agent IDs
                document.querySelectorAll('[data-agent-id]').forEach((el) => {
                    el.removeAttribute('data-agent-id');
                });
                const primarySelector = [
                    'input:not([type="hidden"])',
                    'textarea',
                    'select',
                    'button',
                    '[role="button"]',
                    '[role="textbox"]',
                    '[role="combobox"]',
                    '[contenteditable="true"]',
                    '[role="checkbox"]',
                    '[role="radio"]',
                    '[role="tab"]',
                    'canvas',
                ].join(',');
                const isSearchEngine = /bing\.com|google\.com/i.test(window.location.hostname);
                const searchResultLinks = isSearchEngine
                    ? Array.from(document.querySelectorAll('#b_results .b_algo h2 a, #b_results .b_algo a, #rso a, .results a'))
                    : [];
                const linkSelector = 'a[href], [role="link"]';
                // Prioritize search result links, form controls & buttons first, then main-content links, then other links
                const primaryEls = Array.from(document.querySelectorAll(primarySelector));
                const allLinks = Array.from(document.querySelectorAll(linkSelector));
                const nonNavLinks = allLinks.filter((el) => !el.closest('header, nav, #b_header, .b_scopebar, .b_nav, footer, #b_footer'));
                const mainLinks = nonNavLinks.filter((el) => Boolean(el.closest('main, [role="main"], article, section, #b_results, #rso')));
                const otherLinks = isSearchEngine ? [] : nonNavLinks.filter((el) => !el.closest('main, [role="main"], article, section'));
                const seen = new Set();
                const candidates = [];
                for (const el of [...searchResultLinks, ...primaryEls, ...mainLinks, ...otherLinks]) {
                    if (!seen.has(el)) {
                        seen.add(el);
                        candidates.push(el);
                    }
                }
                const elements = [];
                const isVisible = (el) => {
                    if (el instanceof HTMLInputElement && el.type === 'file') {
                        return true;
                    }
                    const style = window.getComputedStyle(el);
                    if (style.display === 'none' || style.visibility === 'hidden' || style.opacity === '0') {
                        return false;
                    }
                    const rect = el.getBoundingClientRect();
                    return rect.width > 0 && rect.height > 0;
                };
                const isJunkLink = (text, href) => {
                    const combined = `${text} ${href}`.toLowerCase();
                    const label = text.trim().toLowerCase();
                    if (/^(all|images|videos|maps|news|shopping|copilot|chat|sign in|settings|feedback|tools|more)$/i.test(label)) {
                        return true;
                    }
                    if (/\b(privacy|terms|advertising|ad choices|cookie|copyright|about us|feedback|help center|support|investor relations|press|legal|accessibility|sitemap)\b/i.test(combined)) {
                        return true;
                    }
                    if (/bing\.com\/(images|videos|maps|news|shop|copilot|\?FORM)/i.test(href)) {
                        return true;
                    }
                    if (/microsoft\.com\/(servicesagreement|privacy|help)/i.test(href)) {
                        return true;
                    }
                    return false;
                };
                const getLabel = (el) => {
                    const ariaLabel = el.getAttribute('aria-label');
                    if (ariaLabel?.trim())
                        return ariaLabel.trim();
                    const labelledBy = el.getAttribute('aria-labelledby');
                    if (labelledBy) {
                        const refText = labelledBy
                            .split(/\s+/)
                            .map((id) => document.getElementById(id)?.innerText?.trim() || '')
                            .filter(Boolean)
                            .join(' ');
                        if (refText)
                            return refText;
                    }
                    if (el.id) {
                        const explicitLabel = document.querySelector(`label[for="${CSS.escape(el.id)}"]`);
                        if (explicitLabel?.innerText?.trim()) {
                            return explicitLabel.innerText.trim();
                        }
                    }
                    const parentLabel = el.closest('label');
                    if (parentLabel?.innerText?.trim()) {
                        return parentLabel.innerText.trim();
                    }
                    if (el instanceof HTMLInputElement || el instanceof HTMLTextAreaElement) {
                        if (el.placeholder?.trim())
                            return el.placeholder.trim();
                        if (el.type === 'submit' || el.type === 'button') {
                            if (el.value?.trim())
                                return el.value.trim();
                        }
                    }
                    const innerText = el.innerText?.replace(/\s+/g, ' ').trim();
                    if (innerText)
                        return innerText.slice(0, 90);
                    const titleAttr = el.getAttribute('title') || el.getAttribute('name') || el.id;
                    return titleAttr ? titleAttr.trim().slice(0, 90) : '';
                };
                let counter = 1;
                for (const el of candidates) {
                    if (elements.length >= MAX_ELEMENTS)
                        break;
                    if (!isVisible(el))
                        continue;
                    const tag = el.tagName.toLowerCase();
                    if (el instanceof HTMLInputElement && el.type === 'hidden')
                        continue;
                    const label = getLabel(el).slice(0, 90);
                    const href = el instanceof HTMLAnchorElement ? el.href || '' : '';
                    if ((tag === 'a' || tag === 'button') && isJunkLink(label, href)) {
                        continue;
                    }
                    const agentId = `ag-${counter++}`;
                    el.setAttribute('data-agent-id', agentId);
                    const rect = el.getBoundingClientRect();
                    const item = {
                        id: agentId,
                        tag,
                        label,
                        bbox: {
                            x: Math.round(rect.left),
                            y: Math.round(rect.top),
                            width: Math.round(rect.width),
                            height: Math.round(rect.height),
                        },
                    };
                    const role = el.getAttribute('role');
                    if (role)
                        item.role = role;
                    if (el instanceof HTMLInputElement) {
                        item.type = el.type || 'text';
                        if (el.placeholder)
                            item.placeholder = el.placeholder;
                        if (el.type === 'checkbox' || el.type === 'radio') {
                            item.checked = el.checked;
                        }
                        else if (el.type !== 'password' && el.type !== 'file' && el.value) {
                            item.value = el.value.slice(0, 80);
                        }
                        if (el.disabled)
                            item.disabled = true;
                    }
                    else if (el instanceof HTMLTextAreaElement) {
                        if (el.placeholder)
                            item.placeholder = el.placeholder;
                        if (el.value)
                            item.value = el.value.slice(0, 80);
                        if (el.disabled)
                            item.disabled = true;
                    }
                    else if (el instanceof HTMLSelectElement) {
                        item.options = Array.from(el.options)
                            .slice(0, 15)
                            .map((opt) => opt.text.trim())
                            .filter(Boolean);
                        item.value = el.options[el.selectedIndex]?.text?.trim();
                        if (el.disabled)
                            item.disabled = true;
                    }
                    else if (el instanceof HTMLAnchorElement) {
                        let h = el.href || '';
                        try {
                            if (h.includes('bing.com/ck/a')) {
                                const uParam = new URL(h).searchParams.get('u');
                                if (uParam && uParam.startsWith('a1')) {
                                    const decoded = window.atob(uParam.slice(2));
                                    if (decoded.startsWith('http'))
                                        h = decoded;
                                }
                            }
                        }
                        catch { }
                        if (h)
                            item.href = h.slice(0, 300);
                    }
                    else if (el instanceof HTMLButtonElement) {
                        if (el.type)
                            item.type = el.type;
                        if (el.disabled)
                            item.disabled = true;
                    }
                    elements.push(item);
                }
                const rawText = document.body?.innerText || '';
                const cleanText = rawText
                    .split('\n')
                    .map((line) => line.trim())
                    .filter((line) => line.length > 0)
                    .join('\n')
                    .slice(0, MAX_TEXT_LENGTH);
                return { elements, textContent: cleanText };
            });
            return {
                url,
                title,
                textContent: result.textContent,
                elements: result.elements,
            };
        }
        catch (err) {
            const msg = err instanceof Error ? err.message : String(err);
            const isNavOrContextError = /execution context was destroyed|cannot find context|navigation|frame was detached|target closed|protocol error/i.test(msg);
            if (attempt < maxAttempts && isNavOrContextError && !page.isClosed()) {
                const delay = Math.min(attempt * 600, 2500);
                await page.waitForTimeout(delay);
                await page.waitForLoadState('domcontentloaded', { timeout: 10000 }).catch(() => { });
                continue;
            }
            throw err;
        }
    }
    throw new Error('Failed to extract page snapshot after multiple navigation retries.');
}
const WEBCONTENTS_SNAPSHOT_SCRIPT = `(() => {
  const MAX_ELEMENTS = 170;
  const MAX_TEXT_LENGTH = 7000;
  document.querySelectorAll('[data-agent-id]').forEach((el) => el.removeAttribute('data-agent-id'));
  const isSearchEngine = /bing\\.com|google\\.com/i.test(window.location.hostname);
  const searchResultLinks = isSearchEngine
    ? Array.from(document.querySelectorAll('#b_results .b_algo h2 a, #b_results .b_algo a, #rso a, .results a'))
    : [];
  const primarySelector = 'input:not([type="hidden"]),textarea,select,button,[role="button"],[role="textbox"],[role="combobox"],[contenteditable="true"],[role="checkbox"],[role="radio"],[role="tab"],canvas';
  const primaryEls = Array.from(document.querySelectorAll(primarySelector));
  // Big embedded frames (LTI tools, quizzes, players) are listed so the agent can open them as a page.
  const frames = Array.from(document.querySelectorAll('iframe[src]')).filter((f) => { const r = f.getBoundingClientRect(); return /^https?:/.test(f.src) && !/doubleclick|googlesyndication|adservice|amazon-adsystem|adnxs|taboola|outbrain|recaptcha/i.test(f.src) && r.width > 200 && r.height > 120; });
  primaryEls.push(...frames);
  const allLinks = Array.from(document.querySelectorAll('a[href], [role="link"]'));
  const nonNavLinks = allLinks.filter(
    (el) => !el.closest('header, nav, #b_header, .b_scopebar, .b_nav, footer, #b_footer')
  );
  const mainLinks = nonNavLinks.filter((el) => Boolean(el.closest('main, [role="main"], article, section, #b_results, #rso')));
  const otherLinks = isSearchEngine ? [] : nonNavLinks.filter((el) => !el.closest('main, [role="main"], article, section'));
  const seen = new Set();
  const candidates = [];
  const links = Array.from(document.querySelectorAll('nav a[href], header a[href]'));
  // Things that act like buttons without being one.
  const clicky = Array.from(document.querySelectorAll('[onclick], [tabindex="0"], [role="menuitem"], [role="option"], [role="switch"], summary, label, li, td, span, div')).filter((el) => (el.hasAttribute('onclick') || el.getAttribute('role') || el.tagName === 'SUMMARY' || (getComputedStyle(el).cursor === 'pointer' && el.parentElement && getComputedStyle(el.parentElement).cursor !== 'pointer')) && !el.querySelector('a, button, input') && !el.closest('a, button') && (el.innerText || '').trim().length < 120).slice(0, 80);
  for (const el of [...searchResultLinks, ...primaryEls, ...mainLinks, ...clicky, ...otherLinks, ...links]) {
    if (!seen.has(el)) { seen.add(el); candidates.push(el); }
  }
  const isVisible = (el) => {
    if (el instanceof HTMLInputElement && el.type === 'file') return true;
    const style = window.getComputedStyle(el);
    if (style.display === 'none' || style.visibility === 'hidden' || style.opacity === '0') return false;
    const rect = el.getBoundingClientRect();
    return rect.width > 0 && rect.height > 0;
  };
  const isJunkLink = (text, href) => {
    const label = (text || '').trim().toLowerCase();
    if (/^(all|images|videos|maps|news|shopping|copilot|chat|sign in|settings|feedback|tools|more)$/i.test(label)) return true;
    return (
      /\\b(privacy|terms|advertising|ad choices|cookie|copyright|about us|feedback|help center|support|investor relations|press|legal|accessibility|sitemap)\\b/i.test(text + ' ' + href) ||
      /bing\\.com\\/(images|videos|maps|news|shop|copilot|\\?FORM)/i.test(href) ||
      /microsoft\\.com\\/(servicesagreement|privacy|help)/i.test(href)
    );
  };
  const getLabel = (el) => {
    const aria = el.getAttribute('aria-label');
    if (aria && aria.trim()) return aria.trim();
    const lb = el.getAttribute('aria-labelledby');
    if (lb) {
      const t = lb.split(/\\s+/).map((id) => document.getElementById(id)?.innerText?.trim() || '').filter(Boolean).join(' ');
      if (t) return t;
    }
    if (el.id) {
      const lbl = document.querySelector('label[for="' + CSS.escape(el.id) + '"]');
      if (lbl && lbl.innerText && lbl.innerText.trim()) return lbl.innerText.trim();
    }
    const pLbl = el.closest('label');
    if (pLbl && pLbl.innerText && pLbl.innerText.trim()) return pLbl.innerText.trim();
    if (el instanceof HTMLInputElement || el instanceof HTMLTextAreaElement) {
      if (el.placeholder && el.placeholder.trim()) return el.placeholder.trim();
      if ((el.type === 'submit' || el.type === 'button') && el.value && el.value.trim()) return el.value.trim();
    }
    const it = el.innerText ? el.innerText.replace(/\\s+/g, ' ').trim() : '';
    if (it) return it.slice(0, 90);
    const attr = el.getAttribute('title') || el.getAttribute('name') || el.id;
    return attr ? attr.trim().slice(0, 90) : '';
  };
  // An open dialog first, then what is on screen, then the rest.
  const dialog = Array.from(document.querySelectorAll('[role="dialog"], dialog[open], [aria-modal="true"]')).filter(isVisible).pop();
  const rank = (el) => { if (dialog && dialog.contains(el)) return 0; const r = el.getBoundingClientRect(); return r.bottom > 0 && r.top < innerHeight ? 1 : 2; };
  const order = new Map(candidates.map((el, i) => [el, i]));
  const ranks = new Map(candidates.map((el) => [el, rank(el)]));
  candidates.sort((a, b) => ranks.get(a) - ranks.get(b) || order.get(a) - order.get(b));
  const elements = [];
  let counter = 1;
  for (const el of candidates) {
    if (elements.length >= MAX_ELEMENTS) break;
    if (!isVisible(el)) continue;
    const tag = el.tagName.toLowerCase();
    if (el instanceof HTMLInputElement && el.type === 'hidden') continue;
    const label = getLabel(el).slice(0, 90);
    const href = el instanceof HTMLAnchorElement ? el.href || '' : '';
    if ((tag === 'a' || tag === 'button') && isJunkLink(label, href)) continue;
    const agentId = 'ag-' + (counter++);
    el.setAttribute('data-agent-id', agentId);
    const rect = el.getBoundingClientRect();
    const item = {
      id: agentId,
      tag,
      label,
      bbox: {
        x: Math.round(rect.left),
        y: Math.round(rect.top),
        width: Math.round(rect.width),
        height: Math.round(rect.height),
      },
    };
    const role = el.getAttribute('role');
    if (role) item.role = role;
    if (el instanceof HTMLInputElement) {
      item.type = el.type || 'text';
      if (el.placeholder) item.placeholder = el.placeholder;
      if (el.type === 'checkbox' || el.type === 'radio') item.checked = el.checked;
      else if (el.type !== 'password' && el.type !== 'file' && el.value) item.value = el.value.slice(0, 80);
      if (el.disabled) item.disabled = true;
    } else if (el instanceof HTMLTextAreaElement) {
      if (el.placeholder) item.placeholder = el.placeholder;
      if (el.value) item.value = el.value.slice(0, 80);
      if (el.disabled) item.disabled = true;
    } else if (el instanceof HTMLSelectElement) {
      item.options = Array.from(el.options).slice(0, 15).map((o) => o.text.trim()).filter(Boolean);
      item.value = el.options[el.selectedIndex]?.text?.trim();
      if (el.disabled) item.disabled = true;
    } else if (el instanceof HTMLAnchorElement && el.href) {
      let h = el.href;
      try {
        if (h.includes('bing.com/ck/a')) {
          const uParam = new URL(h).searchParams.get('u');
          if (uParam && uParam.startsWith('a1')) {
            const decoded = window.atob(uParam.slice(2));
            if (decoded.startsWith('http')) h = decoded;
          }
        }
      } catch {}
      item.href = h.slice(0, 300);
    } else if (el instanceof HTMLButtonElement) {
      if (el.type) item.type = el.type;
      if (el.disabled) item.disabled = true;
    } else if (el instanceof HTMLIFrameElement) {
      item.href = el.src.slice(0, 300);
      item.label = 'embedded frame: ' + (label || el.title || el.name || new URL(el.src).hostname);
    }
    item.el = el;
    elements.push(item);
  }
  // Twenty identical "Move" buttons are useless without the row each belongs to.
  const counts = {};
  for (const e of elements) counts[e.label] = (counts[e.label] || 0) + 1;
  for (const e of elements) {
    if (counts[e.label] > 1 || e.label.length < 3) {
      let n = e.el;
      for (let i = 0; i < 6 && n.parentElement; i++) {
        n = n.parentElement;
        const t = (n.innerText || '').replace(/\\s+/g, ' ').trim();
        if (t.length > 220) break;
        if (t.length > e.label.length + 4) e.context = t.slice(0, 110);
        if (n.matches('tr, li, [role="row"], article, fieldset')) break;
      }
    }
    delete e.el;
  }
  // Same-site frames can be read directly; their text matters more than the wrapper's menus.
  const frameText = Array.from(document.querySelectorAll('iframe')).map((f) => { try { return f.contentDocument?.body?.innerText || ''; } catch { return ''; } }).filter(Boolean).join('\\n');
  const bodyText = document.body?.innerText || '';
  const allText = frameText ? bodyText.slice(0, 3000) + '\\n[Inside an embedded frame]\\n' + frameText : bodyText;
  const cleanText = allText.split('\\n').map((l) => l.trim()).filter(Boolean).join('\\n').slice(0, MAX_TEXT_LENGTH);
  return { elements, textContent: cleanText };
})()`;
async function extractPageSnapshotFromWebContents(wc) {
    const url = wc.getURL() || '';
    const title = wc.getTitle() || '';
    const result = (await wc.executeJavaScript(WEBCONTENTS_SNAPSHOT_SCRIPT));
    return {
        url,
        title,
        textContent: result?.textContent || '',
        elements: result?.elements || [],
    };
}
function formatSnapshotForLLM(snapshot) {
    const elemLines = snapshot.elements.map((el) => {
        const attrs = [`[${el.id}]`, `<${el.tag}${el.type ? ` type="${el.type}"` : ''}${el.role ? ` role="${el.role}"` : ''}>`];
        if (el.label)
            attrs.push(`label="${el.label.replace(/"/g, "'")}"`);
        if (el.value)
            attrs.push(`value="${el.value.replace(/"/g, "'")}"`);
        if (el.checked !== undefined)
            attrs.push(`checked=${el.checked}`);
        if (el.options?.length)
            attrs.push(`options=[${el.options.join(' | ')}]`);
        if (el.href)
            attrs.push(`href="${el.href.slice(0, 90)}"`);
        if (el.context)
            attrs.push(`in="${el.context.replace(/"/g, "'")}"`);
        if (el.mark)
            attrs.push(`<<${el.mark}>>`);
        if (el.disabled)
            attrs.push('DISABLED');
        return attrs.join(' ');
    });
    return [
        `PAGE URL: ${snapshot.url}`,
        `PAGE TITLE: ${snapshot.title}`,
        ``,
        `VISIBLE PAGE TEXT & DATA:`,
        snapshot.textContent,
        ``,
        `INTERACTIVE ELEMENTS (${snapshot.elements.length}):`,
        elemLines.join('\n'),
    ].join('\n');
}
/**
 * Injects high-visibility Set-of-Mark (SoM) numbered badges over interactive elements
 * for multimodal vision model reasoning.
 */
async function injectSetOfMarks(wc) {
    if (!wc || wc.isDestroyed())
        return;
    await wc
        .executeJavaScript(`
    (() => {
      document.querySelectorAll('.agent-som-badge').forEach((b) => b.remove());
      const elements = document.querySelectorAll('[data-agent-id]');
      elements.forEach((el) => {
        const id = el.getAttribute('data-agent-id');
        if (!id) return;
        const rect = el.getBoundingClientRect();
        if (rect.width === 0 || rect.height === 0) return;
        const badge = document.createElement('div');
        badge.className = 'agent-som-badge';
        badge.textContent = id.replace('ag-', '');
        badge.style.cssText = [
          'position: fixed',
          'left: ' + Math.max(0, rect.left - 2) + 'px',
          'top: ' + Math.max(0, rect.top - 2) + 'px',
          'background: #ef4444',
          'color: #ffffff',
          'font-size: 10px',
          'font-weight: 700',
          'line-height: 1',
          'padding: 2px 4px',
          'border-radius: 3px',
          'box-shadow: 0 1px 4px rgba(0,0,0,0.6)',
          'z-index: 2147483640',
          'pointer-events: none',
          'font-family: ui-monospace, Menlo, monospace',
        ].join(';');
        document.documentElement.appendChild(badge);
      });
    })()
  `)
        .catch(() => { });
}
/**
 * Removes all Set-of-Mark badges from the active tab.
 */
async function clearSetOfMarks(wc) {
    if (!wc || wc.isDestroyed())
        return;
    await wc
        .executeJavaScript(`
    (() => {
      document.querySelectorAll('.agent-som-badge').forEach((b) => b.remove());
    })()
  `)
        .catch(() => { });
}
