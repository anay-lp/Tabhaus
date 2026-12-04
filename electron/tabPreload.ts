// tabPreload.ts
// Native Electron tab preload script.
// Handles autofill, the WebAuthn bridge, anti-detection (Botguard / Google Auth bypass), and prototype interception.

import { ipcRenderer, webFrame } from 'electron';

if (window.top === window) try {
  webFrame.executeJavaScript(`
    (() => {
      // 1. Remove automation flags (Botguard / Google Sign-in bypass)
      try {
        if (Object.getPrototypeOf(navigator) && 'webdriver' in Object.getPrototypeOf(navigator)) {
          delete Object.getPrototypeOf(navigator).webdriver;
        }
      } catch {}

      try {
        Object.defineProperty(navigator, 'webdriver', {
          get: () => undefined,
          configurable: true,
        });
      } catch {}

      // 2. Ensure standard window.chrome exists
      try {
        if (!window.chrome) {
          window.chrome = {};
        }
        if (!window.chrome.runtime) {
          window.chrome.runtime = {};
        }
        if (!window.chrome.loadTimes) {
          window.chrome.loadTimes = () => ({
            requestTime: Date.now() / 1000 - 0.2,
            startLoadTime: Date.now() / 1000 - 0.15,
            commitLoadTime: Date.now() / 1000 - 0.1,
            finishDocumentLoadTime: Date.now() / 1000,
            firstPaintTime: Date.now() / 1000 - 0.05,
            navigationType: 'Other',
            wasFetchedViaSpdy: true,
            wasNpnNegotiated: true,
            npnNegotiatedProtocol: 'h2',
          });
        }
        if (!window.chrome.csi) {
          window.chrome.csi = () => ({
            startE: Date.now() - 200,
            onloadT: Date.now(),
            pageT: 200,
            tran: 15,
          });
        }
      } catch {}

      // 3. WebAuthn Passkey bypass & safety timeouts
      if (typeof CredentialsContainer === 'undefined' || !CredentialsContainer.prototype || !CredentialsContainer.prototype.get) {
        return;
      }
      if (CredentialsContainer.prototype.get.__agentPatched) return;

      const origGet = CredentialsContainer.prototype.get;

      CredentialsContainer.prototype.get = async function(options) {
        // If conditional mediation (e.g. autofill suggestions), delegate to native browser
        if (options && options.mediation === 'conditional') {
          return origGet.call(this, options);
        }

        const hostname = window.location.hostname.toLowerCase();
        const rpId = (options && options.publicKey && options.publicKey.rpId) ? options.publicKey.rpId.toLowerCase() : '';
        const isGoogleAuth = hostname.includes('accounts.google.com') ||
                             hostname.includes('accounts.youtube.com') ||
                             rpId === 'google.com';

        if (isGoogleAuth) {
          // On macOS in Electron, Chromium lacks proprietary caBLE / system authenticator dialogs.
          // Leaving credentials.get unresolved causes an indefinite 180s freeze.
          // Rejecting immediately with NotAllowedError signals that the platform authenticator is unavailable,
          // instantly triggering Google's clean fallback flow (challenge/pk/presend -> password/2FA) with zero hang.
          console.info('[AgentBrowser] WebAuthn get intercepted on Google Auth. Rejecting with NotAllowedError to unblock UI.');
          throw new DOMException('The authenticator was unavailable or cancelled', 'NotAllowedError');
        }

        // For all other origins, enforce a 15-second safety timeout so credentials.get never hangs the tab indefinitely
        return new Promise((resolve, reject) => {
          const timeoutMs = (options && options.publicKey && options.publicKey.timeout) || 60000;
          const timer = setTimeout(() => {
            reject(new DOMException('Passkey operation timed out', 'TimeoutError'));
          }, Math.min(timeoutMs, 15000));

          origGet.call(this, options)
            .then(res => {
              clearTimeout(timer);
              resolve(res);
            })
            .catch(err => {
              clearTimeout(timer);
              reject(err);
            });
        });
      };

      CredentialsContainer.prototype.get.__agentPatched = true;
    })();
  `);
} catch (e) {
  // Ignore transient injection errors on internal/privileged frames
}


// --- Autofill --------------------------------------------------------------
// Runs in an isolated world in every frame, so page scripts cannot see saved accounts.

interface Account {
  id: string;
  username: string;
}

