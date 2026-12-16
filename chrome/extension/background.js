// Thin bridge: the agent lives in the Tabhaus service on this computer. The debugger attaches only while a task runs,
// and the browser shows its own "started debugging this browser" bar the whole time.
let port = null;
let connected = false;
const attached = new Set();
// Links and forms that would open a new tab (directly or through <base target>) stay in the agent's tab.
const STAY = `(() => { const keep = (n) => { if (n && (n.target || document.querySelector('base[target]')?.target) === '_blank') n.target = '_self'; }; addEventListener('click', (e) => keep(e.composedPath().find((n) => n.tagName === 'A')), true); addEventListener('submit', (e) => keep(e.target), true); })()`;
const panels = new Set();
const post = (m) => port && port.postMessage(m);
const toPanels = (m) => panels.forEach((p) => p.postMessage(m));
// Panel calls the service has not answered yet. If the connector drops, their answers never come: say so.
const inFlight = new Map();
function failInFlight() {
  for (const [rpc, p] of inFlight) {
    try {
      p.postMessage({ event: 'reply', id: rpc, error: "Lost the connection to Tabhaus's local service. Try again." });
    } catch {
      // That panel is closed.
    }
  }
  inFlight.clear();
}

async function handle(m) {
  const { method, tabId, params } = m;
  if (method === 'tabs') {
    const win = await chrome.windows.getLastFocused().catch(() => null);
    return (await chrome.tabs.query({})).map((t) => ({ id: t.id, url: t.url, title: t.title, active: t.active, status: t.status, focused: t.windowId === win?.id }));
  }
  if (method === 'open') return (await chrome.tabs.create({ url: params.url, active: false })).id;
  if (method === 'show') {
    const t = await chrome.tabs.update(tabId, { active: true });
    await chrome.windows.update(t.windowId, { focused: true });
    return true;
  }
  if (method === 'attach') {
    for (const t of await chrome.tabs.query({ active: true })) if (!onScreen.has(t.windowId)) onScreen.set(t.windowId, { now: t.id });
    // After Edge restarts this worker the tab can still be ours from before.
    if (!attached.has(tabId)) await chrome.debugger.attach({ tabId }, '1.3').catch((e) => { if (!/already attached/i.test(e.message)) throw e; });
    attached.add(tabId);
    // Pages behave as if they were in front, so the tab can stay in the background.
    // Links that would open a tab in front of the user stay in the agent's tab.
    await chrome.debugger.sendCommand({ tabId }, 'Page.enable').catch(() => {});
    await chrome.debugger.sendCommand({ tabId }, 'Page.addScriptToEvaluateOnNewDocument', { source: STAY }).catch(() => {});
    await chrome.debugger.sendCommand({ tabId }, 'Runtime.evaluate', { expression: STAY }).catch(() => {});
    await chrome.debugger.sendCommand({ tabId }, 'Emulation.setFocusEmulationEnabled', { enabled: true }).catch(() => {});
    return true;
  }
  if (method === 'detach') {
    if (attached.delete(tabId)) await chrome.debugger.detach({ tabId });
    return true;
  }
  if (method === 'navigate') return (await chrome.tabs.update(tabId, { url: params.url })).id;
  // Only for tabs the agent opened itself (a scheduled task's background tab).
  if (method === 'close') {
    if (attached.delete(tabId)) await chrome.debugger.detach({ tabId }).catch(() => {});
    await chrome.tabs.remove(tabId).catch(() => {});
    return true;
  }
  if (method === 'notify') {
    if (!chrome.notifications) return false;
    await chrome.notifications.create({ type: 'basic', iconUrl: 'icons/icon-128.png', title: String(params.title).slice(0, 120), message: String(params.body).slice(0, 300), priority: 0 });
    return true;
  }
  if (method === 'cdp') return chrome.debugger.sendCommand({ tabId }, params.name, params.args || {});
  throw new Error('Unknown method');
}

// Panel calls made while the service is starting wait here instead of failing.
let held = [];
function setConnected(v) {
  connected = v;
  toPanels({ event: 'connection', connected });
  if (v) for (const h of held.splice(0)) {
    inFlight.set(h.m.rpc, h.p);
    post({ event: 'rpc', rpc: h.m.rpc, method: h.m.method, args: h.m.args });
  }
}
/** A person wants Tabhaus (opened the panel or sent something): start the service if it is not running. */
let launching = 0;
// Someone wants Tabhaus while a quiet connection (one that may not start the service) is still being made.
let wantLaunch = false;
function wake() {
  if (connected) return;
  // Never replace a connection that is still being made: two at once race at the service, the one it keeps can
  // be the one being closed, and a task sent in that moment is lost. If this one cannot start the service,
  // it ends quickly and the next one does (see onDisconnect).
  if (port) {
    wantLaunch = true;
    return;
  }
  connect(true);
}

