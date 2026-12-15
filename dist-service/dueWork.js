"use strict";
Object.defineProperty(exports, "__esModule", { value: true });
exports.namedServices = void 0;
exports.findWebAssign = findWebAssign;
exports.runDueWork = runDueWork;
const dueDates_1 = require("./dueDates");
const modelRouter_1 = require("./modelRouter");
const agentVisuals_1 = require("./agentVisuals");
const agentContext_1 = require("./agentContext");
const memoryManager_1 = require("./memoryManager");
const assignmentWorkflow_1 = require("./assignmentWorkflow");
const browserLoop_1 = require("./browserLoop");
const toolSandbox_1 = require("./toolSandbox");
/** Canvas exposes the signed-in student's planner to its own pages. */
const CANVAS = (from, to) => `(async () => {
  try {
    const r = await fetch('/api/v1/planner/items?per_page=100&start_date=${from}&end_date=${to}', { headers: { Accept: 'application/json' }, credentials: 'same-origin' });
    if (!r.ok) return null;
    const j = await r.json();
    if (!Array.isArray(j)) return null;
    return j.filter((x) => /assignment|quiz|discussion/i.test(x.plannable_type || '')).map((x) => ({
      title: (x.plannable && x.plannable.title) || 'Untitled', course: x.context_name || '', due: x.plannable && (x.plannable.due_at || x.plannable.todo_date) || x.plannable_date,
      url: new URL(x.html_url || '/', location.href).href, done: Boolean(x.submissions && x.submissions.submitted), points: x.plannable && x.plannable.points_possible }));
  } catch { return null; }
})()`;
/** Any page: links whose own row or card mentions a date. */
const SCAN = `(() => {
  const clean = (t) => (t || '').replace(/\\s+/g, ' ').trim();
  const out = [];
  for (const a of document.querySelectorAll('a[href]')) {
    const title = clean(a.innerText || a.getAttribute('aria-label'));
    if (title.length < 3 || title.length > 160 || !/^https?:/.test(a.href)) continue;
    let n = a, text = title;
    for (let i = 0; i < 5 && n.parentElement; i++) {
      n = n.parentElement;
      const t = clean(n.innerText);
      if (t.length > 420) break;
      text = t;
      if (/\\b(due|closes|deadline|submit|until)\\b/i.test(t) && /\\d/.test(t)) break;
    }
    out.push({ title, url: a.href.split('#')[0], text });
  }
  return out.slice(0, 600);
})()`;
/** Courses listed on a directory page: real course addresses only, never menus, help or resource links. */
const DOORS = `(() => {
  const out = new Map();
  const label = (e) => [e.innerText, e.title, e.getAttribute('aria-label'), ...Array.from(e.querySelectorAll('img, svg, i, span')).flatMap((x) => [x.alt, x.title, x.getAttribute('aria-label')])].filter((x) => typeof x === 'string' && x.trim()).join(' ').replace(/\\s+/g, ' ').trim().slice(0, 120);
  const row = (e) => { let n = e; for (let i = 0; i < 7 && n.parentElement; i++) { n = n.parentElement; const h = n.querySelector('h1,h2,h3,h4,h5,strong,.card-title'); if (h && h.innerText.trim()) return h.innerText.trim().slice(0, 80); if (n.tagName === 'TR' || n.tagName === 'LI') break; } return ''; };
  Array.from(document.querySelectorAll('a[href], button, [role="button"], [onclick]')).forEach((e, index) => {
    if (e.closest('nav, header, footer, .dropdown-menu, .breadcrumb')) return;
    const r = e.getBoundingClientRect();
    if (r.width === 0) return;
    const text = label(e);
    if (e.href && /^https?:/.test(e.href)) {
      const u = new URL(e.href);
      const moodle = /\\/course\\/view\\.php$/.test(u.pathname) && u.searchParams.get('id');
      const numbered = /(instructure\\.com|canvas|gradescope)/i.test(u.hostname) && (u.pathname.match(/^\\/courses\\/(\\d+)\\/?$/) || [])[1];
      const id = moodle || numbered;
      if (!id || u.href.split('#')[0] === location.href.split('#')[0]) return;
      const key = u.host + '#' + id;
      const old = out.get(key);
      if (!old) out.set(key, { href: moodle ? u.origin + u.pathname + '?id=' + id : u.origin + u.pathname, label: text, course: text || row(e), index });
      else if (!old.course && text) old.course = text;
    } else if (!e.href && text.length < 40 && /\\b(moodle|canvas|gradescope|webassign)\\b/i.test(text) && e.closest('tr, li, .card, article')) out.set('b' + index, { href: '', label: text, course: row(e), index });
  });
  return Array.from(out.values());
})()`;
/** A sign-in page that only offers buttons. */
const CHOOSER = `/\\/login\\/?$/i.test(location.pathname) && /\\b(log|sign) ?in\\b/i.test(document.title) && !document.querySelector('input[type=password]')`;
/** The student's own school sign-in, if the page makes it clear which one that is. */
const STUDENT_SSO = `(() => {
  const all = Array.from(document.querySelectorAll('a[href]')).filter((a) => /shibboleth|saml|\\/sso\\b/i.test(a.href) && a.getBoundingClientRect().width > 0 && new URL(a.href).hostname === location.hostname);
  const students = all.filter((a) => /student/i.test(a.innerText));
  return (students.length === 1 ? students[0] : all.length === 1 ? all[0] : null)?.href ?? null;
})()`;
/** Sites with assignments of their own, by the name people use. */
const SERVICES = [
    [/\bweb ?assign\b/i, { name: 'WebAssign', url: process.env.AGENT_BROWSER_WEBASSIGN_URL || 'https://www.webassign.net/login.html' }],
    [/\bgradescope\b/i, { name: 'Gradescope', url: 'https://www.gradescope.com/account' }],
];
const namedServices = (text) => SERVICES.filter(([re]) => re.test(text)).map(([, s]) => s);
exports.namedServices = namedServices;
/** Moodle's own data for the signed-in student: their courses, and each course's assignment and quiz tables. */
const MOODLE_COURSES = `(async () => {
  try {
    const r = await fetch(M.cfg.wwwroot + '/lib/ajax/service.php?sesskey=' + M.cfg.sesskey, { method: 'POST', headers: { 'content-type': 'application/json' }, credentials: 'same-origin', body: JSON.stringify([{ index: 0, methodname: 'core_course_get_enrolled_courses_by_timeline_classification', args: { classification: 'inprogress', limit: 0, offset: 0, sort: 'fullname' } }]) });
    const j = await r.json();
    return (j[0] && !j[0].error && j[0].data.courses || []).map((c) => ({ id: String(c.id), name: c.fullname }));
  } catch { return []; }
})()`;
const MOODLE_TABLES = (id) => `(async () => {
  const out = [];
  for (const kind of ['assign', 'quiz', 'workshop', 'lti']) {
    try {
      const r = await fetch(M.cfg.wwwroot + '/mod/' + kind + '/index.php?id=${id}', { credentials: 'same-origin' });
      if (!r.ok) continue;
      const doc = new DOMParser().parseFromString(await r.text(), 'text/html');
      for (const a of doc.querySelectorAll('table a[href*="view.php?id="]')) {
        const row = a.closest('tr');
        out.push({ kind, title: (a.textContent || '').replace(/\\s+/g, ' ').trim(), url: new URL(a.getAttribute('href'), M.cfg.wwwroot + '/mod/' + kind + '/').href, text: Array.from(row ? row.querySelectorAll('td, th') : []).map((c) => c.textContent.replace(/\\s+/g, ' ').trim()).join(' | ') });
      }
    } catch {}
  }
  return out;
})()`;
const GRADESCOPE_COURSES = `Array.from(document.querySelectorAll('a.courseBox, a[href*="/courses/"]')).filter((a) => /\\/courses\\/\\d+$/.test(a.pathname)).map((a) => ({ href: a.href, name: (a.querySelector('.courseBox--shortname, h3')?.innerText || a.innerText).trim().split('\\n')[0].slice(0, 80) }))`;
const GRADESCOPE_ROWS = `Array.from(document.querySelectorAll('#assignments-student-table tbody tr, table tbody tr')).map((tr) => ({ title: (tr.querySelector('th, .table--primaryLink, a, button')?.innerText || '').trim(), url: tr.querySelector('a[href]')?.href || location.href, due: Array.from(tr.querySelectorAll('time.submissionTimeChart--dueDate, time[datetime]')).map((t) => t.getAttribute('datetime')).pop() || '', text: tr.innerText }))`;
const WEBASSIGN = `({
  classes: Array.from(document.querySelectorAll('#courseSelect option')).map((o) => ({ value: o.value, name: o.textContent.trim() })),
  current: document.querySelector('#courseSelect')?.value || '',
  rows: Array.from(document.querySelectorAll('a[data-test="assignmentLink"]')).map((a) => ({ title: (a.querySelector('span')?.innerText || a.innerText.split('\\n')[0]).trim(), url: a.href, text: a.innerText.replace(/\\s+/g, ' ') })),
})`;
const START = `(() => Array.from(document.querySelectorAll('a, button, input[type="submit"]')).find((b) => /^(start assignment|new attempt|add submission|edit submission|attempt quiz( now)?|start quiz|begin|continue( your)? attempt)$/i.test((b.innerText || b.value || '').trim()) && b.getBoundingClientRect().width > 0) || null)()`;
class Collector {
    ctx;
    from;
    to;
    wanted;
    items = new Map();
    /** Everything still ahead, for when the asked-for days are empty. */
    later = new Map();
    checked = [];
    problems = [];
    queue = [];
    seen = new Set();
    moodleDone = new Set();
    /** A directory says which courses count; nothing else is opened. */
    listed = false;
    webassignRead = false;
    webassignDoor;
    constructor(ctx, from, to, wanted) {
        this.ctx = ctx;
        this.from = from;
        this.to = to;
        this.wanted = wanted;
    }
    add(s) {
        const key = s.url.split('#')[0].replace(/\/$/, '');
        if (!(0, browserLoop_1.safeHttpUrl)(key) || this.seen.has(key) || this.seen.size > 60)
            return;
        this.seen.add(key);
        this.queue.push(s);
    }
    put(i) {
        if (!(0, dueDates_1.answerless)(i.title))
            return false;
        const key = `${i.url}|${i.title}`;
        if (!(0, dueDates_1.inWindow)(i.due, this.from, this.to)) {
            if (i.due > this.to && !i.done)
                this.later.set(key, i);
            return false;
        }
        if (!this.items.has(key))
            this.items.set(key, i);
        return true;
    }
    js = (code, ms = 8000) => (0, agentVisuals_1.safeExecute)(this.ctx.wc, code, ms);
    async run() {
        for (;;) {
            for (const x of (0, exports.namedServices)(this.ctx.takeGuidance()))
                if (!this.wanted.some((w) => w.name === x.name))
                    this.wanted.push(x);
            // Homework sites come last, through a course's own link when it has one.
            if (!this.queue.length)
                for (const w of this.wanted)
                    if (w.name !== 'WebAssign' || !this.webassignRead)
                        this.add(w);
            const s = this.queue.shift();
            if (!s || this.ctx.signal.aborted || this.ctx.wc.isDestroyed())
                return;
            try {
                await this.visit(s);
            }
            catch (err) {
                if (this.ctx.signal.aborted)
                    return;
                this.problems.push(`${s.name}: ${err instanceof Error ? err.message.slice(0, 100) : err}`);
            }
        }
    }
    /** Opens a page and waits for single sign-on to bounce through. */
    async open(s) {
        const { ctx } = this;
        await (0, agentVisuals_1.updateAgentHUD)(ctx.wc, `Checking ${s.name}`, `${this.items.size} found`);
        ctx.log('action', `Opening ${s.name}`);
        await ctx.navigate(s.url);
        for (let i = 0; i < 12 && !ctx.signal.aborted; i++) {
            await (0, agentContext_1.sleep)(500, ctx.signal);
            await ctx.waitForLoad(6000);
            if (!/\/(saml|sso|idp|oidc|oauth2?|openid|shibboleth)/i.test(ctx.wc.getURL()))
                break;
        }
        // Portals often show a page of sign-in buttons first, with no password box on it.
        if (await this.js(CHOOSER)) {
            ctx.log('action', `${s.name} signed you out. Using your school sign-in`);
            const sso = await this.js(STUDENT_SSO);
            if (sso && (0, browserLoop_1.safeHttpUrl)(sso))
                await ctx.navigate(sso);
            for (let i = 0; i < 12 && !ctx.signal.aborted; i++) {
                await (0, agentContext_1.sleep)(700, ctx.signal);
                await ctx.waitForLoad(6000);
                if (!/\/(saml|sso|idp|shibboleth)/i.test(ctx.wc.getURL()) || (await (0, agentContext_1.detectBlocker)(ctx.wc)))
                    break;
            }
            const passed = await (0, agentContext_1.passBlockers)(ctx);
            if (passed && !(await this.js(CHOOSER))) {
                await ctx.navigate(s.url);
                await ctx.waitForLoad(8000);
            }
            else if (passed && (await ctx.approve({ type: 'generic', actionSummary: `Sign in to ${s.name} in the browser tab, then continue.`, elementLabel: 'Sign in, then approve' }, { force: true }))) {
                await ctx.navigate(s.url);
                await ctx.waitForLoad(8000);
            }
        }
        if ((await (0, agentContext_1.passBlockers)(ctx)) && !(await this.js(CHOOSER)))
            return true;
        if (!ctx.signal.aborted)
            this.problems.push(`${s.name}: needs you to sign in`);
        return false;
    }
    async visit(s) {
        if (!(await this.open(s)))
            return;
        const { ctx } = this;
        if (/^WebAssign\b/.test(s.name))
            return this.webassign(s);
        const before = this.items.size;
        if (await this.js('Boolean(window.M && window.M.cfg && window.M.cfg.sesskey)'))
            return this.moodle(s);
        const canvas = await this.js(CANVAS(this.from.toISOString(), this.to.toISOString()), 12_000);
        if (canvas) {
            for (const c of canvas)
                this.put({ ...c, due: new Date(c.due) });
            this.checked.push(`${s.name} (Canvas): ${this.items.size - before} due`);
            return;
        }
        if (/gradescope/i.test(`${ctx.wc.getURL()} ${s.name}`) || (await this.js(`Boolean(document.querySelector('.courseBox, #assignments-student-table'))`)))
            return this.gradescope(s);
        return this.other(s);
    }
    async moodle(s) {
        const { ctx } = this;
        const root = (await this.js('M.cfg.wwwroot')) ?? new URL(ctx.wc.getURL()).origin;
        const here = new URL(ctx.wc.getURL()).searchParams.get('id');
        const courses = new Map();
        if (/\/course\/view\.php/.test(ctx.wc.getURL()) && here)
            courses.set(here, s.name);
        if (!this.listed && !this.moodleDone.has(root))
            for (const c of (await this.js(MOODLE_COURSES, 10_000)) ?? [])
                courses.set(c.id, c.name);
        this.moodleDone.add(root);
        for (const [id, name] of [...courses].slice(0, 15)) {
            if (ctx.signal.aborted)
                return;
            const key = `${root}#${id}`;
            if (this.moodleDone.has(key))
                continue;
            this.moodleDone.add(key);
            const url = `${root}/course/view.php?id=${id}`;
            if (!ctx.wc.getURL().startsWith(url)) {
                await (0, agentVisuals_1.updateAgentHUD)(ctx.wc, `Checking ${name}`, `${this.items.size} found`);
                ctx.log('action', `Opening ${name}`);
                await ctx.navigate(url);
                if (!(await (0, agentContext_1.passBlockers)(ctx)))
                    continue;
            }
            if (await this.js(`/\\/enrol\\//.test(location.pathname) || /currently unavailable to students|cannot enrol/i.test((document.querySelector('[role="main"]') || document.body).innerText.slice(0, 600))`)) {
                this.problems.push(`${name}: this course is closed to students right now`);
                continue;
            }
            const title = ((await this.js(`(document.querySelector('h1')?.innerText || '').trim()`)) || name).slice(0, 80);
            const rows = (await this.js(MOODLE_TABLES(id), 25_000)) ?? [];
            let due = 0;
            for (const r of rows) {
                if (r.kind === 'lti')
                    continue;
                const when = (0, dueDates_1.findDate)(r.text.replace(r.title, 'due'));
                if (when && this.put({ title: r.title, course: title, due: when, url: r.url, done: /\bsubmitted\b/i.test(r.text) && !/no submission|not submitted/i.test(r.text) }))
                    due++;
            }
            this.checked.push(`${title}: ${rows.filter((r) => r.kind !== 'lti').length} on Moodle, ${due} due`);
            // A wanted homework site, such as WebAssign, opened through the course so it signs itself in.
            for (const r of rows.filter((x) => x.kind === 'lti')) {
                // Only the plain home link: "enrollment" links and single homeworks change things when opened.
                if (!/^(cengage )?webassign$/i.test(r.title))
                    continue;
                const door = r.url.replace('/mod/lti/view.php', '/mod/lti/launch.php');
                this.webassignDoor ??= door;
                this.add({ name: `WebAssign (${title})`, url: door });
            }
        }
        if (!courses.size)
            this.checked.push(`${s.name}: no current courses on this Moodle`);
    }
    /** Reads each class's own list. Never opens an assignment, which could start a timed attempt. */
    async webassign(s) {
        const { ctx } = this;
        if (this.webassignRead)
            return;
        const read = () => this.js(WEBASSIGN);
        const settle = async (want) => {
            for (let i = 0; i < 20 && !ctx.signal.aborted; i++) {
                const p = await read();
                // The list is drawn after the picker, so an empty one gets a moment longer.
                if (p?.classes.length && (!want || p.current === want) && (p.rows.length || i > 7))
                    return p;
                await (0, agentContext_1.sleep)(600, ctx.signal);
            }
            return null;
        };
        const first = await settle('');
        if (!first) {
            this.problems.push(`${s.name}: opened, but no class list appeared. You may need to sign in or enroll there yourself`);
            return;
        }
        this.webassignRead = true;
        for (const c of first.classes.slice(0, 12)) {
            if (ctx.signal.aborted)
                return;
            let p = first;
            if (c.value !== first.current || first.classes.length > 1) {
                await (0, agentVisuals_1.updateAgentHUD)(ctx.wc, `Checking ${c.name}`, `${this.items.size} found`);
                ctx.log('action', `Opening ${c.name} on WebAssign`);
                // The address carries a session key, so the page moves itself and nothing is logged.
                await this.js(`(() => { const u = new URL(location.href); u.searchParams.set('course', ${JSON.stringify(c.value)}); location.assign(u.href); })()`);
                await (0, agentContext_1.sleep)(1200, ctx.signal);
                await ctx.waitForLoad(8000);
                p = await settle(c.value);
            }
            if (!p) {
                this.problems.push(`${c.name} on WebAssign: did not open`);
                continue;
            }
            let due = 0;
            for (const r of p.rows) {
                const when = (0, dueDates_1.findDate)(`due ${r.text.replace(r.title, '')}`);
                if (when && this.put({ title: r.title, course: `${c.name} (WebAssign)`, due: when, url: r.url, done: /\b(submitted|completed)\b/i.test(r.text) && !/not submitted/i.test(r.text) }))
                    due++;
            }
            this.checked.push(`${c.name}: ${p.rows.length} open on WebAssign, ${due} due`);
        }
    }
    async gradescope(s) {
        const read = async (course) => {
            let due = 0;
            const rows = (await this.js(GRADESCOPE_ROWS)) ?? [];
            for (const r of rows) {
                const when = r.due ? new Date(r.due) : (0, dueDates_1.findDate)(r.text);
                if (r.title && when && !Number.isNaN(when.getTime()) && this.put({ title: r.title, course, due: when, url: r.url, done: /\bsubmitted\b|\d+(\.\d+)?\s*\/\s*\d+/i.test(r.text) && !/no submission/i.test(r.text) }))
                    due++;
            }
            this.checked.push(`${course}: ${rows.length} on Gradescope, ${due} due`);
        };
        const list = (await this.js(GRADESCOPE_COURSES)) ?? [];
        if (!list.length)
            return read(s.name);
        for (const c of list.slice(0, 12))
            if (await this.open({ name: c.name, url: c.href }))
                await read(c.name);
    }
    /** A directory of courses, or a site without a known layout. */
    async other(s) {
        const { ctx } = this;
        const origin = new URL(ctx.wc.getURL()).origin;
        const home = ctx.wc.getURL();
        let doors = [];
        for (let i = 0; i < 12 && !doors.length && !ctx.signal.aborted; i++) {
            doors = ((await this.js(DOORS)) ?? []);
            if (!doors.length)
                await (0, agentContext_1.sleep)(600, ctx.signal);
        }
        if (doors.length && !this.listed) {
            this.listed = true;
            ctx.log('info', `${s.name} lists ${doors.length} course(s). Opening each one, then I stop.`);
            const name = (d) => `${d.course || d.label || 'Course'}${/gradescope/i.test(d.label + d.href) ? ' (Gradescope)' : /canvas|instructure/i.test(d.label + d.href) ? ' (Canvas)' : ''}`;
            for (const d of doors)
                if (d.href)
                    this.add({ name: name(d), url: d.href });
            // Icons that only react to a click: press each and note where it leads.
            for (const d of doors.filter((x) => !x.href).slice(0, 12)) {
                if (ctx.signal.aborted)
                    return;
                if (ctx.wc.getURL() !== home) {
                    await ctx.navigate(home);
                    await (0, agentContext_1.sleep)(1500, ctx.signal);
                }
                const find = `Array.from(document.querySelectorAll('a[href], button, [role="button"], [onclick]'))[${d.index}] || null`;
                if (!(await (0, agentVisuals_1.visualClickElement)(ctx.wc, find, d.label.slice(0, 24))))
                    continue;
                await (0, agentContext_1.sleep)(1500, ctx.signal);
                await ctx.waitForLoad(8000);
                if (ctx.wc.getURL() !== home)
                    this.add({ name: name(d), url: ctx.wc.getURL() });
            }
            this.checked.push(`${s.name}: course list only`);
            return;
        }
        // Reached from a course list but not a kind of page we can read: report it, do not roam.
        if (this.listed) {
            this.problems.push(`${s.name}: opened, but its assignments are in a layout I cannot read yet`);
            return;
        }
        const before = this.items.size;
        const queue = [ctx.wc.getURL()];
        const visited = new Set();
        while (queue.length && visited.size < 14 && !ctx.signal.aborted) {
            const url = queue.shift();
            if (visited.has(url))
                continue;
            visited.add(url);
            if (ctx.wc.getURL().split('#')[0] !== url.split('#')[0])
                await ctx.navigate(url);
            await (0, agentContext_1.sleep)(700, ctx.signal);
            const course = (await this.js(`(document.querySelector('h1')?.innerText || document.title || '').trim().slice(0, 80)`)) ?? '';
            // The course directory may be one click in from the address we were given.
            let doorsHere = visited.size > 1 && ((await this.js(DOORS)) ?? []).length > 0;
            for (let i = 0; i < 5 && !doorsHere && visited.size > 1 && /course|class/i.test(course + url); i++) {
                await (0, agentContext_1.sleep)(600, ctx.signal); // course lists are often drawn after the page loads
                doorsHere = ((await this.js(DOORS)) ?? []).length > 0;
            }
            if (doorsHere) {
                this.add({ name: course || s.name, url });
                continue;
            }
            for (const c of (await this.js(SCAN)) ?? []) {
                const sameSite = c.url.startsWith(origin);
                const when = /\b(due|deadline|closes|until|submit)\b/i.test(c.text) || /\/(assign|quiz|assignment)/i.test(c.url) ? (0, dueDates_1.findDate)(c.text) : null;
                if (!sameSite)
                    continue;
                if (when && (0, dueDates_1.inWindow)(when, this.from, this.to)) {
                    this.put({ title: c.title, course, due: when, url: c.url, done: /\b(submitted|completed|turned in|graded)\b/i.test(c.text) && !/not submitted|no submission/i.test(c.text) });
                }
                else if (visited.size + queue.length < 20 && /\b(courses?|class(es)?|assignments?|calendar|to-?do|due|upcoming|dashboard|week \d|modules?|student)\b/i.test(`${c.title} ${c.url.replace(/[/_.-]/g, ' ')}`) && !/search|catalog|browse|results|log ?out|sign ?out|delete|drop|purchase|access code|profile|settings|help/i.test(`${c.title} ${c.url}`))
                    queue.push(c.url);
            }
        }
        this.checked.push(`${s.name}: ${visited.size} page(s) read, ${this.items.size - before} due`);
    }
}
const DOOR = 'webassign link';
/** Opens WebAssign by its remembered course link, or through the course list, and lists every open homework. */
async function findWebAssign(ctx) {
    const saved = await memoryManager_1.memoryManager.getAll();
    const value = (k) => (0, browserLoop_1.safeHttpUrl)(saved.find((m) => m.key.toLowerCase() === k)?.value ?? '');
    const visit = async (s) => {
        const c = new Collector(ctx, new Date(0), new Date(Date.now() + 200 * 86_400_000), []);
        c.add(s);
        await c.run();
        return c;
    };
    const door = value(DOOR);
    let c = door ? await visit({ name: 'WebAssign', url: door }) : null;
    const portal = value('school portal');
    if (!c?.webassignRead && portal && !ctx.signal.aborted) {
        c = await visit({ name: new URL(portal).hostname, url: portal });
        if (c.webassignDoor)
            await memoryManager_1.memoryManager.save({ category: 'preference', key: DOOR, value: c.webassignDoor }).catch(() => { });
    }
    const signIn = c?.problems.filter((x) => /needs you to sign in/.test(x)) ?? [];
    if (signIn.length)
        return { items: [], problems: signIn };
    if (!c?.webassignRead && !ctx.signal.aborted)
        c = await visit(SERVICES[0][1]);
    return { items: [...(c?.items.values() ?? [])].filter((i) => i.course.endsWith('(WebAssign)') && i.due > new Date()), problems: c?.problems ?? [] };
}
async function runDueWork(ctx) {
    const { wc, signal } = ctx;
    const { from, to, label } = (0, dueDates_1.parseWindow)(ctx.prompt);
    const direct = ctx.prompt.match(/https?:\/\/[^\s"'<>,;]+/)?.[0];
    const saved = (await memoryManager_1.memoryManager.getAll()).find((m) => m.key.toLowerCase() === 'school portal')?.value;
    const portal = (0, browserLoop_1.safeHttpUrl)(direct || saved || '');
    const here = wc.getURL();
    const named = (0, exports.namedServices)(`${ctx.prompt} ${(await memoryManager_1.memoryManager.getAll()).find((m) => m.key.toLowerCase() === 'homework sites')?.value ?? ''}`);
    // Mentioning a homework site once is enough to include it from then on.
    if (named.length)
        await memoryManager_1.memoryManager.save({ category: 'preference', key: 'homework sites', value: named.map((n) => n.name).join(', ') }).catch(() => { });
    const onlyNamed = (0, exports.namedServices)(ctx.prompt).length > 0 && /\b(only|just)\b/i.test(ctx.prompt);
    const c = new Collector(ctx, from, to, named);
    if (!onlyNamed) {
        const start = portal ?? (!ctx.fresh && /^https?:/.test(here) ? here : null);
        if (!start && !named.length)
            return { status: 'failed', output: 'Where are your assignments? Tell me the address of your school portal.' };
        if (start)
            c.add({ name: new URL(start).hostname, url: start });
    }
    await c.run();
    if (c.webassignDoor && c.webassignRead)
        await memoryManager_1.memoryManager.save({ category: 'preference', key: DOOR, value: c.webassignDoor }).catch(() => { });
    const items = [...c.items.values()].sort((x, y) => x.due.getTime() - y.due.getTime());
    if (signal.aborted)
        return { status: 'stopped', output: 'Stopped.' };
    const where = `\n\n**Checked:**\n${c.checked.map((x) => `- ${x}`).join('\n') || '- nothing could be opened'}${c.problems.length ? `\n\n**Could not check:**\n${c.problems.map((x) => `- ${x}`).join('\n')}` : ''}`;
    const next = [...c.later.values()].sort((x, y) => x.due.getTime() - y.due.getTime()).slice(0, 6);
    const row = (i) => `| ${i.title.replace(/\|/g, '/')} | ${i.course.replace(/\|/g, '/')} | ${i.due.toLocaleString([], { weekday: 'short', month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit' })} | ${i.done ? 'Submitted' : 'To do'} |`;
    const list = (xs) => `| Assignment | Course | Due | Status |\n|---|---|---|---|\n${xs.map(row).join('\n')}`;
    const upNext = next.length ? `\n\n**Coming up after that:**\n\n${list(next)}` : '';
    if (!items.length)
        return { status: c.checked.length ? 'completed' : 'failed', output: `Nothing due ${label} was found.${upNext}${where}` };
    const todo = items.filter((i) => !i.done);
    const heading = `## Due ${label}\n\n${list(items)}${upNext}${where}`;
    ctx.log('action', `Found ${items.length} item(s) due ${label}, ${todo.length} still to do.`);
    const wantsHelp = /\b(help|complete|do them|finish|start|work on|helping hand|draft)\b/i.test(ctx.prompt);
    if (!wantsHelp || !todo.length)
        return { status: 'completed', output: heading + (todo.length ? '\n\nSay “help me complete them” and I will read each one and draft it with you.' : '') };
    const chosen = await ctx.ask({
        actionSummary: `${todo.length} assignment(s) to do ${label}. Which should I help with? I read each one, write a plan and a draft, and never submit without asking.`,
        elementLabel: 'Choose assignments',
        fields: [{ key: 'pick', label: 'Assignments', type: 'checklist', options: todo.map((t) => t.title), hint: '', optional: false }],
    });
    if (signal.aborted)
        return { status: 'stopped', output: heading };
    if (!(0, agentContext_1.isApproved)(chosen))
        return { status: 'completed', output: heading };
    const picked = new Set(chosen.values?.pick ?? todo.map((t) => t.title));
    const done = [];
    for (const item of todo.filter((t) => picked.has(t.title)).slice(0, 8)) {
        if (signal.aborted)
            break;
        if (item.course.endsWith('(WebAssign)')) {
            done.push(`- **${item.title}**: graded on WebAssign, so I explain it there instead of filling it in. Say “help with my hw ${item.title.match(/\d+\.\d+/)?.[0] ?? item.title}”.`);
            continue;
        }
        await (0, agentVisuals_1.updateAgentHUD)(wc, `Reading ${item.title}`, 'Assignment');
        ctx.log('action', `Working on "${item.title}"`);
        await ctx.navigate(item.url);
        if (!(await (0, agentContext_1.passBlockers)(ctx)))
            break;
        const page = (await (0, agentVisuals_1.safeExecute)(wc, `(document.querySelector('main, article, [role="main"], #content') || document.body).innerText.slice(0, 7000)`, 4000)) ?? '';
        if (page.length < 40) {
            done.push(`- **${item.title}**: the page had no readable instructions.`);
            continue;
        }
        try {
            const md = await (0, modelRouter_1.askRole)('planner', ctx.settings, [
                { role: 'system', content: `You help a student with an assignment. Write markdown with these sections: "## What it asks", "## Checklist" (every requirement on the page), "## Plan", "## Draft" (a real first draft or worked answer they can edit), "## Check before you submit". Use only requirements that are on the page; mark anything unclear. ${agentContext_1.UNTRUSTED_NOTE}` },
                { role: 'user', content: `ASSIGNMENT: ${item.title} (${item.course}), due ${item.due.toLocaleString()}\n${ctx.memory ? `ABOUT THE STUDENT:\n${ctx.memory}\n` : ''}\nPAGE (untrusted):\n${page}` },
            ], { signal, maxTokens: 1800, temperature: 0.3, timeoutMs: 240_000 });
            const doc = await toolSandbox_1.toolSandbox.writeDocument(await toolSandbox_1.toolSandbox.uniqueName(`${item.title.slice(0, 60)}.md`), item.title, `# ${item.title}\n\n${md.trim()}\n\n[Open the assignment](${item.url})`);
            ctx.onDeliverable(doc);
            let note = `draft saved as **${doc.name}**`;
            if (await (0, agentVisuals_1.visualClickElement)(wc, START, 'Open the submission form'))
                await ctx.waitForLoad(6000);
            const fillable = await (0, agentVisuals_1.safeExecute)(wc, `Array.from(document.querySelectorAll('main textarea, main input[type=radio], main input[type=file], form textarea, form input[type=radio], form input[type=file], [contenteditable="true"]')).some((e) => e.type === 'file' || e.getBoundingClientRect().width > 0)`);
            if (fillable) {
                const go = await ctx.approve({ type: 'generic', actionSummary: `"${item.title}" can be filled in online. Fill it in now? I stop before submitting so you can review it.`, elementLabel: item.title }, { force: true });
                if (go && !signal.aborted) {
                    const r = await (0, assignmentWorkflow_1.runAssignmentWorkflow)({ ...ctx, approve: (req) => ctx.approve(req, { force: true }), prompt: `Complete the assignment "${item.title}"`, notes: md });
                    note += `; ${r.output.split('\n')[0]}`;
                }
            }
            done.push(`- **${item.title}**: ${note}`);
        }
        catch (err) {
            if (signal.aborted)
                break;
            done.push(`- **${item.title}**: could not draft it (${err instanceof Error ? err.message.slice(0, 100) : err})`);
        }
    }
    return { status: signal.aborted ? 'stopped' : 'completed', output: `${heading}\n\n## Help\n\n${done.join('\n') || 'Nothing was selected.'}` };
}