const USER_RE = /user|email|e-mail|login|identifier|account|phone/i;
const visible = (el: HTMLElement) => {
  const r = el.getBoundingClientRect();
  return r.width > 0 && r.height > 0 && getComputedStyle(el).visibility !== 'hidden';
};

let accounts: Account[] = [];
let preferredId: string | null = null;
let chosen: string | null = null;
let reported = '';
let fills = 0;
let touched = false; // the user typed here, so leave it alone

function deepInputs(): HTMLInputElement[] {
  const roots: Array<Document | ShadowRoot> = [document];
  for (let i = 0; i < roots.length && roots.length < 60; i++) {
    for (const el of roots[i].querySelectorAll('*')) if (el.shadowRoot) roots.push(el.shadowRoot);
  }
  return roots.flatMap((r) => Array.from(r.querySelectorAll('input'))).filter((i) => !i.disabled && !i.readOnly && visible(i));
}

function findForm(): { user: HTMLInputElement | null; pass: HTMLInputElement | null } | null {
  const inputs = deepInputs();
  const passwords = inputs.filter((i) => i.type === 'password');
  // Two password boxes, or a "new password" box, is a sign-up or a password change.
  if (passwords.length > 1 || passwords[0]?.autocomplete === 'new-password') return null;
  const pass = passwords[0] ?? null;
  const texts = inputs.filter((i) => ['text', 'email', 'tel', ''].includes(i.type));
  const hint = (i: HTMLInputElement) => `${i.name} ${i.id} ${i.autocomplete} ${i.placeholder} ${i.getAttribute('aria-label') ?? ''}`;
  const named = texts.filter((i) => i.type === 'email' || USER_RE.test(hint(i)));
  if (pass) {
    const form = pass.form;
    return { pass, user: named.find((i) => i.form === form) ?? texts.filter((i) => i.form === form).pop() ?? null };
  }
  // Username-first pages (Google, Yahoo, Microsoft, Disney): one login-like box on a sign-in page.
  const signIn = /sign.?in|log.?in|auth|account|identifier|onesite/i.test(location.href + document.title);
  const user = named.find((i) => /username|identifier|email/i.test(`${i.autocomplete} ${i.name} ${i.id} ${i.type}`));
  return user && signIn && !/search|newsletter|subscribe/i.test(hint(user)) ? { user, pass: null } : null;
}

function setValue(el: HTMLInputElement, value: string): void {
  Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')!.set!.call(el, value);
  el.dispatchEvent(new InputEvent('input', { bubbles: true, inputType: 'insertReplacementText', data: value }));
  el.dispatchEvent(new Event('change', { bubbles: true }));
}

async function fillAccount(id: string, submit = false): Promise<void> {
  const form = findForm();
  const secret = form && ((await ipcRenderer.invoke('autofill:secret', id)) as { username: string; password: string } | null);
  if (!form || !secret) return;
  chosen = id;
  if (form.user && form.user.value !== secret.username) setValue(form.user, secret.username);
  if (form.pass) setValue(form.pass, secret.password);
  if (!submit) return;
  const scope: ParentNode = (form.pass ?? form.user)?.form ?? document;
  const button = Array.from(scope.querySelectorAll<HTMLElement>('button, input[type="submit"], [role="button"]')).find(
    (b) => visible(b) && /^(sign in|log ?in|next|continue|submit)$/i.test((b.innerText || (b as HTMLInputElement).value || '').trim())
  );
  if (button) button.click();
  else (form.pass ?? form.user)?.form?.requestSubmit();
}

let popup: HTMLElement | null = null;
function closePopup(): void {
  popup?.remove();
  popup = null;
}

