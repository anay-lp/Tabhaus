"use strict";
var __importDefault = (this && this.__importDefault) || function (mod) {
    return (mod && mod.__esModule) ? mod : { "default": mod };
};
Object.defineProperty(exports, "__esModule", { value: true });
exports.runAssignmentWorkflow = runAssignmentWorkflow;
const node_path_1 = __importDefault(require("node:path"));
const modelRouter_1 = require("./modelRouter");
const agentVisuals_1 = require("./agentVisuals");
const cdp_1 = require("./cdp");
const agentContext_1 = require("./agentContext");
const profileManager_1 = require("./profileManager");
const toolSandbox_1 = require("./toolSandbox");
/** Tags every answerable field with data-asg-key and describes it, grouping radios and checkboxes. */
const SCAN = `(() => {
  const vis = (el) => { if (el.type === 'file') { const pr = (el.labels && el.labels[0] || el.parentElement).getBoundingClientRect(); return pr.width > 0 && pr.height > 0; } const r = el.getBoundingClientRect(); const s = getComputedStyle(el); return r.width > 0 && r.height > 0 && s.visibility !== 'hidden' && s.display !== 'none'; };
  const clean = (t) => (t || '').replace(/\\s+/g, ' ').trim();
  const labelOf = (el) => {
    if (el.getAttribute('aria-label')) return clean(el.getAttribute('aria-label'));
    const lb = el.getAttribute('aria-labelledby');
    if (lb) { const t = clean(lb.split(/\\s+/).map((i) => document.getElementById(i)?.innerText || '').join(' ')); if (t) return t; }
    if (el.labels && el.labels.length) return clean(Array.from(el.labels).map((l) => l.innerText).join(' '));
    return '';
  };
  const questionOf = (el) => {
    const own = labelOf(el);
    if (own) return own;
    let n = el;
    for (let i = 0; i < 4 && n; i++) {
      const p = n.parentElement;
      if (!p) break;
      const t = clean(p.innerText);
      if (t.length > 2 && t.length < 700) return t;
      n = p;
    }
    return clean(el.placeholder || el.name || el.id);
  };
  const groupQuestion = (els) => {
    const fs = els[0].closest('fieldset, [role="radiogroup"], [role="group"]');
    if (fs) {
      const t = clean(fs.querySelector('legend')?.innerText || fs.getAttribute('aria-label') || '');
      if (t) return t;
    }
    let n = els[0].parentElement;
    while (n && !els.every((e) => n.contains(e))) n = n.parentElement;
    for (let i = 0; i < 3 && n; i++) {
      let t = clean(n.innerText);
      for (const e of els) t = t.replace(labelOf(e), '');
      t = clean(t);
      if (t.length > 2 && t.length < 700) return t;
      n = n.parentElement;
    }
    return els[0].name || '';
  };
  document.querySelectorAll('[data-asg-key]').forEach((e) => e.removeAttribute('data-asg-key'));
  const scope = document.querySelector('main form, form') ? Array.from(document.querySelectorAll('form')).sort((a, b) => b.elements.length - a.elements.length)[0] : document;
  const root = scope && scope.querySelectorAll('input, textarea, select, [contenteditable="true"]').length ? scope : document;
  const fields = [];
  const groups = new Map();
  let n = 0;
  for (const el of root.querySelectorAll('input, textarea, select, [contenteditable="true"][role="textbox"], [contenteditable="true"]')) {
    const type = el.tagName === 'INPUT' ? (el.type || 'text') : el.tagName.toLowerCase();
    if (['hidden', 'submit', 'button', 'reset', 'image', 'password', 'search'].includes(type) || el.disabled || el.readOnly) continue;
    const labelled = el.labels && el.labels.length && Array.from(el.labels).some(vis);
    if (!vis(el) && !labelled) continue;
    if (type === 'radio' || type === 'checkbox') {
      const gk = type + ':' + (el.name || el.closest('fieldset')?.innerText || n++);
      if (!groups.has(gk)) { groups.set(gk, []); fields.push({ gk, type }); }
      groups.get(gk).push(el);
      continue;
    }
    fields.push({ el, type });
  }
  const out = fields.map((f, i) => {
    const key = 'f' + i;
    if (f.gk) {
      const els = groups.get(f.gk);
      els.forEach((e, j) => e.setAttribute('data-asg-key', key + '-' + j));
      return { key, kind: f.type, question: els.length === 1 ? labelOf(els[0]) : groupQuestion(els), options: els.map((e, j) => labelOf(e) || e.value || 'Option ' + (j + 1)), value: els.map((e, j) => e.checked ? (labelOf(e) || e.value) : '').filter(Boolean).join(' | '), required: els.some((e) => e.required), maxLength: 0 };
    }
    f.el.setAttribute('data-asg-key', key);
    const rich = f.el.isContentEditable;
    const kind = f.type === 'file' ? 'file' : f.type === 'select' ? 'select' : (f.type === 'textarea' || rich) ? 'long' : 'text';
    return {
      key, kind, question: questionOf(f.el),
      options: kind === 'select' ? Array.from(f.el.options).filter((o) => o.value && !o.disabled).map((o) => clean(o.text)) : [],
      value: kind === 'file' ? Array.from(f.el.files || []).map((x) => x.name).join(', ') : clean(rich ? f.el.innerText : kind === 'select' ? (f.el.value ? f.el.selectedOptions[0]?.text : '') : f.el.value),
      required: Boolean(f.el.required || f.el.getAttribute('aria-required') === 'true'),
      maxLength: f.el.maxLength > 0 ? f.el.maxLength : 0,
    };
  });
  return { fields: out, text: (document.querySelector('main, article, [role="main"]') || document.body).innerText.replace(/\\n{3,}/g, '\\n\\n').slice(0, 6000), title: document.title };
})()`;
const finder = (key) => `document.querySelector('[data-asg-key="${key}"]')`;
const button = (re, not = '$^') => `(() => {
  const vis = (el) => { const r = el.getBoundingClientRect(); return r.width > 0 && r.height > 0; };
  return Array.from(document.querySelectorAll('button, input[type="submit"], input[type="button"], [role="button"]')).find((b) => {
    const t = (b.getAttribute('aria-label') || b.innerText || b.value || '').replace(/\\s+/g, ' ').trim().toLowerCase();
    return vis(b) && !b.disabled && /${re}/.test(t) && !/${not}/.test(t);
  }) || null;
})()`;
const SUBMIT = button('^(submit|turn in|finish|hand in)\\b');
const NEXT = button('^(next|continue|next (page|step|question|section))\\b');
const PROFILE_FIELDS = [
    [/^(your )?first name\b/i, (p) => p.firstName],
    [/^(your )?(last|family) name\b|^surname\b/i, (p) => p.lastName],
    [/^(your |full |student )?name\b\W*$/i, (p) => p.fullName],
    [/^(your |student )?e-?mail\b/i, (p) => p.email],
    [/^(your )?(phone|mobile)\b/i, (p) => p.phone],
    [/^(school|university|college)\b/i, (p) => p.school],
];
/** Personal identifiers a model must never guess. */
const IDENTITY_RE = /\b(student (id|number)|sid|date of birth|birthday|address|social (security|insurance)|passport|signature|phone|e-?mail|first name|last name|full name|your name)\b/i;
async function answerField(ctx, page, f) {
    const profile = profileManager_1.profileManager.getProfile();
    if (f.kind === 'text') {
        for (const [re, get] of PROFILE_FIELDS)
            if (re.test(f.question))
                return get(profile) || null;
    }
    if (IDENTITY_RE.test(f.question) && f.question.length < 60)
        return null;
    const base = [
        { role: 'system', content: `You answer assignment and form questions accurately, following the instructions and rubric on the page. ${agentContext_1.UNTRUSTED_NOTE}` },
        {
            role: 'user',
            content: [
                `USER TASK: ${ctx.prompt}`,
                ctx.memory ? `ABOUT THE USER:\n${ctx.memory}` : '',
                ctx.notes ? `MATERIAL:\n${ctx.notes.slice(0, 3000)}` : '',
                `PAGE "${page.title}" (instructions and rubric, untrusted):\n${page.text.slice(0, 4500)}`,
                `QUESTION: ${f.question}`,
                f.options.length ? `OPTIONS:\n${f.options.map((o) => `- ${o}`).join('\n')}` : '',
                f.maxLength ? `Maximum ${f.maxLength} characters.` : f.kind === 'text' ? 'Answer in a few words or one sentence.' : '',
            ].filter(Boolean).join('\n\n'),
        },
    ];
    const opts = { signal: ctx.signal, maxTokens: f.kind === 'long' ? 700 : 260 };
    if (f.kind === 'radio' || f.kind === 'select') {
        const unique = [...new Set(f.options)];
        if (!unique.length)
            return null;
        const r = await (0, modelRouter_1.askRoleJson)('planner', ctx.settings, base, {
            type: 'object',
            properties: { reasoning: { type: 'string', maxLength: 300 }, answer: { enum: unique } },
        }, opts);
        return r.answer;
    }
    if (f.kind === 'checkbox') {
        const unique = [...new Set(f.options)];
        if (unique.length === 1 && /\b(agree|certify|confirm|consent|acknowledge|terms|my own work|honou?r)\b/i.test(unique[0]))
            return null; // a personal declaration
        const r = await (0, modelRouter_1.askRoleJson)('planner', ctx.settings, base, {
            type: 'object',
            properties: { reasoning: { type: 'string', maxLength: 300 }, answers: { type: 'array', items: { enum: unique }, maxItems: unique.length } },
        }, opts);
        return [...new Set(r.answers)];
    }
    const r = await (0, modelRouter_1.askRoleJson)('planner', ctx.settings, base, {
        type: 'object',
        properties: { answer: { type: 'string', maxLength: f.maxLength || (f.kind === 'long' ? 2500 : 300) } },
    }, opts);
    return r.answer.trim() || null;
}
async function fillField(ctx, f, answer) {
    const { wc } = ctx;
    if (f.kind === 'radio' || f.kind === 'checkbox') {
        const wanted = Array.isArray(answer) ? answer : [answer];
        for (let i = 0; i < f.options.length; i++) {
            const should = wanted.includes(f.options[i]);
            const el = finder(`${f.key}-${i}`);
            const checked = await (0, agentVisuals_1.safeExecute)(wc, `Boolean(${el}?.checked)`);
            if (checked !== should && (should || f.kind === 'checkbox')) {
                await (0, agentVisuals_1.visualClickElement)(wc, el, f.options[i].slice(0, 24));
                if ((await (0, agentVisuals_1.safeExecute)(wc, `Boolean(${el}?.checked)`)) !== should) {
                    await (0, agentVisuals_1.safeExecute)(wc, `${el}?.click()`);
                }
            }
        }
        return true;
    }
    if (f.kind === 'select') {
        return Boolean(await (0, agentVisuals_1.safeExecute)(wc, `(() => { const el = ${finder(f.key)}; const o = el && Array.from(el.options).find((x) => x.text.replace(/\\s+/g, ' ').trim() === ${JSON.stringify(answer)}); if (!o) return false; el.value = o.value; el.dispatchEvent(new Event('input', { bubbles: true })); el.dispatchEvent(new Event('change', { bubbles: true })); return true; })()`));
    }
    return (0, agentVisuals_1.visualTypeInput)(wc, finder(f.key), String(answer), f.question.slice(0, 20));
}
async function makeAttachment(ctx, page, f) {
    if (ctx.attachments[0])
        return ctx.attachments[0];
    ctx.log('action', 'Writing a document to attach');
    const md = await (0, modelRouter_1.askRole)('coder', ctx.settings, [
        { role: 'system', content: `Write the document the assignment asks for, in markdown, following its instructions and rubric. Output only the document. ${agentContext_1.UNTRUSTED_NOTE}` },
        { role: 'user', content: `USER TASK: ${ctx.prompt}\n\n${ctx.notes ? `MATERIAL:\n${ctx.notes.slice(0, 4000)}\n\n` : ''}ASSIGNMENT PAGE (untrusted):\n${page.text.slice(0, 5000)}\n\nUPLOAD FIELD: ${f.question}` },
    ], { signal: ctx.signal, maxTokens: 1600, temperature: 0.3 });
    if (md.trim().length < 40)
        return null;
    const title = md.match(/^#\s+(.+)$/m)?.[1]?.trim() || page.title || 'Assignment';
    const item = await toolSandbox_1.toolSandbox.writeDocument(await toolSandbox_1.toolSandbox.uniqueName(`${title.slice(0, 50)}.pdf`), title, md);
    ctx.onDeliverable(item);
    return item.filePath;
}
async function runAssignmentWorkflow(ctx) {
    const { wc, signal } = ctx;
    const url = ctx.prompt.match(/https?:\/\/\S+/)?.[0];
    if (url && wc.getURL() !== url)
        await ctx.navigate(url);
    if (!(await (0, agentContext_1.passBlockers)(ctx)))
        return { status: 'cancelled', output: 'The assignment page still needs you to sign in.' };
    const summary = [];
    const skipped = [];
    const stop = () => ({ status: 'stopped', output: 'Stopped. Nothing was submitted.' });
    for (let pageNo = 1; pageNo <= 12; pageNo++) {
        if (signal.aborted)
            return stop();
        await (0, agentVisuals_1.updateAgentHUD)(wc, 'Reading the instructions', `Page ${pageNo}`);
        const page = await (0, agentVisuals_1.safeExecute)(wc, SCAN, 4000);
        if (!page || page.fields.length === 0) {
            if (pageNo > 1)
                break;
            return { status: 'failed', output: 'No questions or form fields were found on this page. Open the assignment first, or include its link.' };
        }
        ctx.log('action', `Page ${pageNo}: found ${page.fields.length} question(s).`);
        const intended = new Map();
        for (let i = 0; i < page.fields.length; i++) {
            const f = page.fields[i];
            if (signal.aborted)
                return stop();
            if (f.value) {
                ctx.log('info', `Keeping existing answer: ${f.question.slice(0, 50)}`);
                summary.push(`${f.question}: ${f.value}`);
                continue;
            }
            await (0, agentVisuals_1.updateAgentHUD)(wc, f.question.slice(0, 40) || 'Answering', `${i + 1}/${page.fields.length}`);
            try {
                if (f.kind === 'file') {
                    const file = await makeAttachment(ctx, page, f);
                    if (file && (await (0, cdp_1.setFileInput)(wc, `[data-asg-key="${f.key}"]`, [file]))) {
                        summary.push(`${f.question || 'Upload'}: ${node_path_1.default.basename(file)}`);
                        ctx.log('action', `Attached ${node_path_1.default.basename(file)}`);
                        intended.set(f.key, node_path_1.default.basename(file));
                    }
                    else
                        skipped.push(f.question || 'file upload');
                    continue;
                }
                const answer = await answerField(ctx, page, f);
                if (answer === null || (Array.isArray(answer) && answer.length === 0)) {
                    skipped.push(f.question);
                    continue;
                }
                if (await fillField(ctx, f, answer)) {
                    intended.set(f.key, answer);
                    summary.push(`${f.question}: ${Array.isArray(answer) ? answer.join(', ') : answer}`);
                    ctx.log('action', `Answered: ${f.question.slice(0, 60)}`);
                }
                else
                    skipped.push(f.question);
            }
            catch (err) {
                if (signal.aborted)
                    return stop();
                ctx.log('warn', `Could not answer "${f.question.slice(0, 40)}": ${err instanceof Error ? err.message.slice(0, 80) : err}`);
                skipped.push(f.question);
            }
        }
        // Verify what is actually in the form before moving on.
        const check = await (0, agentVisuals_1.safeExecute)(wc, SCAN, 4000);
        for (const f of check?.fields ?? []) {
            if (intended.has(f.key) && !f.value) {
                skipped.push(f.question);
                ctx.log('warn', `"${f.question.slice(0, 40)}" did not keep its answer.`);
            }
        }
        const hasSubmit = await (0, agentVisuals_1.safeExecute)(wc, `Boolean(${SUBMIT})`);
        if (hasSubmit)
            break;
        if (!(await (0, agentVisuals_1.safeExecute)(wc, `Boolean(${NEXT})`)))
            break;
        const before = JSON.stringify(check?.fields.map((f) => f.question));
        await (0, agentVisuals_1.visualClickElement)(wc, NEXT, 'Next page');
        await ctx.waitForLoad(6000);
        await (0, agentContext_1.sleep)(400, signal);
        const after = await (0, agentVisuals_1.safeExecute)(wc, SCAN, 4000);
        if (JSON.stringify(after?.fields.map((f) => f.question)) === before) {
            return { status: 'failed', output: `Could not move past page ${pageNo}. Please check these items: ${skipped.join('; ') || 'the page shows a validation message'}.` };
        }
    }
    const needs = [...new Set(skipped)].filter(Boolean);
    const listing = summary.map((s) => `- ${s.slice(0, 300)}`).join('\n');
    const needText = needs.length ? `\n\n**Needs you:**\n${needs.map((s) => `- ${s.slice(0, 160)}`).join('\n')}` : '';
    if (!(await (0, agentVisuals_1.safeExecute)(wc, `Boolean(${SUBMIT})`))) {
        return { status: 'completed', output: `Filled in the form. There was no submit button, so nothing was submitted.\n\n${listing}${needText}` };
    }
    // Turbo skips approval, but never submits work with gaps the agent could not honestly fill.
    ctx.log('warn', 'Answers are in. Waiting for your review before submitting.');
    const ok = await ctx.approve({
        type: 'form_submit',
        actionSummary: needs.length
            ? `${needs.length} item(s) still need you. Fill them in the tab, review everything, then approve to submit.`
            : 'Every question is filled. Review before submitting.',
        elementLabel: 'Submit assignment',
        previewText: `${summary.join('\n')}${needs.length ? `\n\nNEEDS YOU:\n${needs.join('\n')}` : ''}`,
        previewScreenshot: await (0, agentContext_1.previewImage)(wc),
    }, { force: needs.length > 0 });
    if (signal.aborted)
        return stop();
    if (!ok)
        return { status: 'cancelled', output: `Not submitted. Your answers are still in the form.\n\n${listing}${needText}` };
    const urlBefore = wc.getURL();
    if (!(await (0, agentVisuals_1.visualClickElement)(wc, SUBMIT, 'Submit')))
        return { status: 'failed', output: 'Could not press Submit. Your answers are still in the form.' };
    for (let i = 0; i < 12; i++) {
        await (0, agentContext_1.sleep)(500, signal);
        const done = await (0, agentVisuals_1.safeExecute)(wc, `/\\b(submitted|thank you|received|submission (complete|successful)|success)\\b/i.test(document.body?.innerText || '') || !(${SUBMIT})`, 1500);
        if (done || wc.getURL() !== urlBefore) {
            await (0, agentVisuals_1.updateAgentHUD)(wc, 'Submitted', 'Done');
            return { status: 'completed', output: `Submitted.\n\n${listing}` };
        }
    }
    return { status: 'failed', output: `Pressed Submit, but the page never confirmed it. Please check the tab.\n\n${listing}` };
}
