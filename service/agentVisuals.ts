import type { WebContents } from './webContents';
import type { PageImage } from './pageImage';

/**
 * Self-contained in-page visual interaction script for browser AI actions.
 * Provides:
 * 1. Floating Top Glassmorphic HUD Banner
 * 2. Animated AI Laser Cursor with pulse ring
 * 3. Element Spotlight Bounding Box with action badges
 * 4. Expanding Click Ripple animation
 * 5. Visual Input Typing & field verification feedback
 */
export const AGENT_INPAGE_SCRIPT = `
(() => {
  if (window.__agentVisualsInitialized && document.getElementById('agent-visuals-root')) return;
  window.__agentVisualsInitialized = true;

  // Everything lives in a shadow root and is built node by node: pages with strict CSP or
  // Trusted Types (Gmail, YouTube) reject injected <style> tags and innerHTML.
  const host = document.createElement('div');
  host.id = 'agent-visuals-root';
  host.setAttribute('aria-hidden', 'true');
  const shadow = host.attachShadow({ mode: 'open' });
  const sheet = new CSSStyleSheet();
  sheet.replaceSync(\`
    #layer {
      position: fixed;
      inset: 0;
      pointer-events: none;
      z-index: 2147483647;
      font-family: -apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, "Helvetica Neue", sans-serif;
    }

    /* Floating Top HUD */
    .agent-hud {
      position: fixed;
      top: 14px;
      left: 50%;
      transform: translateX(-50%) translateY(0);
      display: flex;
      align-items: center;
      gap: 10px;
      padding: 7px 16px;
      background: rgba(15, 17, 23, 0.92);
      backdrop-filter: blur(20px);
      -webkit-backdrop-filter: blur(20px);
      border: 1px solid rgba(59, 130, 246, 0.45);
      box-shadow: 0 10px 30px rgba(0, 0, 0, 0.6), 0 0 20px rgba(59, 130, 246, 0.25);
      border-radius: 9999px;
      color: #f8fafc;
      font-size: 12px;
      font-weight: 500;
      pointer-events: none;
      transition: all 0.3s cubic-bezier(0.16, 1, 0.3, 1);
      user-select: none;
      max-width: 90vw;
    }
    .agent-hud-glow {
      position: absolute;
      inset: -1px;
      border-radius: 9999px;
      background: linear-gradient(90deg, rgba(59,130,246,0.3), rgba(168,85,247,0.3), rgba(59,130,246,0.3));
      z-index: -1;
      opacity: 0.7;
      filter: blur(4px);
    }
    .agent-hud-dot {
      width: 8px;
      height: 8px;
      border-radius: 50%;
      background: #38bdf8;
      box-shadow: 0 0 10px #38bdf8;
      animation: agentPulse 1.5s infinite ease-in-out;
      flex-shrink: 0;
    }
    @keyframes agentPulse {
      0%, 100% { transform: scale(1); opacity: 1; }
      50% { transform: scale(1.4); opacity: 0.55; }
    }
    .agent-hud-brand {
      font-weight: 700;
      background: linear-gradient(135deg, #60a5fa, #c084fc);
      -webkit-background-clip: text;
      -webkit-text-fill-color: transparent;
      display: flex;
      align-items: center;
      gap: 5px;
      flex-shrink: 0;
      letter-spacing: -0.01em;
    }
    .agent-hud-action {
      color: #f1f5f9;
      max-width: 380px;
      overflow: hidden;
      text-overflow: ellipsis;
      white-space: nowrap;
      font-weight: 500;
    }
    .agent-hud-badge {
      font-size: 10px;
      font-family: ui-monospace, SFMono-Regular, Menlo, monospace;
      padding: 2px 8px;
      border-radius: 12px;
      background: rgba(59, 130, 246, 0.18);
      border: 1px solid rgba(59, 130, 246, 0.4);
      color: #93c5fd;
      flex-shrink: 0;
      font-weight: 600;
    }

    /* AI Laser Cursor */
    .agent-cursor {
      position: fixed;
      top: 0;
      left: 0;
      width: 28px;
      height: 28px;
      pointer-events: none;
      z-index: 2147483647;
      transition: transform 0.38s cubic-bezier(0.2, 0.9, 0.3, 1), opacity 0.25s ease;
      opacity: 0;
      transform: translate(-100px, -100px);
    }
    .agent-cursor.active {
      opacity: 1;
    }
    .agent-cursor-pointer {
      width: 22px;
      height: 22px;
      filter: drop-shadow(0 2px 10px rgba(59, 130, 246, 0.85));
    }
    .agent-cursor-pulse {
      position: absolute;
      top: -6px;
      left: -6px;
      width: 34px;
      height: 34px;
      border-radius: 50%;
      border: 2px solid rgba(96, 165, 250, 0.65);
      animation: agentCursorRing 1.8s infinite ease-out;
    }
    @keyframes agentCursorRing {
      0% { transform: scale(0.6); opacity: 0.9; }
      100% { transform: scale(1.5); opacity: 0; }
    }

    /* Element Spotlight Box */
    .agent-spotlight {
      position: fixed;
      pointer-events: none;
      border: 2px solid #3b82f6;
      border-radius: 8px;
      box-shadow: 0 0 0 2px rgba(59, 130, 246, 0.25), 0 0 25px rgba(59, 130, 246, 0.55), inset 0 0 12px rgba(59, 130, 246, 0.15);
      transition: all 0.32s cubic-bezier(0.2, 0.9, 0.3, 1);
      opacity: 0;
      z-index: 2147483646;
    }
    .agent-spotlight.active {
      opacity: 1;
    }
    .agent-spotlight-tag {
      position: absolute;
      bottom: calc(100% + 5px);
      left: 0;
      padding: 3px 9px;
      background: linear-gradient(135deg, #2563eb, #7c3aed);
      color: white;
      font-size: 11px;
      font-weight: 600;
      border-radius: 6px;
      white-space: nowrap;
      box-shadow: 0 4px 12px rgba(0, 0, 0, 0.35);
      display: flex;
      align-items: center;
      gap: 5px;
      pointer-events: none;
    }

    /* Click Ripple Wave */
    .agent-ripple {
      position: fixed;
      width: 50px;
      height: 50px;
      border-radius: 50%;
      pointer-events: none;
      background: radial-gradient(circle, rgba(147, 197, 253, 0.9) 0%, rgba(59, 130, 246, 0.5) 40%, rgba(59, 130, 246, 0) 70%);
      transform: translate(-50%, -50%) scale(0.2);
      animation: agentRippleKeyframes 0.52s ease-out forwards;
      z-index: 2147483647;
    }
    @keyframes agentRippleKeyframes {
      0% { transform: translate(-50%, -50%) scale(0.2); opacity: 1; }
      100% { transform: translate(-50%, -50%) scale(2.8); opacity: 0; }
    }

    
    .agent-plan { display: none; gap: 5px; align-items: center; flex-shrink: 0; }
    .agent-plan.active { display: flex; }
    .agent-pill { width: 18px; height: 5px; border-radius: 3px; background: rgba(148,163,184,0.35); }
    .agent-pill.running { background: #38bdf8; animation: agentPulseBar 1.2s infinite ease-in-out; }
    .agent-pill.completed { background: #34d399; }
    .agent-pill.failed, .agent-pill.stopped { background: #f87171; }
    .agent-pill.skipped { background: #64748b; }
    @keyframes agentPulseBar { 0%,100% { opacity: 1; } 50% { opacity: 0.4; } }
    @media (prefers-reduced-motion: reduce) { * { animation: none !important; transition: none !important; } }
\`);
  shadow.adoptedStyleSheets = [sheet];

  const SVG = 'http://www.w3.org/2000/svg';
  const h = (tag, attrs, kids) => {
    const el = document.createElement(tag);
    for (const k in (attrs || {})) k === 'text' ? (el.textContent = attrs[k]) : el.setAttribute(k, attrs[k]);
    for (const c of (kids || [])) el.appendChild(c);
    return el;
  };
  const svg = (size, cls, paths) => {
    const el = document.createElementNS(SVG, 'svg');
    el.setAttribute('viewBox', '0 0 24 24');
    el.setAttribute('width', size); el.setAttribute('height', size);
    if (cls) el.setAttribute('class', cls);
    for (const p of paths) {
      const n = document.createElementNS(SVG, 'path');
      for (const k in p) n.setAttribute(k, p[k]);
      el.appendChild(n);
    }
    return el;
  };

  const action = h('div', { class: 'agent-hud-action', id: '__agent_hud_action__', text: 'Initializing...' });
  const badge = h('div', { class: 'agent-hud-badge', id: '__agent_hud_badge__' });
  badge.style.display = 'none';
  const plan = h('div', { class: 'agent-plan', id: '__agent_hud_plan__' });
  const hud = h('div', { class: 'agent-hud', id: '__agent_hud__' }, [
    h('div', { class: 'agent-hud-glow' }),
    h('div', { class: 'agent-hud-dot' }),
    h('div', { class: 'agent-hud-brand' }, [
      svg('14', '', [{ d: 'M13 2L3 14h9l-1 8 10-12h-9l1-8z', fill: 'none', stroke: '#93c5fd', 'stroke-width': '2.5', 'stroke-linejoin': 'round' }]),
      h('span', { text: 'Tabhaus' }),
    ]),
    action, badge, plan,
  ]);
  hud.style.display = 'none';
  const tagText = h('span', { id: '__agent_tag_text__', text: 'AI Action' });
  const spotlight = h('div', { class: 'agent-spotlight', id: '__agent_spotlight__' }, [
    h('div', { class: 'agent-spotlight-tag', id: '__agent_spotlight_tag__' }, [h('span', { text: '\\u26a1' }), tagText]),
  ]);
  const cursor = h('div', { class: 'agent-cursor', id: '__agent_cursor__' }, [
    h('div', { class: 'agent-cursor-pulse' }),
    svg('22', 'agent-cursor-pointer', [{ d: 'M4 3L11.5 21L14.5 13.5L22 10.5L4 3Z', fill: '#60a5fa', stroke: '#ffffff', 'stroke-width': '1.5', 'stroke-linejoin': 'round' }]),
  ]);
  const layer = h('div', { id: 'layer' }, [hud, spotlight, cursor]);
  shadow.appendChild(layer);
  (document.documentElement || document).appendChild(host);

  let target = null;
  let offset = null;
  const follow = () => {
    if (!target) return;
    if (!target.isConnected) { target = null; spotlight.classList.remove('active'); return; }
    const r = target.getBoundingClientRect();
    if (r.width === 0 && r.height === 0) return;
    spotlight.style.top = (r.top - 4) + 'px';
    spotlight.style.left = (r.left - 4) + 'px';
    spotlight.style.width = (r.width + 8) + 'px';
    spotlight.style.height = (r.height + 8) + 'px';
    const x = r.left + (offset ? offset.x : r.width / 2);
    const y = r.top + (offset ? offset.y : r.height / 2);
    cursor.style.transform = 'translate(' + x + 'px, ' + y + 'px)';
  };
  window.addEventListener('scroll', follow, { passive: true, capture: true });
  window.addEventListener('resize', follow, { passive: true });

  window.__agentSetHUD = (text, b) => {
    hud.style.display = 'flex';
    action.textContent = text || 'Working...';
    badge.style.display = b ? 'block' : 'none';
    badge.textContent = b || '';
  };
  window.__agentSetPlan = (tasks) => {
    plan.textContent = '';
    plan.classList.toggle('active', tasks.length > 1);
    for (const t of tasks) plan.appendChild(h('div', { class: 'agent-pill ' + t.status, title: t.title }));
    if (tasks.length) hud.style.display = 'flex';
  };
  window.__agentSpotlight = (el, label) => {
    if (!el) return;
    target = el; offset = null;
    tagText.textContent = label || 'AI Action';
    follow();
    spotlight.classList.add('active');
    cursor.classList.add('active');
  };
  window.__agentSpotlightCoords = (x, y, w, hh, label) => {
    target = null;
    tagText.textContent = label || 'AI Target';
    spotlight.style.left = (x - 4) + 'px';
    spotlight.style.top = (y - 4) + 'px';
    spotlight.style.width = (Math.max(w, 20) + 8) + 'px';
    spotlight.style.height = (Math.max(hh, 20) + 8) + 'px';
    spotlight.classList.add('active');
    cursor.style.transform = 'translate(' + (x + w / 2) + 'px, ' + (y + hh / 2) + 'px)';
    cursor.classList.add('active');
  };
  window.__agentMoveCursor = (x, y) => {
    target = null;
    cursor.style.transform = 'translate(' + x + 'px, ' + y + 'px)';
    cursor.classList.add('active');
  };
  window.__agentRipple = (x, y) => {
    const r = h('div', { class: 'agent-ripple' });
    r.style.left = x + 'px'; r.style.top = y + 'px';
    layer.appendChild(r);
    setTimeout(() => r.remove(), 600);
  };
  window.__agentHide = (hidden) => { layer.style.display = hidden ? 'none' : 'block'; };
  window.__agentClear = () => {
    target = null;
    hud.style.display = 'none';
    plan.textContent = ''; plan.classList.remove('active');
    spotlight.classList.remove('active');
    cursor.classList.remove('active');
    layer.querySelectorAll('.agent-ripple').forEach((r) => r.remove());
    layer.style.display = 'block';
  };
})();
`;