/** Suggestion list in a closed shadow root: the page can neither read nor restyle it. */
function showPopup(anchor: HTMLInputElement, rows: Array<{ label: string; pick: () => void }>): void {
  closePopup();
  if (!rows.length) return;
  const r = anchor.getBoundingClientRect();
  const host = document.createElement('div');
  host.style.cssText = `all:initial;position:fixed;left:${Math.max(4, r.left)}px;top:${r.bottom + 4}px;z-index:2147483647`;
  const root = host.attachShadow({ mode: 'closed' });
  const box = document.createElement('div');
  box.style.cssText = `min-width:${Math.max(220, r.width)}px;max-width:420px;max-height:220px;overflow:auto;background:#17181c;color:#ededf0;border:1px solid rgba(255,255,255,.14);border-radius:10px;box-shadow:0 12px 32px rgba(0,0,0,.45);font:13px -apple-system,sans-serif;padding:4px;box-sizing:border-box`;
  for (const row of rows) {
    const item = document.createElement('div');
    item.textContent = row.label;
    item.style.cssText = 'padding:8px 10px;border-radius:7px;cursor:pointer;overflow:hidden;text-overflow:ellipsis;white-space:nowrap';
    item.onmouseenter = () => (item.style.background = 'rgba(138,180,255,.16)');
    item.onmouseleave = () => (item.style.background = '');
    item.addEventListener('mousedown', (e) => {
      // Only a real click counts; a page cannot pick an account by script.
      if (!e.isTrusted) return;
      e.preventDefault();
      closePopup();
      row.pick();
    });
    box.appendChild(item);
  }
  root.appendChild(box);
  document.documentElement.appendChild(host);
  popup = host;
}

let profile: Record<string, string> | null | undefined;
async function suggest(el: HTMLInputElement): Promise<void> {
  const form = findForm();
  if (form && (el === form.user || el === form.pass)) {
    showPopup(el, accounts.map((a) => ({ label: a.username, pick: () => void fillAccount(a.id) })));
    return;
  }
  if (el.value) return;
  const token = el.autocomplete.split(' ').pop() || (el.type === 'email' ? 'email' : el.type === 'tel' ? 'tel' : '');
  if (!token) return;
  profile ??= (await ipcRenderer.invoke('autofill:profile')) as Record<string, string> | null;
  const value = profile?.[token];
  if (value && document.activeElement === el) showPopup(el, [{ label: value, pick: () => setValue(el, value) }]);
}

async function scan(): Promise<void> {
  const form = findForm();
  const key = `${location.href}|${Boolean(form)}|${Boolean(form?.pass)}`;
  if (key !== reported) {
    reported = key;
    fills = 0;
    touched = false;
    const res = (await ipcRenderer.invoke('autofill:form', Boolean(form), Boolean(form?.pass)).catch(() => null)) as { accounts: Account[]; preferred: string | null } | null;
    accounts = res?.accounts ?? [];
    preferredId = res?.preferred ?? null;
    if (key !== reported) return;
  }
  const id = chosen && accounts.some((a) => a.id === chosen) ? chosen : preferredId;
  if (!form || !id) return;
  // Pages such as Google's rebuild the form after loading and lose the value, so try again until it sticks.
  const target = form.pass ?? form.user;
  if (touched || fills >= 6 || !target || target.value || (form.user && form.user.value && !accounts.some((a) => a.username === form.user!.value))) return;
  fills++;
  await fillAccount(form.user?.value ? (accounts.find((a) => a.username === form.user!.value)?.id ?? id) : id);
}

function start(): void {
  let timer: ReturnType<typeof setTimeout> | null = null;
  const soon = () => {
    if (timer) return;
    timer = setTimeout(() => {
      timer = null;
      void scan();
    }, 250);
  };
  new MutationObserver(soon).observe(document.documentElement, { childList: true, subtree: true, attributes: true, attributeFilter: ['style', 'class', 'hidden', 'type'] });
  document.addEventListener('focusin', (e) => {
    const el = e.composedPath()[0];
    if (el instanceof HTMLInputElement) void suggest(el);
  });
  document.addEventListener('mousedown', closePopup);
  // Sign-in pages often focus the box before we can listen, so a click opens the list too.
  document.addEventListener('click', (e) => {
    const el = e.composedPath()[0];
    if (e.isTrusted && el instanceof HTMLInputElement) void suggest(el);
  });
  document.addEventListener('input', (e) => {
    if (e.isTrusted) touched = true;
    closePopup();
  });
  for (const ms of [600, 1500, 3000, 6000]) setTimeout(soon, ms);
  let href = location.href;
  setInterval(() => {
    if (location.href === href) return;
    href = location.href;
    soon();
  }, 700);
  window.addEventListener('scroll', closePopup, true);
  soon();
}

if (/^https?:$/.test(location.protocol)) {
  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', start);
  else start();
  ipcRenderer.on('autofill:now', (_e, m: { id: string; submit: boolean }) => void fillAccount(m.id, m.submit));
}
