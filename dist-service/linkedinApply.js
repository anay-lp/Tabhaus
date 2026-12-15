"use strict";
Object.defineProperty(exports, "__esModule", { value: true });
exports.runLinkedInApply = runLinkedInApply;
const agentVisuals_1 = require("./agentVisuals");
const cdp_1 = require("./cdp");
const agentContext_1 = require("./agentContext");
const profileManager_1 = require("./profileManager");
const memoryManager_1 = require("./memoryManager");
const agentEngine_1 = require("./agentEngine");
const ORIGIN = () => process.env.AGENT_BROWSER_LINKEDIN_URL || 'https://www.linkedin.com';
/**
 * LinkedIn ships several layouts at once and draws the application dialog inside a shadow root in some
 * of them, so every lookup searches open shadow roots and relies on visible wording, not class names.
 */
const DEEP = `
  const roots = (() => { const out = [document]; for (let i = 0; i < out.length; i++) for (const e of out[i].querySelectorAll('*')) if (e.shadowRoot && e.id !== 'agent-visuals-root') out.push(e.shadowRoot); return out; })();
  const all = (sel) => roots.flatMap((r) => Array.from(r.querySelectorAll(sel)));
  const vis = (e) => { const r = e.getBoundingClientRect(); const s = getComputedStyle(e); return r.width > 0 && r.height > 0 && s.visibility !== 'hidden' && s.display !== 'none'; };
  const words = (e) => ((e.innerText || '').trim() || e.getAttribute('aria-label') || e.value || '').replace(/\\s+/g, ' ').trim().toLowerCase();
  const off = (e) => e.disabled || e.getAttribute('aria-disabled') === 'true';
  const CLICKABLE = 'button, a, [role="button"], input[type="submit"]';
  const flow = () => {
    const dialogs = all('[role="dialog"], dialog[open], .artdeco-modal, .jobs-easy-apply-modal, [data-sdui-screen*="EasyApply" i]').filter((d) => vis(d) && !d.closest('#msg-overlay'));
    const isApply = (d) => /apply to|contact info|submit application|review your application|additional questions|work authorization|easy apply|resume|save this application|application (was )?sent/i.test(d.innerText || '');
    const found = dialogs.filter(isApply).pop();
    if (found) return found;
    return /\\/apply(\\/|\\?|$)/.test(location.pathname + location.search) ? (document.querySelector('main') || document.body) : null;
  };
  const btn = (scope, re) => scope ? Array.from(scope.querySelectorAll(CLICKABLE)).find((b) => vis(b) && !off(b) && re.test(words(b))) || null : null;
`;
const run = (body) => `(() => { ${DEEP} ${body} })()`;
const SUBMIT = '/^submit( application)?$/';
const NEXT = '/^(next|review|continue|continue to next step|review your application|review application)$/';
const EASY = run(`
  const inList = (b) => b.closest('nav, header, [role="toolbar"], [role="search"], [role="radiogroup"], ul, li') && !/\\/apply/.test(b.href || '');
  const c = all(CLICKABLE).filter((b) => vis(b) && !off(b) && /^(easy apply|continue applying|continue application)\\b/.test((b.innerText || '').replace(/\\s+/g, ' ').trim().toLowerCase() || words(b)) || (vis(b) && !off(b) && /^easy apply to /i.test(b.getAttribute('aria-label') || '')));
  return c.find((b) => !inList(b) && b.getAttribute('aria-pressed') === null) || null;`);
const EXTRACT = run(`
  const jobs = new Map();
  const add = (id, title, company) => {
    const t = (title || '').split('\\n').map((x) => x.trim()).filter((x) => x && !/^(dismiss|promoted|viewed|easy apply)/i.test(x))[0] || '';
    const old = jobs.get(id);
    if (!old || (!old.title && t)) jobs.set(id, { id, title: t.replace(/ with verification$/i, '').slice(0, 90), company: (company || '').split('\\n')[0].trim().slice(0, 60) });
  };
  for (const e of all('[data-job-id], [data-occludable-job-id], [componentkey*="job-card" i], a[href*="/jobs/view/"], a[href*="currentJobId="]')) {
    const raw = e.getAttribute('data-job-id') || e.getAttribute('data-occludable-job-id') || (e.getAttribute('componentkey') || '').match(/(\\d{6,})/)?.[1] || (e.href || '').match(/\\/jobs\\/view\\/(?:[^/?]*-)?(\\d{6,})/)?.[1] || (e.href || '').match(/currentJobId=(\\d{6,})/)?.[1] || '';
    const id = /^\\d{6,}$/.test(raw) ? raw : '';
    if (!id) continue;
    const card = e.closest('li, [data-job-id], [componentkey*="job-card" i]') || e;
    if (/(^|\\n)\\s*applied(\\s|$)/i.test(card.innerText || '')) continue;
    const t = card.querySelector('a[href*="/jobs/view/"], strong, .artdeco-entity-lockup__title') || e;
    const c = card.querySelector('.artdeco-entity-lockup__subtitle, .job-card-container__primary-description, .company');
    add(id, t.innerText || e.innerText, c ? c.innerText : '');
  }
  const cur = new URLSearchParams(location.search).get('currentJobId');
  if (cur && /^\\d{6,}$/.test(cur) && !jobs.has(cur)) add(cur, '', '');
  for (const s of all('.jobs-search-results-list, .scaffold-layout__list > div, [data-results-list-top-scroll-sentinel]')) s.scrollTop = s.scrollHeight;
  window.scrollTo(0, document.body.scrollHeight);
  return Array.from(jobs.values());`);