export async function safeExecute<T = unknown>(
  wc: WebContents,
  code: string,
  timeoutMs = 3000
): Promise<T | null> {
  if (!wc || wc.isDestroyed()) return null;
  const url = wc.getURL() || '';
  if (!url || url === 'about:blank' || url.startsWith('agent://')) return null;

  try {
    const res = await Promise.race([
      wc.executeJavaScript(code),
      new Promise<null>((resolve) => setTimeout(() => resolve(null), timeoutMs)),
    ]);
    return res as T;
  } catch {
    return null;
  }
}

/** Injects the visual layer into the page (idempotent). */
export async function injectAgentVisuals(wc: WebContents): Promise<void> {
  await safeExecute(wc, AGENT_INPAGE_SCRIPT, 2000);
}

export interface HudPlanItem {
  title: string;
  status: string;
}

interface HudState {
  text: string;
  badge: string;
  plan: HudPlanItem[];
}
const hudState = new WeakMap<WebContents, HudState>();

async function renderHud(wc: WebContents): Promise<void> {
  const s = hudState.get(wc);
  if (!s) return;
  await injectAgentVisuals(wc);
  if (hudState.get(wc) !== s) return; // cleared or replaced while injecting
  await safeExecute(
    wc,
    `(() => {
      window.__agentSetHUD?.(${JSON.stringify(s.text)}, ${JSON.stringify(s.badge)});
      window.__agentSetPlan?.(${JSON.stringify(s.plan)});
    })()`,
    2000
  );
}

