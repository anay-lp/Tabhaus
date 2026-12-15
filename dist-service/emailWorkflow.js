"use strict";
Object.defineProperty(exports, "__esModule", { value: true });
exports.extractRecipients = extractRecipients;
exports.runEmailWorkflow = runEmailWorkflow;
const modelRouter_1 = require("./modelRouter");
const agentVisuals_1 = require("./agentVisuals");
const agentContext_1 = require("./agentContext");
const profileManager_1 = require("./profileManager");
const EMAIL_RE = /[a-zA-Z0-9._%+-]+@[a-zA-Z0-9-]+(?:\.[a-zA-Z0-9-]+)*\.[a-zA-Z]{2,}/g;
const FIRST_VISIBLE = `(list) => Array.from(list).find((el) => { const r = el.getBoundingClientRect(); return r.width > 0 && r.height > 0; }) || null`;
const visibleOf = (selector) => `(${FIRST_VISIBLE})(document.querySelectorAll(${JSON.stringify(selector)}))`;
const TO = visibleOf('input[peoplekit-id], input[aria-label^="To" i], textarea[name="to"], input[name="to"], div[aria-label="To"][contenteditable="true"], input[placeholder="To" i], input[type="email"][id*="to" i]');
const SUBJECT = visibleOf('input[name="subjectbox"], input[aria-label*="subject" i], input[placeholder*="subject" i], input[name="subject"]');
const BODY = visibleOf('div[aria-label*="Message Body" i][contenteditable="true"], div[aria-label*="message body" i], div[role="textbox"][contenteditable="true"]:not([aria-label="To"]), textarea[name="body"], textarea[aria-label*="message" i]');
const SEND = `(() => {
  const vis = (el) => { const r = el.getBoundingClientRect(); return r.width > 0 && r.height > 0; };
  return Array.from(document.querySelectorAll('div[role="button"], button, input[type="submit"]')).find((b) => {
    const t = (b.getAttribute('aria-label') || b.innerText || b.value || '').toLowerCase().trim();
    return vis(b) && !b.disabled && /^send( |\\b(?! (feedback|later|options)))/.test(t) && !/feedback|schedule|more send/.test(t);
  }) || null;
})()`;
const DRAFT_SCHEMA = {
    type: 'object',
    properties: {
        subject: { type: 'string', maxLength: 120 },
        body: { type: 'string', maxLength: 3000 },
    },
};
function extractRecipients(prompt) {
    return [...new Set((prompt.match(EMAIL_RE) || []).map((e) => e.replace(/\.$/, '')))];
}
async function runEmailWorkflow(ctx) {
    const { wc, signal } = ctx;
    let recipients = extractRecipients(ctx.prompt);
    if (recipients.length === 0)
        recipients = extractRecipients(ctx.memory).filter(() => /\bemail (me|myself)\b/i.test(ctx.prompt));
    if (recipients.length === 0 && /\b(email|send) (it to )?(me|myself)\b/i.test(ctx.prompt)) {
        const own = profileManager_1.profileManager.getProfile().email;
        if (own)
            recipients = [own];
    }
    if (recipients.length === 0) {
        return { status: 'failed', output: 'Who should this go to? Please include the email address, for example "email sam@example.com about Friday".' };
    }
    const to = recipients.join(', ');
    await (0, agentVisuals_1.updateAgentHUD)(wc, 'Drafting the email', 'Email');
    const sender = profileManager_1.profileManager.getProfile().fullName;
    const exactSubject = ctx.prompt.match(/\b(?:with (?:the )?)?subject(?: line)?(?: is|:)?\s+["“']([^"”']+)["”']/i)?.[1];
    const exactBody = ctx.prompt.match(/\b(?:body|message|saying|that says)(?: is|:)?\s+["“']([^"”']+)["”']/i)?.[1];
    let subject = exactSubject || '';
    let body = exactBody || '';
    if (!subject || !body) {
        const g = ctx.takeGuidance();
        const draft = await (0, modelRouter_1.askRoleJson)('planner', ctx.settings, [
            {
                role: 'system',
                content: `Write the email the user asked for. Plain text, two to five short sentences, no placeholders like [Name]. Say only what the request says: never add times, dates, reasons, names or commitments that are not in it. ${sender ? `Sign as ${sender}.` : 'Do not add a signature name.'}`,
            },
            {
                role: 'user',
                content: [
                    `REQUEST: ${ctx.prompt}`,
                    g ? `USER GUIDANCE: ${g}` : '',
                    ctx.memory ? `ABOUT THE USER:\n${ctx.memory}` : '',
                    ctx.notes ? `MATERIAL TO USE:\n${ctx.notes.slice(0, 6000)}` : '',
                ].filter(Boolean).join('\n'),
            },
        ], DRAFT_SCHEMA, { signal, maxTokens: 900, temperature: 0.1 });
        subject = subject || draft.subject.trim();
        body = body || draft.body.trim();
    }
    if (!body)
        return { status: 'failed', output: 'The local model returned an empty email, so nothing was composed.' };
    const hasCompose = () => (0, agentVisuals_1.safeExecute)(wc, `Boolean((${SUBJECT}) && (${BODY}))`, 2500);
    const clickCompose = () => (0, agentVisuals_1.visualClickElement)(wc, `Array.from(document.querySelectorAll('div[role="button"], button, a')).find((b) => /^(compose|new (mail|message|email))$/i.test((b.innerText || b.getAttribute('aria-label') || '').trim())) || null`, 'Compose');
    if (!(await hasCompose())) {
        const isMail = /mail\.google\.com|outlook\.|mail\./.test(wc.getURL());
        if (!isMail && !(await clickCompose())) {
            const base = process.env.AGENT_BROWSER_WEBMAIL_URL || 'https://mail.google.com/mail/u/0/#inbox?compose=new';
            ctx.log('action', 'Opening webmail...');
            await ctx.navigate(base);
        }
        if (!(await (0, agentContext_1.passBlockers)(ctx)))
            return { status: signal.aborted ? 'stopped' : 'cancelled', output: 'Webmail still needs you to sign in, so no email was written.' };
        for (let i = 0; i < 12 && !(await hasCompose()); i++) {
            if (signal.aborted)
                return { status: 'stopped', output: 'Stopped.' };
            if (i === 2 || i === 7)
                await clickCompose();
            await (0, agentContext_1.sleep)(700, signal);
        }
    }
    if (!(await hasCompose()))
        return { status: 'failed', output: 'Could not find a compose window in webmail. Open a new message and try again.' };
    ctx.log('action', `Filling recipient: ${to}`);
    await (0, agentVisuals_1.updateAgentHUD)(wc, `To: ${to}`, 'Recipient');
    if (!(await (0, agentVisuals_1.visualTypeInput)(wc, TO, to, 'Recipient')))
        return { status: 'failed', output: 'Could not fill the recipient field. The draft was not sent.' };
    if (await (0, agentVisuals_1.safeExecute)(wc, `Boolean((${TO})?.matches('[peoplekit-id], [role="combobox"]'))`)) {
        wc.focus();
        await (0, agentVisuals_1.pressKey)(wc, 'Enter'); // commits the address chip
        await (0, agentContext_1.sleep)(300, signal);
    }
    ctx.log('action', `Filling subject: ${subject}`);
    await (0, agentVisuals_1.updateAgentHUD)(wc, `Subject: ${subject}`, 'Subject');
    const okSubject = !subject || (await (0, agentVisuals_1.visualTypeInput)(wc, SUBJECT, subject, 'Subject'));
    ctx.log('action', 'Writing the message body');
    await (0, agentVisuals_1.updateAgentHUD)(wc, 'Writing the message', 'Body');
    const okBody = await (0, agentVisuals_1.visualTypeInput)(wc, BODY, body, 'Message Body');
    if (signal.aborted)
        return { status: 'stopped', output: 'Stopped. The email was not sent.' };
    if (!okSubject || !okBody)
        return { status: 'failed', output: `Could not fill the ${okSubject ? 'message body' : 'subject'}. The draft was not sent.` };
    ctx.log('warn', `Email ready. Waiting for your approval before sending to ${to}.`);
    const ok = await ctx.approve({
        type: 'form_submit',
        actionSummary: `Send this email to ${to}?`,
        elementLabel: `Send email to ${to}`,
        previewText: `To: ${to}\nSubject: ${subject}\n\n${body}`,
        previewScreenshot: await (0, agentContext_1.previewImage)(wc),
    });
    if (signal.aborted)
        return { status: 'stopped', output: 'Stopped. The email was not sent.' };
    if (!ok)
        return { status: 'cancelled', output: 'Not sent. The draft is still open in your browser tab.' };
    await (0, agentVisuals_1.updateAgentHUD)(wc, `Sending to ${to}`, 'Send');
    if (!(await (0, agentVisuals_1.visualClickElement)(wc, SEND, 'Send')))
        return { status: 'failed', output: 'Could not find the Send button. The draft is still open.' };
    for (let i = 0; i < 14; i++) {
        await (0, agentContext_1.sleep)(500, signal);
        const sent = await (0, agentVisuals_1.safeExecute)(wc, `/\\b(message sent|email sent|your message has been sent|sent successfully)\\b/i.test(document.body?.innerText || '') || !(${BODY})`, 1500);
        if (sent) {
            await (0, agentVisuals_1.updateAgentHUD)(wc, `Email sent to ${to}`, 'Done');
            return { status: 'completed', output: `Email sent to **${to}** with subject “${subject}”.` };
        }
    }
    return { status: 'failed', output: `Clicked Send, but the page never confirmed it. Check your Sent folder before trying again so ${to} does not get it twice.` };
}