const DETAILS = run(`
  const h = all('h1').find(vis);
  const parts = document.title.replace(/^\\(\\d+\\)\\s*/, '').split('|').map((x) => x.trim());
  const body = document.body.innerText || '';
  return { title: (h && h.innerText.trim()) || parts[0] || '', company: parts[1] && parts[1] !== 'LinkedIn' ? parts[1] : '',
    applied: /\\bapplied \\d+ (second|minute|hour|day|week|month)s? ago|application (was )?(submitted|sent)/i.test(body),
    closed: /no longer accepting applications/i.test(body) };`);
const fillScript = (profile) => run(`
  const p = ${JSON.stringify(profile)};
  const m = flow();
  if (!m) return { open: false, submit: false, next: false, progress: '', unanswered: [], signature: '' };
  const set = (el, v) => {
    const proto = el instanceof HTMLTextAreaElement ? HTMLTextAreaElement.prototype : el instanceof HTMLSelectElement ? HTMLSelectElement.prototype : HTMLInputElement.prototype;
    Object.getOwnPropertyDescriptor(proto, 'value').set.call(el, v);
    el.dispatchEvent(new Event('input', { bubbles: true }));
    el.dispatchEvent(new Event('change', { bubbles: true }));
  };
  const label = (el) => ((el.labels && el.labels[0] && el.labels[0].innerText) || el.getAttribute('aria-label') || el.closest('.fb-dash-form-element, .jobs-easy-apply-form-element, fieldset, label')?.innerText || el.placeholder || el.name || '').replace(/\\s+/g, ' ').trim();
  const known = (q) => {
    const t = q.toLowerCase();
    if (/first name/.test(t)) return p.firstName;
    if (/last name|surname|family name/.test(t)) return p.lastName;
    if (/full name|^(your )?name\\b/.test(t)) return p.fullName;
    if (/e-?mail/.test(t)) return p.email;
    if (/country code/.test(t)) return p.phoneCountryCode;
    if (/phone|mobile/.test(t)) return p.phone;
    if (/\\bgpa\\b|grade point/.test(t)) return p.gpa;
    if (/linkedin/.test(t)) return p.linkedinUrl;
    if (/github/.test(t)) return p.githubUrl;
    if (/portfolio|personal website/.test(t)) return p.portfolioUrl;
    if (/postal|zip code/.test(t)) return p.postalCode;
    if (/street|address line/.test(t)) return p.address;
    if (/^(current )?(city|location)\\b|location \\(city\\)/.test(t)) return p.city;
    if (/^country\\b/.test(t)) return p.country;
    if (/school|university|college/.test(t) && !/\\?/.test(t)) return p.school;
    if (/graduation year/.test(t)) return p.graduationYear;
    return '';
  };
  // Legal answers come only from the saved profile. Nothing is guessed.
  const legal = (q) => {
    const t = q.toLowerCase();
    if (/sponsor|require (a )?visa/.test(t)) return p.requireSponsorship;
    if (/authori[sz]ed|legally|right to work|eligible to work/.test(t)) {
      if (/canad/.test(t)) return p.authorizedInCanada;
      if (/united states|\\bu\\.?s\\.?a?\\b/.test(t)) return p.authorizedInUS;
    }
    return null;
  };
  const yn = (want, text) => new RegExp(want ? '^yes\\\\b' : '^no\\\\b', 'i').test((text || '').trim());
  const missing = [];
  for (const el of m.querySelectorAll('input:not([type=hidden]):not([type=radio]):not([type=checkbox]):not([type=file]):not([type=submit]):not([type=button]):not([type=search]), textarea')) {
    if (!vis(el) || el.disabled || el.readOnly) continue;
    const q = label(el);
    if (!el.value.trim()) { const v = known(q); if (v) set(el, v); }
    if (!el.value.trim() && (el.required || el.getAttribute('aria-required') === 'true' || /\\*\\s*$|\\brequired\\b/i.test(q))) missing.push(q || 'A question');
  }
  const blank = (s) => !s.value || /^(select|choose|please)/i.test((s.selectedOptions[0] && s.selectedOptions[0].text || '').trim());
  for (const s of m.querySelectorAll('select')) {
    if (!vis(s) || s.disabled || !blank(s)) continue;
    const q = label(s), want = legal(q), k = known(q);
    const o = Array.from(s.options).find((x) => typeof want === 'boolean' ? yn(want, x.text) : k && x.text.trim().toLowerCase() === String(k).toLowerCase());
    if (o) set(s, o.value);
    if (blank(s) && (s.required || s.getAttribute('aria-required') === 'true' || !/optional/i.test(q))) missing.push(q || 'A choice');
  }
  for (const f of m.querySelectorAll('fieldset, [role="radiogroup"]')) {
    const rs = Array.from(f.querySelectorAll('input[type="radio"]'));
    if (!rs.length || rs.some((r) => r.checked)) continue;
    const q = (f.querySelector('legend')?.innerText || f.getAttribute('aria-label') || f.innerText || '').replace(/\\s+/g, ' ').trim();
    const want = legal(q);
    const text = (r) => (r.labels && r.labels[0] && r.labels[0].innerText) || r.value;
    const hit = typeof want === 'boolean' ? rs.find((r) => yn(want, text(r))) : null;
    if (hit) hit.click();
    if (!rs.some((r) => r.checked)) missing.push(q.slice(0, 140));
  }
  const file = Array.from(m.querySelectorAll('input[type="file"]')).find((f) => !f.files.length);
  const resumes = Array.from(m.querySelectorAll('input[type="radio"]')).filter((r) => /\\.(pdf|docx?)\\b/i.test((r.labels && r.labels[0] && r.labels[0].innerText) || r.getAttribute('aria-label') || ''));
  if (resumes.length && !resumes.some((r) => r.checked)) resumes[0].click();
  for (const c of m.querySelectorAll('input[type="checkbox"]')) {
    if ((c.required || c.getAttribute('aria-required') === 'true') && !c.checked) missing.push(label(c) || 'A checkbox');
    // Never follow a company on the user's behalf.
    if (c.checked && /^follow /i.test(label(c))) c.click();
  }
  const invalid = Array.from(m.querySelectorAll('[role="alert"], .artdeco-inline-feedback--error')).filter(vis).map((e) => e.innerText.trim()).filter(Boolean);
  const text = m.innerText || '';
  return { open: true, submit: Boolean(btn(m, ${SUBMIT})), next: Boolean(btn(m, ${NEXT})),
    progress: (text.match(/\\d+\\s*\\/\\s*\\d+\\s*pages?|\\b\\d{1,3}%/i) || [''])[0],
    unanswered: Array.from(new Set(missing.concat(invalid))).slice(0, 12),
    needsFile: Boolean(file) && !resumes.length && !/\.(pdf|docx?)\b/i.test(text),
    signature: text.replace(/\\s+/g, ' ').slice(0, 1500) };`);