export async function updateAgentHUD(wc: WebContents, actionText: string, badgeText?: string): Promise<void> {
  hudState.set(wc, { text: actionText, badge: badgeText || '', plan: hudState.get(wc)?.plan || [] });
  await renderHud(wc);
}

export async function updateAgentPlan(wc: WebContents, plan: HudPlanItem[]): Promise<void> {
  const prev = hudState.get(wc);
  hudState.set(wc, { text: prev?.text || 'Working...', badge: prev?.badge || '', plan });
  await renderHud(wc);
}

/** Keeps the HUD on screen across page navigations for the lifetime of a task. Returns a detach function. */
export function keepVisualsAlive(wc: WebContents): () => void {
  const onReady = () => void renderHud(wc);
  wc.on('dom-ready', onReady);
  return () => {
    if (!wc.isDestroyed()) wc.removeListener('dom-ready', onReady);
  };
}

/** Screenshot without our own overlays in frame. */
export async function captureClean(wc: WebContents): Promise<PageImage | null> {
  if (wc.isDestroyed()) return null;
  await safeExecute(
    wc,
    'new Promise((r) => { window.__agentHide?.(true); requestAnimationFrame(() => requestAnimationFrame(() => r(true))); setTimeout(() => r(true), 250); })',
    400
  );
  try {
    const img = await Promise.race([
      wc.capturePage(),
      new Promise<null>((r) => setTimeout(() => r(null), 3000)),
    ]);
    return img && !img.isEmpty() ? img : null;
  } catch {
    return null;
  } finally {
    await safeExecute(wc, 'window.__agentHide?.(false)', 400);
  }
}