let retry = 1000;
function connect(launch = false) {
  if (port) return;
  if (launch) {
    launching = Date.now();
    wantLaunch = false;
  }
  port = chrome.runtime.connectNative('com.agentbrowser.host');
  port.onMessage.addListener((m) => {
    if (m.event === 'ready') {
      retry = 1000;
      launching = 0;
      wantLaunch = false;
      setConnected(true);
    } else if (m.event) {
      if (m.event === 'reply') inFlight.delete(m.id);
      // Shows on the toolbar icon even while the panel is closed.
      if (m.event === 'panel' && m.name === 'approval') chrome.action?.setBadgeText({ text: m.payload ? '!' : '' }).catch(() => {});
      toPanels(m);
    }
    else handle(m).then((result) => post({ id: m.id, result: result ?? null }), (e) => post({ id: m.id, error: e.message }));
  });
  const me = port;
  port.onDisconnect.addListener(() => {
    void chrome.runtime.lastError;
    if (port !== me) return;
    port = null;
    setConnected(false);
    failInFlight();
    for (const t of attached) chrome.debugger.detach({ tabId: t }).catch(() => {});
    attached.clear();
    // A quiet connection that ended while someone was waiting: start the service now instead of backing off.
    if (wantLaunch && Date.now() - launching > 60_000) return void setTimeout(() => connect(true), 0);
    setTimeout(connect, retry);
    retry = Math.min(retry * 2, 15000);
  });
  post({ event: 'hello', launch });
}

chrome.runtime.onConnect.addListener((p) => {
  if (p.name !== 'panel' || p.sender?.id !== chrome.runtime.id) return;
  panels.add(p);
  p.postMessage({ event: 'connection', connected });
  wake();
  p.onMessage.addListener((m) => {
    if (m.ping) return;
    if (port && connected) {
      inFlight.set(m.rpc, p);
      return post({ event: 'rpc', rpc: m.rpc, method: m.method, args: m.args });
    }
    const h = { m, p };
    held.push(h);
    wake();
    setTimeout(() => {
      if (!held.includes(h)) return;
      held = held.filter((x) => x !== h);
      p.postMessage({ event: 'reply', id: m.rpc, error: "Tabhaus's local service did not start. Open Tabhaus from your Applications folder or Start menu (or run npm start in your Tabhaus folder), then try again." });
    }, 60_000);
  });
  p.onDisconnect.addListener(() => panels.delete(p));
});

chrome.tabs.onUpdated.addListener((tabId, change, tab) => post({ event: 'tab', tabId, url: tab.url, title: tab.title, status: tab.status, loaded: change.status === 'complete' }));
chrome.tabs.onRemoved.addListener((tabId) => post({ event: 'removed', tabId }));
// A link that opens a new tab would leave the agent behind: keep its work in one tab.
let opened = null;
chrome.debugger.onEvent.addListener((src, name, params) => {
  if (name === 'Page.windowOpen') opened = { tabId: src.tabId, at: Date.now() };
  if (name === 'Page.javascriptDialogOpening' && attached.has(src.tabId)) {
    // An open dialog freezes the page. An alert only needs OK and leaving is what the agent asked for;
    // a confirm or prompt is a question for a person ("Submit now?"), so it is always cancelled, never accepted.
    const accept = params.type === 'alert' || params.type === 'beforeunload';
    chrome.debugger.sendCommand(src, 'Page.handleJavaScriptDialog', { accept }).catch(() => {});
    post({ event: 'dialog', tabId: src.tabId, kind: params.type, message: String(params.message || '').slice(0, 300), accepted: accept });
  }
});
const onScreen = new Map();
chrome.tabs.onActivated.addListener(({ tabId, windowId }) => onScreen.set(windowId, { now: tabId, before: onScreen.get(windowId)?.now }));
chrome.tabs.onCreated.addListener((t) => {
  // A pop-up from a background tab can name the tab in front as its opener, so the page's own event decides.
  const source = opened && Date.now() - opened.at < 2000 ? opened.tabId : t.openerTabId;
  opened = null;
  if (!source || !attached.has(source)) return;
  const seen = onScreen.get(t.windowId);
  const user = seen?.now === t.id ? seen.before : seen?.now;
  const follow = (url) => {
    if (!/^https?:/.test(url || '')) return false;
    chrome.tabs.update(source, { url });
    // The user's tab comes back first: closing a tab in front would show its opener.
    const back = user ? chrome.tabs.update(user, { active: true }).catch(() => {}) : Promise.resolve();
    // Again afterwards: the new tab may only come to the front after the first call.
    back.then(() => chrome.tabs.remove(t.id)).then(() => user && chrome.tabs.update(user, { active: true })).catch(() => {});
    return true;
  };
  if (follow(t.pendingUrl || t.url)) return;
  const onUpdate = (id, _c, tab) => {
    if (id === t.id && follow(tab.url)) chrome.tabs.onUpdated.removeListener(onUpdate);
  };
  chrome.tabs.onUpdated.addListener(onUpdate);
  setTimeout(() => chrome.tabs.onUpdated.removeListener(onUpdate), 5000);
});
chrome.debugger.onDetach.addListener(({ tabId }, reason) => {
  attached.delete(tabId);
  post({ event: 'detached', tabId, reason });
});
// Chrome puts an idle extension to sleep; this lets it reach the service again without the panel open.
chrome.alarms?.create('reconnect', { periodInMinutes: 1 });
chrome.alarms?.onAlarm.addListener(() => {
  if (!port) connect();
});
chrome.sidePanel?.setPanelBehavior({ openPanelOnActionClick: true }).catch(() => {});
connect();
// A scheduled task's notification: clicking it brings the browser forward, where the panel shows the result.
chrome.notifications?.onClicked.addListener(async (id) => {
  chrome.notifications.clear(id);
  const win = await chrome.windows.getLastFocused().catch(() => null);
  if (win) chrome.windows.update(win.id, { focused: true }).catch(() => {});
});
