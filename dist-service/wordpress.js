"use strict";
Object.defineProperty(exports, "__esModule", { value: true });
exports.sitesInPrompt = sitesInPrompt;
exports.conditionsInPrompt = conditionsInPrompt;
exports.runWordPressUpdates = runWordPressUpdates;
const agentVisuals_1 = require("./agentVisuals");
const agentContext_1 = require("./agentContext");
const siteStore_1 = require("./siteStore");
const READ = `(() => {
  const body = document.body?.innerText || '';
  const btn = Array.from(document.querySelectorAll('form[action*="do-core-upgrade"] input[type="submit"]')).find((b) => /^update to (latest )?/i.test(b.value) && !/nightly|beta|RC\\d|development/i.test(b.value));
  const form = btn && btn.closest('form');
  const version = (btn && (btn.value.match(/(\\d+\\.\\d+(?:\\.\\d+)?)/) || [])[1]) || (form && form.querySelector('input[name="version"]') || {}).value || '';
  const current = (body.match(/current version:?\\s*(\\d+\\.\\d+(?:\\.\\d+)?)/i) || (document.querySelector('#footer-upgrade')?.innerText || '').match(/version\\s*(\\d+\\.\\d+(?:\\.\\d+)?)/i) || body.match(/you have version (\\d+\\.\\d+(?:\\.\\d+)?)/i) || [])[1] || '';
  return { isWp: Boolean(document.querySelector('#wpadminbar, body.wp-admin, form[action*="do-core-upgrade"]')), denied: /not allowed to (access|update)|insufficient permissions/i.test(body), current, available: version,
    plugins: document.querySelectorAll('form[name="upgrade-plugins"] tbody input[type="checkbox"]').length, themes: document.querySelectorAll('form[name="upgrade-themes"] tbody input[type="checkbox"]').length };
})()`;
const CORE = `Array.from(document.querySelectorAll('form[action*="do-core-upgrade"] input[type="submit"]')).find((b) => /^update to (latest )?/i.test(b.value) && !/nightly|beta|RC\\d|development/i.test(b.value)) || null`;
const LIST_BUTTON = (form) => `(() => { const f = document.querySelector('form[name="${form}"]'); if (!f) return null; f.querySelectorAll('tbody input[type="checkbox"]').forEach((c) => { c.checked = true; }); return f.querySelector('input[type="submit"], button[type="submit"]'); })()`;
/** Opens the update screen, signing in with a saved login for that exact site or handing over to the user. */
async function openUpdates(ctx, url) {
    await ctx.navigate(`${url}/wp-admin/update-core.php`);
    if ((await (0, agentContext_1.detectBlocker)(ctx.wc)) === 'login') {
        await ctx.signIn(url);
        await ctx.waitForLoad(8000);
    }
    if (!(await (0, agentContext_1.passBlockers)(ctx)))
        return 'not signed in';
    if (!ctx.wc.getURL().includes('update-core.php'))
        await ctx.navigate(`${url}/wp-admin/update-core.php`);
    const s = await (0, agentVisuals_1.safeExecute)(ctx.wc, READ, 4000);
    if (s?.denied)
        return 'this login is not allowed to update the site';
    return s?.isWp ? null : 'the WordPress update screen did not open';
}
async function check(ctx, url) {
    const base = { url, current: '', available: '', plugins: 0, themes: 0 };
    const problem = await openUpdates(ctx, url);
    if (problem)
        return { ...base, problem };
    const s = await (0, agentVisuals_1.safeExecute)(ctx.wc, READ, 4000);
    return s ? { ...base, current: s.current, available: s.available, plugins: s.plugins, themes: s.themes } : { ...base, problem: 'could not read the update screen' };
}
async function waitFor(ctx, js, ms) {
    const end = Date.now() + ms;
    while (Date.now() < end && !ctx.signal.aborted && !ctx.wc.isDestroyed()) {
        if (await (0, agentVisuals_1.safeExecute)(ctx.wc, js, 3000))
            return true;
        await (0, agentContext_1.sleep)(1000, ctx.signal);
    }
    return false;
}
/** The public page must load without WordPress's fatal-error or maintenance notices. */
async function healthy(url, signal) {
    for (let i = 0; i < 3; i++) {
        try {
            const r = await fetch(`${url}/?ab-check=${Date.now()}`, { signal: AbortSignal.any([signal, AbortSignal.timeout(20_000)]), redirect: 'follow' });
            const body = await r.text();
            if (r.status < 500 && !/there has been a critical error|briefly unavailable for scheduled maintenance|error establishing a database connection/i.test(body))
                return true;
        }
        catch {
            if (signal.aborted)
                return false;
        }
        await (0, agentContext_1.sleep)(2500, signal);
    }
    return false;
}
async function updateSite(ctx, site, scope) {
    const { wc } = ctx;
    const did = [];
    let problem = await openUpdates(ctx, site.url);
    if (problem)
        throw new Error(problem);
    if (site.available) {
        if (!(await (0, agentVisuals_1.visualClickElement)(wc, CORE, `Update to ${site.available}`)))
            throw new Error('the update button was not found');
        const ok = await waitFor(ctx, `/wordpress updated successfully|welcome to wordpress|database update required/i.test(document.body?.innerText || '') || /about\\.php\\?updated|upgrade\\.php/.test(location.href) || /update failed|could not|installation failed/i.test(document.querySelector('.wrap')?.innerText || '')`, 240_000);
        if (ctx.signal.aborted)
            throw new Error('stopped while WordPress was updating; check the site');
        if (!ok)
            throw new Error('WordPress did not report that the update finished');
        if (/upgrade\.php/.test(wc.getURL()) || (await (0, agentVisuals_1.safeExecute)(wc, `/database update required/i.test(document.body.innerText)`))) {
            await (0, agentVisuals_1.visualClickElement)(wc, `Array.from(document.querySelectorAll('a, button')).find((b) => /update wordpress database/i.test(b.innerText)) || null`, 'Update database');
            await waitFor(ctx, `/update complete|no update required/i.test(document.body?.innerText || '')`, 60_000);
        }
        problem = await openUpdates(ctx, site.url);
        const now = problem ? null : await (0, agentVisuals_1.safeExecute)(wc, READ, 4000);
        if (!now?.current || (now.current !== site.available && now.available))
            throw new Error(`the update did not take: the site reports ${now?.current || 'no version'}`);
        did.push(`WordPress ${site.current || '?'} → ${now.current}`);
    }
    for (const [on, form, name] of [[scope.plugins, 'upgrade-plugins', 'plugins'], [scope.themes, 'upgrade-themes', 'themes']]) {
        const count = name === 'plugins' ? site.plugins : site.themes;
        if (!on || !count)
            continue;
        if (!(await (0, agentVisuals_1.visualClickElement)(wc, LIST_BUTTON(form), `Update ${count} ${name}`)))
            throw new Error(`the ${name} update button was not found`);
        const done = await waitFor(ctx, `(() => { const docs = [document, ...Array.from(document.querySelectorAll('iframe')).map((f) => { try { return f.contentDocument; } catch { return null; } })].filter(Boolean); return docs.some((d) => /all updates have been completed/i.test(d.body?.innerText || '')); })()`, 240_000);
        if (!done)
            throw new Error(`the ${name} update was not confirmed`);
        did.push(`${count} ${name}`);
        await openUpdates(ctx, site.url);
    }
    if (!(await healthy(site.url, ctx.signal)))
        throw new Error('the public site is showing an error after the update');
    return did.join(', ');
}
const DOMAIN = /\b(?:https?:\/\/[^\s,"'<>]+|(?:[a-z0-9-]+\.)+(?:com|net|org|io|co|dev|app|biz|info|site|store|shop|blog|agency|studio|us|uk|ca|au|de|fr|in|nz|ie|edu|me)(?:\/[^\s,"'<>]*)?)/gi;
const NOT_A_CLIENT = /^https?:\/\/(?:www\.)?(?:wordpress\.(?:org|com)|wp\.com)$/i;
const EXCLUDE = /\b(?:except(?: for)?|excluding|but not|and not|or not|not (?:on|for)|skip(?:ping)?|leave out|leave alone|apart from|other than|without touching|don'?t (?:touch|update))\b/i;
/** Sites named in the request, split into the ones to work on and the ones the user said to leave alone. */
function sitesInPrompt(prompt) {
    const named = [];
    const excluded = [];
    for (const m of prompt.matchAll(DOMAIN)) {
        const url = (0, siteStore_1.normalizeSite)(m[0].replace(/[.)\]]+$/, ''));
        if (!url || NOT_A_CLIENT.test(url))
            continue;
        // An exclusion word earlier in the same clause applies to every site listed after it.
        const clause = prompt.slice(0, m.index).split(/[.;!?](?=\s|$)|\b(?:and then|then|but|also)\b(?![^,]*\b(?:not|skip)\b)/i).pop() ?? '';
        (EXCLUDE.test(clause) ? excluded : named).push(url);
    }
    return { named: [...new Set(named)].filter((u) => !excluded.includes(u)), excluded: [...new Set(excluded)] };
}
/** Conditions in the request that this workflow cannot check by itself, quoted back so the user can apply them. */
function conditionsInPrompt(prompt) {
    return [...prompt.matchAll(/\b(?:skip|except|unless|only if|only the|only ones?|but (?:not|don'?t|leave|wait|hold)|until|as long as|if (?:it|they|the site)|don'?t (?:touch|update)|leave)\b[^.;!?]*/gi)]
        .map((m) => m[0].trim())
        .filter((c) => c.length > 6 && !sitesInPrompt(c).excluded.length);
}
async function runWordPressUpdates(ctx) {
    const { named, excluded } = sitesInPrompt(ctx.prompt);
    const sites = (named.length ? named : (await siteStore_1.siteStore.getAll()).map((s) => s.url)).filter((u) => !excluded.includes(u));
    if (!sites.length)
        return { status: 'failed', output: 'Which websites? Add your client sites in Settings, under Computer & Memory.' };
    const everything = /\b(everything|all updates)\b/i.test(ctx.prompt);
    const scope = { plugins: everything || /\bplugins?\b/i.test(ctx.prompt), themes: everything || /\bthemes?\b/i.test(ctx.prompt) };
    const states = [];
    for (const [i, url] of sites.entries()) {
        if (ctx.signal.aborted)
            return { status: 'stopped', output: 'Stopped. Nothing was updated.' };
        await (0, agentVisuals_1.updateAgentHUD)(ctx.wc, `Checking ${new URL(url).host}`, `${i + 1}/${sites.length}`);
        ctx.log('action', `Checking ${url}`);
        states.push(await check(ctx, url));
    }
    const has = (s) => !s.problem && (Boolean(s.available) || (scope.plugins && s.plugins > 0) || (scope.themes && s.themes > 0));
    const work = states.filter(has);
    const describe = (s) => [s.available && `WordPress ${s.current || '?'} → ${s.available}`, scope.plugins && s.plugins && `${s.plugins} plugins`, scope.themes && s.themes && `${s.themes} themes`].filter(Boolean).join(', ');
    const result = new Map(states.map((s) => [s.url, s.problem ? `Needs you: ${s.problem}` : has(s) ? 'Not updated' : `Up to date${s.current ? ` (${s.current})` : ''}`]));
    const report = () => `| Site | Result |\n|---|---|\n${states.map((s) => `| ${s.url.replace(/^https?:\/\//, '')} | ${result.get(s.url)} |`).join('\n')}`;
    if (!work.length)
        return { status: states.some((s) => s.problem) ? 'failed' : 'completed', output: report() };
    // Live client sites: always confirmed once, Turbo included.
    const conditions = conditionsInPrompt(ctx.prompt);
    const answer = await ctx.ask({
        actionSummary: `${work.length} of ${sites.length} sites have updates. I update them one at a time, check each site still loads, and stop at the first problem. I cannot take backups, so make sure recent ones exist.${conditions.length ? ` You asked: “${conditions.join('; ')}”. I cannot check that myself, so untick any site it applies to.` : ''}${excluded.length ? ` Left alone as you asked: ${excluded.map((u) => u.replace(/^https?:\/\//, '')).join(', ')}.` : ''}`,
        elementLabel: 'Update these live sites',
        previewText: work.map((s) => `${s.url}: ${describe(s)}`).join('\n'),
        fields: [{ key: 'pick', label: 'Sites to update', type: 'checklist', options: work.map((s) => s.url), hint: '', optional: false }],
    });
    if (ctx.signal.aborted)
        return { status: 'stopped', output: 'Stopped. Nothing was updated.' };
    if (!(0, agentContext_1.isApproved)(answer))
        return { status: 'cancelled', output: `Not approved, so nothing was updated.\n\n${report()}` };
    const picked = new Set(answer.values?.pick ?? []);
    let failed = false;
    for (const s of work.filter((w) => picked.has(w.url))) {
        if (ctx.signal.aborted || failed)
            break;
        ctx.log('action', `Updating ${s.url}: ${describe(s)}`);
        await (0, agentVisuals_1.updateAgentHUD)(ctx.wc, `Updating ${new URL(s.url).host}`, 'WordPress');
        try {
            result.set(s.url, `Updated: ${await updateSite(ctx, s, scope)}`);
            ctx.log('action', `${s.url} is updated and loading normally.`);
        }
        catch (err) {
            failed = true;
            result.set(s.url, `PROBLEM: ${err instanceof Error ? err.message : String(err)}`);
        }
    }
    const stop = failed ? '\n\nI stopped at the first problem and left the remaining sites alone.' : '';
    return { status: ctx.signal.aborted ? 'stopped' : failed ? 'failed' : 'completed', output: report() + stop };
}