/** sendInputEvent takes view pixels; page coordinates are CSS pixels. */
function toView(wc: WebContents, x: number, y: number): { x: number; y: number } {
  const z = wc.getZoomFactor() || 1;
  return { x: Math.round(x * z), y: Math.round(y * z) };
}

async function realClick(wc: WebContents, x: number, y: number): Promise<void> {
  const p = toView(wc, x, y);
  wc.sendInputEvent({ type: 'mouseMove', ...p });
  wc.sendInputEvent({ type: 'mouseDown', ...p, button: 'left', clickCount: 1 });
  await new Promise((r) => setTimeout(r, 50));
  if (!wc.isDestroyed()) wc.sendInputEvent({ type: 'mouseUp', ...p, button: 'left', clickCount: 1 });
}

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

export async function visualSpotlightElement(
  wc: WebContents,
  elementFinderJs: string,
  actionLabel: string
): Promise<boolean> {
  await injectAgentVisuals(wc);
  const ok = await safeExecute<boolean>(
    wc,
    `(() => {
      const el = (${elementFinderJs});
      if (!el) return false;
      el.scrollIntoView({ behavior: 'instant', block: 'center', inline: 'nearest' });
      window.__agentSpotlight?.(el, ${JSON.stringify(actionLabel)});
      return true;
    })()`,
    2500
  );
  return Boolean(ok);
}

