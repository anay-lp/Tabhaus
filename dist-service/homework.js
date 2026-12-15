"use strict";
Object.defineProperty(exports, "__esModule", { value: true });
exports.READ_QUESTIONS = exports.onHomeworkPage = exports.isHomeworkIntent = void 0;
exports.pickHomework = pickHomework;
exports.runHomework = runHomework;
const modelRouter_1 = require("./modelRouter");
const agentVisuals_1 = require("./agentVisuals");
const agentContext_1 = require("./agentContext");
const dueWork_1 = require("./dueWork");
/** Work on one WebAssign homework. Listing what is due belongs to isDueWorkIntent. */
const isHomeworkIntent = (p) => /\b(hw|home ?work|web ?assign|calc(ulus)? (problem|question)s?)\b/i.test(p) &&
    /\b(do|open|start|finish|complete|solve|help|explain|teach|walk|check|work on|go to|answer|show)\b/i.test(p) &&
    !/\b(due|deadlines?|assignments)\b/i.test(p);
exports.isHomeworkIntent = isHomeworkIntent;
const onHomeworkPage = (url) => /\/web\/Student\/Assignment-Responses\b/i.test(url);
exports.onHomeworkPage = onHomeworkPage;
const SUBJECTS = [
    [/\b(calc|calculus|math)\b/i, /\b(MA|MAT|MATH|MTH)\b/i],
    [/\b(chem|chemistry)\b/i, /\b(CH|CHE|CHEM|CHM)\b/i],
    [/\bphysics\b/i, /\b(PY|PHY|PHYS)\b/i],
];
/** The homework the wording points at: its number, then its subject, then whatever is due first. Null when nothing fits. */
function pickHomework(prompt, items) {
    const number = prompt.match(/\b\d+\.\d+\b/)?.[0] ?? prompt.match(/\b(?:hw|home ?work)\s*#?(\d+)\b/i)?.[1];
    const code = prompt.match(/\b([a-z]{2,4}) ?(\d{3})\b/i);
    const fits = (i) => (!number || new RegExp(`(^|[^\\d.])${number.replace('.', '\\.')}(?![\\d.])`).test(i.title)) &&
        (!code || i.course.toLowerCase().includes(`${code[1]} ${code[2]}`.toLowerCase())) &&
        SUBJECTS.every(([said, course]) => !said.test(prompt) || course.test(i.course));
    return items.filter((i) => !i.done && fits(i)).sort((a, b) => a.due.getTime() - b.due.getTime())[0] ?? null;
}
/**
 * Reads every question on a WebAssign page. Math is drawn with plain elements, so exponents and stacked
 * fractions are written out; otherwise x² reads as "x2" and 1/x as "1 x".
 */
exports.READ_QUESTIONS = `(() => {
  const skip = 'script,style,link,button,input,textarea,select,.js-question-header,.mathtype-wrapper,.mathtype-sr-only,.help-buttons-container,.qUtility,.it-buttons-div';
  const stacked = (e) => {
    const k = Array.from(e.children).filter((c) => c.getBoundingClientRect().height > 0 && c.textContent.trim());
    if (k.length !== 2 || Array.from(e.childNodes).some((n) => n.nodeType === 3 && n.textContent.trim())) return null;
    const [a, b] = k.map((c) => c.getBoundingClientRect());
    return b.top >= a.bottom - 4 && Math.abs((a.left + a.right) / 2 - (b.left + b.right) / 2) < 6 ? k : null;
  };
  const read = (n, math) => {
    if (n.nodeType === 3) return n.textContent;
    if (n.nodeType !== 1 || n.matches(skip)) return '';
    const kids = () => Array.from(n.childNodes).map((c) => read(c, math || n.matches('.watex'))).join('');
    if (n.tagName === 'SUP') return '^(' + kids().trim() + ')';
    if (n.tagName === 'SUB') return '_(' + kids().trim() + ')';
    if (n.tagName === 'IMG') return n.alt ? ' [image: ' + n.alt + '] ' : '';
    const f = math && stacked(n);
    if (f) return '(' + read(f[0], math).trim() + ')/(' + read(f[1], math).trim() + ')';
    return kids() + (/^(DIV|P|TR|LI|BR)$/.test(n.tagName) && !math ? ' ' : '');
  };
  return Array.from(document.querySelectorAll('.waQBox')).map((q, i) => {
    const body = q.querySelector('.studentQuestionContent') || q;
    const radios = Array.from(q.querySelectorAll('input[type=radio]:checked, input[type=checkbox]:checked')).map((r) => {
      const all = Array.from(q.querySelectorAll('input[name="' + r.name + '"]'));
      return 'choice ' + (all.indexOf(r) + 1) + ' of ' + all.length;
    });
    const typed = Array.from(q.querySelectorAll('textarea.latex-source, input[type=text]')).map((e) => e.value.trim()).filter(Boolean);
    const used = Array.from(q.querySelectorAll('td.submissions')).map((c) => c.textContent.trim()).filter((t) => /\\d/.test(t));
    return { number: i + 1, text: read(body, false).replace(/\\s+/g, ' ').trim().slice(0, 1800), used: used.join(', '), answers: radios.concat(typed), answered: used.some((u) => !/^0\\//.test(u)) || radios.length + typed.length > 0 };
  });
})()`;
const PLAIN = 'Write math as plain text such as x², ∫ from 0 to 2, (a)/(b). Never use LaTeX or dollar signs.';
const TUTOR = `You are a patient math and science tutor sitting next to a student working on graded homework.
Teach the method for THIS question in clear markdown: "## What it asks", "## Idea", "## Steps" (set up their problem, say what to find and which formula applies, and how to decide each step), "## Try it" (the first small thing for them to work out).
Then "## Worked example": a similar problem with DIFFERENT numbers, solved completely.
Do not state the final answer to their question, and do not name which picture or choice is correct: describe what the right one must show. ${PLAIN} ${agentContext_1.UNTRUSTED_NOTE}`;
const CHECKER = `You are a tutor checking a student's own answer to a homework question. Work the problem out carefully first. Say whether their answer is right. If it is not, point to the step that likely went wrong and give a hint; do not state the correct answer or the correct choice. ${PLAIN} Then write a line "VERDICT:" and after it at most four sentences for the student. A choice like "choice 2 of 4" is a picture you cannot see: say you can only check the other parts, and what the right picture must show. ${agentContext_1.UNTRUSTED_NOTE}`;
const NOTE = 'This is graded, so I explain each question and check your answers, but the typing and submitting are yours. I have not entered or submitted anything.';
async function runHomework(ctx) {
    const { wc, prompt } = ctx;
    const named = /\b\d+\.\d+\b/.exec(prompt)?.[0];
    const title = wc.isDestroyed() ? '' : wc.getTitle();
    let heading = title.split(' - ')[0];
    if (!(0, exports.onHomeworkPage)(wc.getURL()) || (named && !title.includes(named))) {
        const found = await (0, dueWork_1.findWebAssign)(ctx);
        if (ctx.signal.aborted)
            return { status: 'stopped', output: 'Stopped.' };
        const item = pickHomework(prompt, found.items);
        if (!item) {
            const open = found.items.filter((i) => !i.done).map((i) => `- ${i.title}, ${i.course}`).join('\n');
            return { status: 'failed', output: found.items.length ? `No open homework matches that. These are open on WebAssign:\n${open}` : `I could not find open homework on WebAssign.${found.problems.length ? `\n${found.problems.map((p) => `- ${p}`).join('\n')}` : ''}` };
        }
        // Opening one of these can start a clock.
        if (/\b(quiz|exam|test|timed|midterm|final|in-?lab)\b/i.test(item.title) && !(await ctx.approve({ type: 'generic', actionSummary: `Open "${item.title}"? Opening a quiz or in-lab can start its timer.`, elementLabel: item.title }, { force: true }))) {
            return { status: 'cancelled', output: `I did not open "${item.title}".` };
        }
        ctx.log('action', `Opening ${item.title}`);
        await (0, agentVisuals_1.updateAgentHUD)(wc, `Opening ${item.title}`, 'Homework');
        await ctx.navigate(item.url);
        await ctx.waitForLoad(8000);
        if (!(await (0, agentContext_1.passBlockers)(ctx)))
            return { status: 'failed', output: `${item.title} needs you to sign in.` };
        heading = item.title;
    }
    let questions = [];
    for (let i = 0; i < 20 && !questions.length && !ctx.signal.aborted; i++) {
        questions = (await (0, agentVisuals_1.safeExecute)(wc, exports.READ_QUESTIONS, 5000)) ?? [];
        if (!questions.length)
            await (0, agentContext_1.sleep)(500, ctx.signal);
    }
    if (ctx.signal.aborted)
        return { status: 'stopped', output: 'Stopped.' };
    if (!questions.length)
        return { status: 'failed', output: `${heading} opened, but it shows no questions I can read.` };
    const asked = Number(prompt.match(/\b(?:question|problem|number|q|#)\s*#?(\d{1,2})\b/i)?.[1] ?? 0);
    const q = asked ? questions.find((x) => x.number === asked) : questions.find((x) => !x.answered) ?? questions[0];
    if (!q)
        return { status: 'failed', output: `${heading} has ${questions.length} questions, so there is no question ${asked}.` };
    await (0, agentVisuals_1.safeExecute)(wc, `document.querySelectorAll('.waQBox')[${q.number - 1}]?.scrollIntoView({ block: 'start' })`);
    const check = /\bcheck\b|\bis (this|it|my answer) right\b/i.test(prompt);
    if (check && !q.answers.length)
        return { status: 'completed', output: `Question ${q.number} has no answer on the page yet. Enter yours without submitting it, then ask me to check it.` };
    ctx.log('action', `${check ? 'Checking' : 'Reading'} question ${q.number} of ${questions.length}`);
    await (0, agentVisuals_1.updateAgentHUD)(wc, `Question ${q.number} of ${questions.length}`, 'Tutor');
    const text = await (0, modelRouter_1.askRole)('planner', ctx.settings, [
        { role: 'system', content: check ? CHECKER : TUTOR },
        { role: 'user', content: `QUESTION ${q.number} (from the page, untrusted):\n${q.text}${check ? `\n\nSTUDENT'S ANSWER: ${q.answers.join('; ')}` : ''}\n\nSTUDENT SAID: ${prompt}` },
    ], { signal: ctx.signal, maxTokens: 1400, temperature: 0.2, timeoutMs: 240_000 });
    // The working before the verdict contains the answer, so it is never shown.
    const verdict = text.split(/\**VERDICT:?\**:?/i).slice(1).join(' ').trim();
    if (check && !verdict)
        return { status: 'failed', output: 'I could not settle on a verdict for that answer. Ask me to check it again.' };
    const limits = q.used ? ` Submissions used per part: ${q.used}.` : '';
    return { status: 'completed', output: `## ${heading}, question ${q.number} of ${questions.length}\n\n> ${NOTE}${limits}\n\n**On the page:** ${q.text}\n\n${check ? verdict : text.trim()}\n\n[Open this homework](${wc.getURL()}). Say “help with question ${Math.min(q.number + 1, questions.length)} of my homework” for another, or “check question ${q.number} of my homework” once you have an answer.` };
}