const SENT = run(`return all('[role="dialog"], dialog, .artdeco-modal, main, body').some((d) => /application (was )?(sent|submitted)|your application was sent|applied \\d+ seconds? ago/i.test(d.innerText || ''));`);
const closeFlow = (ctx) => (0, agentVisuals_1.safeExecute)(ctx.wc, `(async () => { ${DEEP}
      const m = flow();
      const x = btn(m, /^(done|dismiss|close|not now)\\b/);
      if (x) x.click();
      await new Promise((r) => setTimeout(r, 500));
      const d = btn(flow(), /^(save|discard)$/);
      if (d) d.click();
    })()`, 3000);
async function chooseKeywords(params) {
    if (!/^(jobs?|internship)$/i.test(params.keywords))
        return params.keywords;
    const items = await memoryManager_1.memoryManager.getAll().catch(() => []);
    const pref = items.find((m) => /\b(job|career|role)\b/i.test(m.key))?.value;
    const field = pref || profileManager_1.profileManager.getProfile().major;
    return field ? `${field}${params.isInternship ? ' internship' : ''}` : null;
}
/** Walks one open application to the end. Returns null on success, otherwise why it stopped. */
async function completeApplication(ctx, job, n) {
    const { wc, signal } = ctx;
    let lastSignature = '';
    let stuck = 0;
    for (let step = 1; step <= 20; step++) {
        if (signal.aborted)
            return 'stopped';
        const st = await (0, agentVisuals_1.safeExecute)(wc, fillScript(profileManager_1.profileManager.getProfile()), 5000);
        if (!st?.open) {
            if (await (0, agentVisuals_1.safeExecute)(wc, SENT, 2000))
                return null;
            if (++stuck > 4)
                return 'the application window closed';
            await (0, agentContext_1.sleep)(700, signal);
            continue;
        }
        stuck = st.signature === lastSignature ? stuck + 1 : 0;
        lastSignature = st.signature;
        await (0, agentVisuals_1.updateAgentHUD)(wc, `Filling application ${st.progress}`, n);
        const resume = ctx.attachments[0] || profileManager_1.profileManager.getProfile().resumePath;
        // shortcut: uploads need a file input outside shadow roots, extend if LinkedIn moves it inside one
        if (st.needsFile && resume && stuck === 0 && (await (0, cdp_1.setFileInput)(wc, 'input[type="file"]', [resume])))
            await (0, agentContext_1.sleep)(1500, signal);
        if (st.unanswered.length || stuck >= 3) {
            const items = st.unanswered.length ? st.unanswered : ['LinkedIn is not letting this page continue.'];
            ctx.log('warn', `"${job.title}" needs you: ${items.join('; ').slice(0, 200)}`);
            const ok = await ctx.approve({
                type: 'generic',
                actionSummary: `"${job.title}" at ${job.company || 'this company'} asks something your profile does not answer. Fill it in on the page, then approve. Cancel to skip this job.`,
                elementLabel: items[0].slice(0, 120),
                previewText: items.join('\n'),
            }, { force: true });
            if (!ok)
                return 'skipped: it asked questions only you can answer';
            stuck = 0;
            lastSignature = '';
            continue;
        }
        if (st.submit) {
            ctx.log('warn', `Ready to submit "${job.title}".`);
            const ok = await ctx.approve({
                type: 'form_submit',
                actionSummary: `Submit your application for "${job.title}"${job.company ? ` at ${job.company}` : ''}?`,
                elementLabel: `Submit application: ${job.title}`,
                previewScreenshot: await (0, agentContext_1.previewImage)(wc),
            });
            if (signal.aborted)
                return 'stopped';
            if (!ok)
                return 'skipped: you declined it';
            if (!(await (0, agentVisuals_1.visualClickElement)(wc, run(`return btn(flow(), ${SUBMIT});`), 'Submit application')))
                return 'the Submit button could not be pressed';
            for (let i = 0; i < 16; i++) {
                await (0, agentContext_1.sleep)(500, signal);
                if (await (0, agentVisuals_1.safeExecute)(wc, SENT, 2000))
                    return null;
            }
            return 'LinkedIn never confirmed it was sent, so check it under My jobs';
        }
        if (!st.next) {
            if (++stuck > 4)
                return 'no Next or Submit button was found';
            await (0, agentContext_1.sleep)(800, signal);
            continue;
        }
        await (0, agentVisuals_1.visualClickElement)(wc, run(`return btn(flow(), ${NEXT});`), 'Next step');
        await (0, agentContext_1.sleep)(900, signal);
    }
    return 'the application had too many steps';
}
async function runLinkedInApply(ctx) {
    const { wc, signal } = ctx;
    const params = (0, agentEngine_1.parseJobWorkflowPrompt)(ctx.prompt);
    const keywords = await chooseKeywords(params);
    if (!keywords)
        return { status: 'failed', output: 'What kind of jobs should I apply to? For example "apply to 5 data analyst jobs in Toronto".' };
    const target = params.targetCount;
    ctx.log('info', `Looking for ${target} "${keywords}" jobs${params.location ? ` in ${params.location}` : ''}.`);
    const applied = [];
    const skipped = [];
    const seen = new Set();
    for (let page = 0; page < 4 && applied.length < target && !signal.aborted && !wc.isDestroyed(); page++) {
        const url = (0, agentEngine_1.buildLinkedInJobSearchUrl)({ ...params, keywords }, params.isRemote).replace('https://www.linkedin.com', ORIGIN());
        await (0, agentVisuals_1.updateAgentHUD)(wc, `Searching "${keywords}"`, 'Easy Apply');
        ctx.log('action', page ? `Opening results page ${page + 1}` : `Searching LinkedIn for "${keywords}"`);
        await ctx.navigate(page ? `${url}&start=${page * 25}` : url);
        if (!(await (0, agentContext_1.passBlockers)(ctx)))
            return { status: signal.aborted ? 'stopped' : 'cancelled', output: 'LinkedIn needs you to sign in first. Nothing was submitted.' };
        // Collect ids up front. Opening a job can replace the results list, so the list is never clicked.
        const jobs = new Map();
        let stable = 0;
        for (let i = 0; i < 14 && stable < 3 && !signal.aborted; i++) {
            await (0, agentContext_1.sleep)(700, signal);
            const before = jobs.size;
            for (const j of (await (0, agentVisuals_1.safeExecute)(wc, EXTRACT, 4000)) ?? [])
                if (!jobs.get(j.id)?.title)
                    jobs.set(j.id, j);
            stable = jobs.size > 0 && jobs.size === before ? stable + 1 : 0;
        }
        const fresh = [...jobs.values()].filter((j) => !seen.has(j.id));
        if (!fresh.length)
            break;
        ctx.log('info', `Found ${fresh.length} jobs.`);
        for (const job of fresh) {
            if (applied.length >= target || signal.aborted || wc.isDestroyed())
                break;
            seen.add(job.id);
            const n = `${applied.length + 1}/${target}`;
            await (0, agentVisuals_1.updateAgentHUD)(wc, `Opening ${job.title || 'job'}`, n);
            await ctx.navigate(`${ORIGIN()}/jobs/view/${job.id}/`);
            if (!(await (0, agentContext_1.passBlockers)(ctx)))
                break;
            if (!wc.getURL().includes(job.id)) {
                skipped.push(`${job.title || job.id}: the job page did not open`);
                continue;
            }
            let found = false;
            let d = null;
            for (let i = 0; i < 14 && !found && !signal.aborted; i++) {
                d = await (0, agentVisuals_1.safeExecute)(wc, DETAILS, 2000);
                if (d?.applied || d?.closed)
                    break;
                found = Boolean(await (0, agentVisuals_1.safeExecute)(wc, `Boolean(${EASY})`, 2000));
                if (!found)
                    await (0, agentContext_1.sleep)(500, signal);
            }
            job.title = d?.title || job.title || `Job ${job.id}`;
            job.company = d?.company || job.company;
            if (!found) {
                skipped.push(`${job.title}: ${d?.applied ? 'already applied' : d?.closed ? 'closed' : 'no Easy Apply button'}`);
                continue;
            }
            ctx.log('action', `Applying to "${job.title}"${job.company ? ` at ${job.company}` : ''} (${n})`);
            const opened = () => (0, agentVisuals_1.safeExecute)(wc, run('return Boolean(flow());'), 2000);
            await (0, agentVisuals_1.visualClickElement)(wc, EASY, 'Easy Apply');
            let open = false;
            for (let i = 0; i < 14 && !open && !signal.aborted; i++) {
                await (0, agentContext_1.sleep)(500, signal);
                open = Boolean(await opened());
                // One DOM-level retry if the first click landed before the page was ready.
                if (!open && i === 6)
                    await (0, agentVisuals_1.safeExecute)(wc, `(${EASY})?.click()`);
            }
            if (!open) {
                skipped.push(`${job.title}: the application did not open`);
                continue;
            }
            const problem = await completeApplication(ctx, job, n);
            if (problem === null) {
                applied.push(job);
                ctx.log('action', `Submitted "${job.title}" (${applied.length}/${target})`);
            }
            else if (problem !== 'stopped')
                skipped.push(`${job.title}: ${problem}`);
            if (!signal.aborted)
                await closeFlow(ctx);
            await (0, agentContext_1.sleep)(500, signal);
        }
    }
    const lines = applied.map((j, i) => `${i + 1}. **${j.title}**${j.company ? ` at ${j.company}` : ''}`).join('\n');
    const why = skipped.length ? `\n\n**Not submitted:**\n${skipped.slice(0, 12).map((s) => `- ${s}`).join('\n')}` : '';
    const none = !applied.length && !skipped.length ? '\n\nNo job listings could be read from the results page.' : '';
    return {
        status: signal.aborted ? 'stopped' : applied.length ? 'completed' : 'failed',
        output: `Submitted **${applied.length} of ${target}** applications for **${keywords}**${params.location ? ` in ${params.location}` : ''}.${lines ? `\n\n${lines}` : ''}${why}${none}`,
    };
}