/**
 * Clicks an element exactly once. A real mouse click is sent when the element is actually on top at
 * that point; otherwise a single DOM click is used. Returns false when the element was not found.
 */
export async function visualClickElement(
  wc: WebContents,
  elementFinderJs: string,
  actionLabel: string
): Promise<boolean> {
  if (!wc || wc.isDestroyed()) return false;
  if (!(await visualSpotlightElement(wc, elementFinderJs, actionLabel))) return false;
  await sleep(220);

  const hit = await safeExecute<{ x: number; y: number; direct: boolean } | null>(
    wc,
    `(() => {
      const el = (${elementFinderJs});
      if (!el) return null;
      const r = el.getBoundingClientRect();
      const x = Math.round(r.left + r.width / 2);
      const y = Math.round(r.top + r.height / 2);
      window.__agentRipple?.(x, y);
      let top = x >= 0 && y >= 0 && x < innerWidth && y < innerHeight ? document.elementFromPoint(x, y) : null;
      while (top && top.shadowRoot && top !== el) { const inner = top.shadowRoot.elementFromPoint(x, y); if (!inner || inner === top) break; top = inner; }
      const direct = Boolean(top && (top === el || el.contains(top) || (top.closest('label') && top.closest('label').control === el)));
      if (!direct) el.click();
      return { x, y, direct };
    })()`,
    2500
  );
  if (!hit || wc.isDestroyed()) return false;
  if (hit.direct) await realClick(wc, hit.x, hit.y);
  await sleep(60);
  return true;
}

/**
 * Types into an input, textarea or rich-text editor and verifies the text landed.
 * Uses native setters (React-safe) and Chromium text insertion for contenteditable.
 */
export async function visualTypeInput(
  wc: WebContents,
  inputFinderJs: string,
  value: string,
  fieldLabel: string
): Promise<boolean> {
  if (!wc || wc.isDestroyed()) return false;
  if (!(await visualSpotlightElement(wc, inputFinderJs, `Typing ${fieldLabel}`))) return false;
  await sleep(200);

  const kind = await safeExecute<string>(
    wc,
    `(() => {
      const el = (${inputFinderJs});
      if (!el) return 'missing';
      el.focus();
      if (el instanceof HTMLInputElement || el instanceof HTMLTextAreaElement) {
        const proto = el instanceof HTMLInputElement ? HTMLInputElement.prototype : HTMLTextAreaElement.prototype;
        Object.getOwnPropertyDescriptor(proto, 'value').set.call(el, ${JSON.stringify(value)});
        el.dispatchEvent(new InputEvent('input', { bubbles: true, inputType: 'insertText', data: ${JSON.stringify(value)} }));
        el.dispatchEvent(new Event('change', { bubbles: true }));
        return 'value';
      }
      if (el.isContentEditable) {
        const range = document.createRange();
        range.selectNodeContents(el);
        const sel = getSelection();
        sel.removeAllRanges();
        sel.addRange(range);
        return 'rich';
      }
      return 'unsupported';
    })()`,
    2500
  );
  if (kind === 'rich') await wc.insertText(value).catch(() => {});
  else if (kind !== 'value') return false;

  const ok = await safeExecute<boolean>(
    wc,
    `(() => {
      const el = (${inputFinderJs});
      if (!el) return false;
      const want = ${JSON.stringify(value)}.replace(/\\s+/g, '');
      let got = ('value' in el ? el.value : el.innerText || '').replace(/\\s+/g, '');
      if (got !== want && el.isContentEditable) {
        // insertText needs a focused frame; fall back to the editing command.
        const range = document.createRange();
        range.selectNodeContents(el);
        const sel = getSelection();
        sel.removeAllRanges();
        sel.addRange(range);
        document.execCommand('insertText', false, ${JSON.stringify(value)});
        got = (el.innerText || '').replace(/\\s+/g, '');
      }
      const ok = got === want || (want.length > 0 && got.includes(want));
      if (ok) {
        const prev = el.style.outline;
        el.style.outline = '2px solid #10b981';
        setTimeout(() => { el.style.outline = prev; }, 1200);
      }
      return ok;
    })()`,
    2500
  );
  return Boolean(ok);
}

/** Moves the visible cursor, and the real mouse, to page coordinates. */
export async function visualMoveTo(wc: WebContents, x: number, y: number, actionLabel?: string): Promise<boolean> {
  if (!wc || wc.isDestroyed()) return false;
  await injectAgentVisuals(wc);
  await safeExecute(
    wc,
    actionLabel
      ? `window.__agentSpotlightCoords?.(${x - 15}, ${y - 15}, 30, 30, ${JSON.stringify(actionLabel)})`
      : `window.__agentMoveCursor?.(${x}, ${y})`,
    1500
  );
  if (wc.isDestroyed()) return false;
  wc.sendInputEvent({ type: 'mouseMove', ...toView(wc, x, y) });
  return true;
}

/** Coordinate click for canvas games and vision-guided targets. */
export async function visualClickAt(wc: WebContents, x: number, y: number, actionLabel?: string): Promise<boolean> {
  if (!wc || wc.isDestroyed()) return false;
  await injectAgentVisuals(wc);
  await safeExecute(
    wc,
    `window.__agentSpotlightCoords?.(${x - 16}, ${y - 16}, 32, 32, ${JSON.stringify(actionLabel || 'Click')});
     window.__agentRipple?.(${x}, ${y});`,
    1500
  );
  await sleep(120);
  if (wc.isDestroyed()) return false;
  await realClick(wc, x, y);
  return true;
}

const KEY_CODES: Record<string, string> = {
  ArrowUp: 'Up',
  ArrowDown: 'Down',
  ArrowLeft: 'Left',
  ArrowRight: 'Right',
  Enter: 'Return',
  ' ': 'Space',
};

/** Sends one real key press. Accepts DOM key names ("ArrowUp") or accelerator names ("Up"). */
export async function pressKey(wc: WebContents, key: string, holdMs = 40): Promise<void> {
  const keyCode = KEY_CODES[key] || key;
  wc.sendInputEvent({ type: 'keyDown', keyCode });
  if (keyCode.length === 1 || keyCode === 'Space' || keyCode === 'Return') {
    wc.sendInputEvent({ type: 'char', keyCode: keyCode === 'Space' ? ' ' : keyCode });
  }
  await sleep(holdMs);
  if (!wc.isDestroyed()) wc.sendInputEvent({ type: 'keyUp', keyCode });
}

export async function visualKeyPress(wc: WebContents, key: string, label?: string): Promise<boolean> {
  if (!wc || wc.isDestroyed()) return false;
  if (label) await updateAgentHUD(wc, label, 'Key');
  await pressKey(wc, key);
  return true;
}

/** Removes the overlays when the task completes or stops. */
export async function clearAgentVisuals(wc: WebContents): Promise<void> {
  hudState.delete(wc);
  await safeExecute(
    wc,
    `window.__agentClear?.(); document.querySelectorAll('.agent-som-badge').forEach((b) => b.remove());`,
    1500
  );
}
