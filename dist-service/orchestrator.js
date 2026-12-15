"use strict";
Object.defineProperty(exports, "__esModule", { value: true });
exports.ComputerOrchestrator = exports.PLANNER_PROMPT = void 0;
exports.comparisonItems = comparisonItems;
exports.splitCompound = splitCompound;
exports.needsContext = needsContext;
exports.clarifyingQuestion = clarifyingQuestion;
exports.pickFromList = pickFromList;
exports.resolveReference = resolveReference;
exports.heuristicPlan = heuristicPlan;
const agentEngine_1 = require("./agentEngine");
const agentContext_1 = require("./agentContext");
const codeAgent_1 = require("./codeAgent");
const mcpClient_1 = require("./mcpClient");
const memoryManager_1 = require("./memoryManager");
const modelRouter_1 = require("./modelRouter");
const homework_1 = require("./homework");
const preflight_1 = require("./preflight");
const skills_1 = require("./skills");
const taskStore_1 = require("./taskStore");
const profileManager_1 = require("./profileManager");
const researchAgent_1 = require("./researchAgent");
const scheduler_1 = require("./scheduler");
const agentVisuals_1 = require("./agentVisuals");
const BROWSER_AGENTS = ['browser', 'game', 'email'];
const MAX_PARALLEL = 4;
exports.PLANNER_PROMPT = [
    'Break the request into the fewest steps that do exactly what was asked and nothing more.',
    'Agents: research (only when the user just wants public information to read and compare), browser (operate websites and the user\'s own accounts: anything about "my ...", anything that must be booked, bought, changed, checked, cancelled or filled in on a site; it can also look things up as it goes), code (run scripts; write documents, spreadsheets, PDFs), email (write and send a new email to someone).',
    'Rules:',
    '- Copy every limit the user set into the instruction of each step it affects, word for word: budgets, dates, counts, places, "don\'t book", "skip X", "only Y", "ask me first".',
    '- Finding something and then acting on it (book, buy, apply, sign up, cancel) is one browser step, so the same tab carries the choice through. Never add an action the user did not ask for: "find" or "tell me" means report, not buy or book.',
    '- Reading the user\'s inbox, accounts, courses or files is browser work, never email or research. Use email only to send a new message.',
    '- When the user wants a file (spreadsheet, PDF, document, slides), add a code step after the steps that gather its content.',
    '- When a request has several goals, keep every one; do not drop the last part.',
    '- Each instruction must make sense on its own: name the site, item, people and limits instead of writing "it" or "them".',
    '"after" lists the 0-based numbers of earlier steps whose results this step needs; leave it empty when the step can run in parallel.',
].join('\n');
const PLAN_SCHEMA = {
    type: 'object',
    properties: {
        steps: {
            type: 'array',
            minItems: 1,
            maxItems: 5,
            items: {
                type: 'object',
                properties: {
                    title: { type: 'string', maxLength: 60 },
                    agent: { enum: ['research', 'browser', 'code', 'email'] },
                    instruction: { type: 'string', maxLength: 300 },
                    after: { type: 'array', items: { type: 'integer' }, maxItems: 4 },
                },
            },
        },
    },
};
/** "compare X, Y and Z" / "X vs Y" → the separate things to research in parallel. */
function comparisonItems(goal) {
    const topic = (0, researchAgent_1.stripQuestion)(goal).replace(/[?.!]+$/, '');
    // "compare the price, weight and battery life of A, B and C": the things come after "of".
    const aspects = topic.match(/^(?:compare|comparison of)\s+(?:the\s+)?(?:[\w$/-]+(?:\s+[\w$/-]+)?(?:\s*,\s*|\s+and\s+)?){1,6}\s+(?:of|between|for|across)\s+(?:the\s+)?(.+)$/i)?.[1];
    const m = (aspects && /,|\s(?:and|vs\.?|versus)\s/i.test(aspects) ? aspects : null) ||
        topic.match(/^(?:compare|comparison of|difference[s]? between)\s+(.+)$/i)?.[1] ||
        (/\s+(?:vs\.?|versus)\s+/i.test(topic) ? topic : null);
    if (!m)
        return [];
    const core = m.replace(/\s+(?:for|in terms of|on|by|based on|with regard to)\s+.+$/i, '');
    const parts = core
        .split(/\s*,\s*(?:and\s+)?|\s+(?:vs\.?|versus|and|with|to)\s+/i)
        .map((s) => s.trim())
        .filter((s) => s.length > 1 && s.length < 50);
    return parts.length >= 2 && parts.length <= 4 ? parts : [];
}
/** Splits "do A and then do B" when the halves need different agents. */
function splitCompound(goal) {
    const VERBS = '(?:research|search|find|look up|email|send|write|create|make|generate|save|open|go to|play|run|build|compare|summari[sz]e|draft|compose|apply|fill|put|turn|export|organi[sz]e|tabulate|chart|plot|book|reserve|buy|order|schedule|cancel|reply|post|share|translate|text|tell me|give me|list)';
    return goal
        .split(new RegExp(`(?:,?\\s+(?:and\\s+then|then|and\\s+also|and)|[.;,])\\s+(?=${VERBS}\\b)`, 'i'))
        .map((s) => s.trim())
        .filter((s) => s.length > 3);
}
function kindOf(part) {
    if ((0, agentEngine_1.isEmailWorkflowIntent)(part))
        return 'email';
    if ((0, agentEngine_1.isGameWorkflowIntent)(part))
        return 'game';
    if ((0, agentEngine_1.isJobWorkflowIntent)(part) || (0, agentEngine_1.isAssignmentWorkflowIntent)(part) || (0, agentEngine_1.isAccountLoginIntent)(part) || (0, agentEngine_1.extractOpenSiteIntent)(part))
        return 'browser';
    if (/^(?:please\s+|can you\s+|could you\s+)*(?:click|tap|press|type|fill|navigate|scroll|log ?in|sign ?(?:in|up)|select|choose|check ?out|buy|order|book|upload|download|add|remove|post|submit|subscribe|reply)\b/i.test(part) ||
        /\bon (?:this|the) (?:page|site|tab|form)\b/i.test(part))
        return (0, codeAgent_1.pickKind)(part) ? 'code' : 'browser';
    if (/^(?:please\s+)?(?:deep\s+)?(?:research|search|look up|find out|find|compare)\b/i.test(part) && !/\b(file|folder|script)\b/i.test(part))
        return 'research';
    if ((0, codeAgent_1.pickKind)(part))
        return 'code';
    return /^(?:what|who|when|where|why|how|which|is|are|was|were|does|do|did)\b/i.test(part) && !/\b(?:my|mine|our)\b/i.test(part) ? 'research' : 'browser';
}
const ON_PAGE = /\b(?:this|the current|the open|that) (?:[\w-]+ )?(?:page|video|article|tab|site|post|thread|listing|recipe|paper|job(?: posting)?)\b/i;
const MY_ACCOUNT = /\bmy (?:canvas|moodle|blackboard|brightspace|schoology|google classroom|classroom|gmail|e-?mail|inbox|google drive|drive|notion|calendar|portal|course(?:s| page)?|class notes|lecture notes|notes on|account)\b/i;
/**
 * Requests that point at something earlier ("make it better", "buy the cheapest one", "do the thing we talked about")
 * and cannot be understood on their own.
 */
function needsContext(goal) {
    const g = goal.trim().replace(/[.!?]+$/, '');
    if (g.split(/\s+/).length > 14)
        return false;
    return (/\b(?:the thing|what|that thing|the stuff|the idea) (?:we|i|you) (?:talked|spoke|discussed|chatted|said|mentioned|agreed)\b/i.test(g) ||
        /^(?:please\s+|can you\s+|could you\s+|now\s+|ok(?:ay)?,?\s+|and\s+)*(?:make|fix|improve|redo|change|shorten|expand|rewrite|tweak|polish|clean up|finish|send|share|buy|order|book|delete|remove|cancel|use|do|try|undo)\s+(?:it|that|them|those|these|the (?:same|thing|one|cheapest one|first one|second one|last one|other one|best one|formatting|wording|tone|layout|rest)|the (?:\w+ )?one)(?:\s+(?:on|from|at|in) (?:the )?[\w.-]+)?(?:\s+(?:again|better|shorter|longer|nicer|more \w+|less \w+|for me|instead|too|now|in \w+|but [\w\s',]{1,40}))*$/i.test(g) ||
        /^(?:the )?(?:first|second|third|last|cheapest|best|other) one(?: please)?$/i.test(g) ||
        /^(?:same (?:thing|as before|again)|like before|do (?:it|that) again|again)$/i.test(g));
}
/** The question to ask when nothing earlier explains the request. */
function clarifyingQuestion(goal) {
    const g = goal.trim().replace(/[.!?]+$/, '');
    const what = /\b(?:buy|order|book|cheapest|one)\b/i.test(g)
        ? 'which item or listing you mean (paste a link, or open the page first)'
        : /\b(?:talked|spoke|discussed|said|mentioned|agreed)\b/i.test(g)
            ? 'what that task was (I only remember this chat and what is saved in memory, and neither mentions it)'
            : 'what “it” is (open the page, attach the file, or paste the text)';
    return `I am not sure what “${g}” refers to, and I would rather ask than guess. Could you tell me ${what}?`;
}
/** "The cheapest one", "the second one": picked straight from the numbered list in the last reply, when there is one. */
function pickFromList(goal, reply) {
    const items = [...reply.matchAll(/(?:^|\n|\s)(\d{1,2})[.)]\s+([^\n]+?)(?=\s+\d{1,2}[.)]\s|\n|$)/g)].map((m) => ({ n: Number(m[1]), text: m[2].trim().replace(/[,;]\s*$/, '') }));
    if (items.length < 2)
        return null;
    const price = (t) => Number(t.match(/[$£€]\s?(\d[\d,]*(?:\.\d+)?)/)?.[1]?.replace(/,/g, '') ?? NaN);
    const g = goal.toLowerCase();
    const ord = ['first', 'second', 'third', 'fourth', 'fifth'].findIndex((w) => new RegExp(`\\b${w}\\b`).test(g));
    if (ord >= 0)
        return items.find((i) => i.n === ord + 1)?.text ?? null;
    if (/\blast\b/.test(g))
        return items[items.length - 1].text;
    const priced = items.filter((i) => !Number.isNaN(price(i.text)));
    if (priced.length >= 2 && /\b(cheapest|least expensive|lowest price|lowest-priced)\b/.test(g))
        return priced.reduce((a, b) => (price(b.text) < price(a.text) ? b : a)).text;
    if (priced.length >= 2 && /\b(most expensive|priciest|highest price)\b/.test(g))
        return priced.reduce((a, b) => (price(b.text) > price(a.text) ? b : a)).text;
    return null;
}
/** Turns a request that points back ("make it better") into a standalone one, or returns the question to ask instead. */
async function resolveReference(goal, history, settings, startUrl, signal) {
    // With a page open and no earlier chat, "this" and "the cheapest one" mean what is on the page.
    const onPage = Boolean(startUrl && /^https?:/i.test(startUrl)) && !/\b(?:talked|spoke|discussed|said|mentioned|agreed)\b/i.test(goal);
    const recent = history.slice(-6);
    if (!recent.length)
        return onPage ? { goal, question: '' } : { goal: '', question: clarifyingQuestion(goal) };
    const lastReply = [...recent].reverse().find((m) => m.role === 'assistant')?.content ?? '';
    const lastAsk = [...recent].reverse().find((m) => m.role === 'user')?.content ?? '';
    const picked = pickFromList(goal, lastReply);
    if (picked)
        return { goal: `${goal.replace(/\b(?:the )?(?:first|second|third|fourth|fifth|last|cheapest|least expensive|most expensive|priciest)(?: one)?\b/i, `“${picked}”`)} (from the earlier request: ${lastAsk.slice(0, 200)})`, question: '' };
    const r = await (0, modelRouter_1.askRoleJson)('planner', settings, [
        { role: 'system', content: 'The user\'s latest message points back at something earlier. Using only the conversation, rewrite it as one standalone request that names the thing, site, item and every limit. When the conversation has a list, a draft, a page or a result that the message can refer to, it is clear: "it" is the latest draft or result, "the cheapest" or "the second one" is that item in the list. Missing details such as how short or which colour are not a reason to ask: keep the wording and let the work choose a sensible default. Set clear to false and write one short question only when nothing in the conversation could be meant. Never invent names, addresses or items.' },
        { role: 'user', content: `CONVERSATION:\n${recent.map((m) => `${m.role.toUpperCase()}: ${m.content.slice(0, 700)}`).join('\n')}${onPage ? `\nOPEN PAGE: ${startUrl}` : ''}\n\nLATEST MESSAGE: ${goal}` },
    ], { type: 'object', properties: { request: { type: 'string', maxLength: 400 }, question: { type: 'string', maxLength: 200 }, clear: { type: 'boolean' } } }, { signal, maxTokens: 300, timeoutMs: 60_000 }).catch(() => null);
    if (r?.clear && r.request.trim().length > 8)
        return { goal: r.request.trim(), question: '' };
    const q = r?.question?.trim() ?? '';
    return onPage ? { goal, question: '' } : { goal: '', question: /\?$/.test(q) && q.length > 12 ? q : clarifyingQuestion(goal) };
}
/** True when the wording alone settles which agent fits. Everything else goes to the planner model. */
function isClear(goal) {
    if (/\b(my|mine|our)\b/i.test(goal) && kindOf(goal) === 'research')
        return false;
    return kindOf(goal) !== 'browser' || /^(?:please\s+|can you\s+|could you\s+)*(?:go to|open|visit|navigate|click|tap|press|type|fill|scroll|log ?in|sign ?(?:in|up)|select|add|remove|book|order|buy)\b/i.test(goal) || /\bon (?:this|the) (?:page|site|tab|form)\b/i.test(goal);
}
/** Deterministic plans for requests whose shape is clear; null means "ask the planner model". */
function heuristicPlan(goal, hasAttachment) {
    // Workflows that own the whole tab run as one agent, with an email of the result when one is asked for.
    if ((0, preflight_1.isWordPressIntent)(goal))
        return thenEmail([{ title: 'Update WordPress sites', agentType: 'browser', input: goal }], goal);
    if ((0, preflight_1.isDueWorkIntent)(goal))
        return thenEmail([{ title: 'Find and work on assignments', agentType: 'browser', input: goal }], goal);
    if ((0, homework_1.isHomeworkIntent)(goal))
        return [{ title: 'Work through homework', agentType: 'browser', input: goal }];
    if ((0, agentEngine_1.isJobWorkflowIntent)(goal) || (0, agentEngine_1.isAssignmentWorkflowIntent)(goal) || (0, agentEngine_1.isAccountLoginIntent)(goal)) {
        return [{ title: (0, agentEngine_1.isJobWorkflowIntent)(goal) ? 'Apply to jobs' : (0, agentEngine_1.isAssignmentWorkflowIntent)(goal) ? 'Complete assignment' : 'Sign in to accounts', agentType: 'browser', input: goal }];
    }
    if ((0, agentEngine_1.pureOpen)(goal))
        return [{ title: 'Open the site', agentType: 'browser', input: goal }];
    // "Go to X and do Y" is one piece of work in one place, unless it also involves mail or files.
    if (/^(?:please\s+|can you\s+|could you\s+)*(?:go to|open|visit|navigate to|log ?in to|sign ?in to)\b/i.test(goal) && !(0, agentEngine_1.isEmailWorkflowIntent)(goal) && !(0, agentEngine_1.isGameWorkflowIntent)(goal) && !(0, codeAgent_1.pickKind)(goal)) {
        return [{ title: 'Work in the browser', agentType: 'browser', input: goal }];
    }
    const parts = splitCompound(goal);
    if ((0, agentEngine_1.isPageQuestion)(goal) || (0, agentEngine_1.isPageQuestion)(parts[0] ?? '')) {
        // "Summarize this page and email it to Sam" / "translate this page and save it as a PDF": read first, then deliver.
        const rest = parts.slice(1).map((p) => ({ p, k: kindOf(p) }));
        if (rest.length && rest.every((r) => r.k === 'email' || r.k === 'code')) {
            const drafts = [{ title: 'Read this page', agentType: 'browser', input: parts[0] }];
            for (const r of rest)
                drafts.push({ title: titleFor(r.k, r.p), agentType: r.k, input: `${r.p}\n\n(Whole request: ${goal})`, after: [drafts.length - 1] });
            if (rest.some((r) => r.k === 'code'))
                drafts.push({ title: 'Check the files', agentType: 'verify', input: goal, after: drafts.map((d, i) => (d.agentType === 'code' ? i : -1)).filter((i) => i >= 0) });
            return drafts;
        }
        if ((0, agentEngine_1.isPageQuestion)(goal))
            return [{ title: 'Read this page', agentType: 'browser', input: goal }];
    }
    if (parts.length > 1 && parts.length <= 4) {
        const kinds = parts.map(kindOf);
        const distinct = new Set(kinds);
        if (distinct.size > 1 && kinds.includes('browser')) {
            // Site actions mixed with other work need real planning, unless it is all one visit.
            return (0, agentEngine_1.extractOpenSiteIntent)(goal) && distinct.size === 2 && kinds.includes('research')
                ? [{ title: 'Work in the browser', agentType: 'browser', input: goal }]
                : null;
        }
        if (distinct.size > 1) {
            const drafts = [];
            parts.forEach((part, i) => {
                const items = kinds[i] === 'research' ? comparisonItems(part) : [];
                const prevIdx = drafts.length ? lastLayer(drafts) : [];
                if (items.length)
                    drafts.push(...items.map((it) => ({ title: `Research ${it}`, agentType: 'research', input: `${it}: ${(0, researchAgent_1.stripQuestion)(part)}`, after: prevIdx })));
                else
                    drafts.push({ title: titleFor(kinds[i], part), agentType: kinds[i], input: part, after: prevIdx });
            });
            if (drafts.some((d) => d.agentType === 'code'))
                drafts.push({ title: 'Check the files', agentType: 'verify', input: goal, after: drafts.map((d, i) => (d.agentType === 'code' ? i : -1)).filter((i) => i >= 0) });
            return drafts;
        }
        if (distinct.size === 1 && kinds[0] === 'browser' && isClear(goal))
            return [{ title: 'Work in the browser', agentType: 'browser', input: goal }];
    }
    const kind = kindOf(goal);
    if (kind === 'research' && !isClear(goal) && !hasAttachment)
        return null;
    if (kind === 'email')
        return [{ title: 'Write and send email', agentType: 'email', input: goal }];
    if (kind === 'game')
        return [{ title: 'Play the game', agentType: 'game', input: goal }];
    if (hasAttachment && (kind !== 'browser' || !isClear(goal))) {
        return [
            { title: 'Work on the attached file', agentType: 'code', input: goal },
            { title: 'Check the result', agentType: 'verify', input: goal, after: [0] },
        ];
    }
    if (kind === 'research') {
        const items = comparisonItems(goal);
        if (items.length) {
            return [
                ...items.map((it) => ({ title: `Research ${it}`, agentType: 'research', input: `${it}: ${(0, researchAgent_1.stripQuestion)(goal)}` })),
                { title: 'Compare findings', agentType: 'write', input: goal, after: items.map((_, i) => i) },
            ];
        }
        return [{ title: 'Research the web', agentType: 'research', input: goal }];
    }
    if (kind === 'code') {
        // A file made from what is on the open page, or from the user's own accounts, needs that read first.
        const source = ON_PAGE.test(goal) ? 'Read this page' : MY_ACCOUNT.test(goal) ? 'Gather your material' : '';
        if (source) {
            return [
                { title: source, agentType: 'browser', input: `Collect the material this request needs and report it in full (do not change anything): ${goal}` },
                { title: titleFor('code', goal), agentType: 'code', input: goal, after: [0] },
                { title: 'Check the files', agentType: 'verify', input: goal, after: [1] },
            ];
        }
        const needsWeb = /\b(research|latest|current|news|look up|sources|cited|from the web|online)\b/i.test(goal);
        return [
            ...(needsWeb ? [{ title: 'Gather sources', agentType: 'research', input: goal }] : []),
            { title: titleFor('code', goal), agentType: 'code', input: goal, after: needsWeb ? [0] : [] },
            { title: 'Check the files', agentType: 'verify', input: goal, after: [needsWeb ? 1 : 0] },
        ];
    }
    return parts.length > 2 || !isClear(goal) ? null : [{ title: 'Work in the browser', agentType: 'browser', input: goal }];
}
/** "…, then email me a summary": the report goes out after the work, as its own step. */
function thenEmail(drafts, goal) {
    const parts = splitCompound(goal);
    const last = parts[parts.length - 1];
    return parts.length > 1 && (0, agentEngine_1.isEmailWorkflowIntent)(last) ? [...drafts, { title: 'Email the result', agentType: 'email', input: `${last}\n\n(Whole request: ${goal})`, after: [drafts.length - 1] }] : drafts;
}
function lastLayer(drafts) {
    const referenced = new Set(drafts.flatMap((d) => d.after ?? []));
    return drafts.map((_, i) => i).filter((i) => !referenced.has(i));
}
function titleFor(kind, part) {
    if (kind === 'code') {
        const k = (0, codeAgent_1.pickKind)(part);
        return k?.kind === 'script' ? 'Write and run code' : k?.kind === 'table' ? 'Build the spreadsheet' : k?.kind === 'html' ? 'Build the page' : 'Write the document';
    }
    return { research: 'Research the web', browser: 'Work in the browser', email: 'Write and send email', game: 'Play the game', tool: 'Use connected tools', write: 'Write the answer', verify: 'Check the result' }[kind];
}
/** Finished steps keep their results; the rest run again, knowing they may have been half done. */
function restart(plan) {
    return {
        ...plan,
        tasks: plan.tasks.map((t) => t.status === 'completed' ? t : { ...t, status: 'pending', output: undefined, progress: undefined, input: t.status === 'pending' || /This step was interrupted/.test(t.input) ? t.input : `${t.input}\n\nThis step was interrupted earlier. First check what is already done, and do not do it twice.` }),
    };
}
class ComputerOrchestrator {
    callbacks;
    background;
    engine;
    broker;
    plan = null;
    run = null;
    controllers = new Map();
    guidance = new Map();
    tabLock = Promise.resolve();
    history = [];
    currentBrowserTask = null;
    emitTimer = null;
    constructor(playwrightDir, callbacks, 
    /** Background runs have no one to ask: anything needing approval is refused and reported. */
    background = false) {
        this.callbacks = callbacks;
        this.background = background;
        this.broker = new agentContext_1.ApprovalBroker((req) => callbacks.onApprovalRequest(req), (waiting) => this.run && callbacks.onStatus(waiting ? 'awaiting_approval' : 'running'));
        this.engine = new agentEngine_1.AgentEngine(playwrightDir, {
            ...callbacks,
            // While a plan runs, only the orchestrator decides when the whole task is finished.
            onStatus: (status) => {
                if (!this.run)
                    callbacks.onStatus(status);
            },
            onLog: (entry) => this.forward(entry, this.currentBrowserTask),
            requestApproval: (req, signal) => this.askApproval(req, signal),
            onDeliverable: (item) => this.addDeliverable(item, this.currentBrowserTask),
        });
    }
    getCurrentPlan() {
        return this.plan;
    }
    isBusy() {
        return this.run !== null;
    }
    // --- Control ----------------------------------------------------------------
    steer(instruction, taskId) {
        const text = instruction?.trim();
        if (!text)
            return;
        const targets = (this.plan?.tasks ?? []).filter((t) => (taskId ? t.id === taskId : t.status === 'running'));
        for (const t of targets) {
            if (t.status !== 'running' && t.status !== 'pending')
                continue;
            const list = this.guidance.get(t.id) ?? [];
            list.push(text);
            this.guidance.set(t.id, list);
        }
        this.log('action', `Guidance${taskId && targets[0] ? ` for "${targets[0].title}"` : ''}: "${text}"`);
    }
    stopTask(taskId) {
        const task = this.plan?.tasks.find((t) => t.id === taskId);
        if (!task || (task.status !== 'running' && task.status !== 'pending'))
            return;
        if (task.status === 'pending')
            task.status = 'stopped';
        this.controllers.get(taskId)?.abort();
        this.emitPlan(true);
    }
    stop() {
        const active = this.run;
        if (!active)
            return;
        active.controller.abort();
        this.broker.rejectAll();
        for (const t of this.plan?.tasks ?? [])
            if (t.status === 'pending' || t.status === 'running')
                t.status = 'stopped';
        if (this.plan)
            this.plan.status = 'stopped';
        this.run = null;
        this.engine.clearVisuals();
        this.emitPlan(true);
        this.callbacks.onStatus('idle');
    }
    resolveApproval(response, id) {
        this.broker.resolve(response, id);
    }
    async dispose() {
        this.stop();
        await this.engine.dispose();
    }
    // --- Plumbing ---------------------------------------------------------------
    log(level, message) {
        this.callbacks.onLog({
            id: `${Date.now()}-${Math.random().toString(36).slice(2, 7)}`,
            timestamp: new Date().toLocaleTimeString([], { hour: '2-digit', minute: '2-digit', second: '2-digit' }),
            level,
            message,
        });
    }
    /** Sub-agent "success" is progress, not the final answer the chat should show. */
    forward(entry, taskId) {
        if (!this.run)
            return;
        const level = entry.level === 'success' || entry.level === 'error' ? 'info' : entry.level;
        this.callbacks.onLog({ ...entry, level });
        if (taskId)
            this.setProgress(taskId, entry.message.split('\n')[0].slice(0, 120));
    }
    setProgress(taskId, message) {
        const t = this.plan?.tasks.find((x) => x.id === taskId);
        if (!t)
            return;
        t.progress = message;
        this.emitPlan();
    }
    /** Coalesces bursts of updates so streaming output cannot make the UI stutter. */
    emitPlan(now = false) {
        const send = () => {
            if (this.emitTimer)
                clearTimeout(this.emitTimer);
            this.emitTimer = null;
            if (!this.plan)
                return;
            if (!this.background)
                void (0, taskStore_1.saveTask)(this.plan).catch(() => { });
            this.callbacks.onPlanUpdate?.(structuredClone(this.plan));
        };
        if (now) {
            send();
            const wc = this.engine.getTaskContents();
            if (wc && this.run && this.plan)
                void (0, agentVisuals_1.updateAgentPlan)(wc, this.plan.tasks.map((t) => ({ title: t.title, status: t.status })));
        }
        else if (!this.emitTimer)
            this.emitTimer = setTimeout(send, 120);
    }
    addDeliverable(item, taskId) {
        const t = this.plan?.tasks.find((x) => x.id === taskId);
        if (t)
            t.artifacts = [...(t.artifacts ?? []).filter((a) => a.filePath !== item.filePath), item];
        this.callbacks.onDeliverableCreated?.(item);
        this.emitPlan(true);
    }
    async askApproval(req, signal) {
        if (this.background) {
            if (this.run)
                this.run.needsApproval = true;
            return false;
        }
        return this.broker.request(req, signal);
    }
    takeGuidance(taskId) {
        const list = this.guidance.get(taskId) ?? [];
        this.guidance.delete(taskId);
        return list.join(' | ');
    }
    // --- Planning ---------------------------------------------------------------
    async planTask(goal, settings, hasAttachment = false, signal, context = '') {
        let drafts = null;
        const { tools } = await mcpClient_1.mcpManager.listTools().catch(() => ({ tools: [] }));
        if (tools.length && (0, codeAgent_1.matchesMcp)(goal, tools))
            drafts = [{ title: 'Use connected tools', agentType: 'tool', input: goal }];
        if (!drafts)
            drafts = heuristicPlan(goal, hasAttachment);
        if (!drafts) {
            try {
                const res = await (0, modelRouter_1.askRoleJson)('planner', settings, [
                    {
                        role: 'system',
                        content: exports.PLANNER_PROMPT,
                    },
                    { role: 'user', content: `${context ? `EARLIER IN THIS CHAT (for what "it", "that" or "the one" means):\n${context}\n\n` : ''}REQUEST: ${goal}` },
                ], PLAN_SCHEMA, { signal, maxTokens: 700 });
                drafts = res.steps.map((s, i) => ({
                    title: s.title,
                    agentType: s.agent,
                    input: s.instruction || goal,
                    after: s.after.filter((n) => Number.isInteger(n) && n >= 0 && n < i),
                }));
                if (drafts.some((d) => d.agentType === 'code')) {
                    drafts.push({ title: 'Check the files', agentType: 'verify', input: goal, after: drafts.map((d, i) => (d.agentType === 'code' ? i : -1)).filter((i) => i >= 0) });
                }
            }
            catch (err) {
                if (signal?.aborted)
                    throw err;
                drafts = [{ title: 'Work in the browser', agentType: 'browser', input: goal }];
            }
        }
        const planId = `plan-${Date.now()}-${Math.random().toString(36).slice(2, 5)}`;
        const ids = drafts.map((_, i) => `${planId}-${i + 1}`);
        return {
            id: planId,
            goal,
            status: 'planning',
            tasks: drafts.map((d, i) => ({
                id: ids[i],
                title: d.title,
                agentType: d.agentType,
                input: d.input,
                status: 'pending',
                dependsOn: (d.after ?? []).map((n) => ids[n]),
            })),
        };
    }
    // --- Execution --------------------------------------------------------------
    async executeGoal(prompt, startUrl, settings, opts = {}) {
        this.stop();
        const controller = new AbortController();
        const run = { controller, needsApproval: false };
        this.run = run;
        const { signal } = controller;
        this.plan = null;
        this.guidance.clear();
        this.callbacks.onPlanUpdate?.(null);
        this.callbacks.onStatus('running');
        if (opts.chatHistory)
            this.history = opts.chatHistory.slice(-20);
        const turbo = !this.background && opts.turboMode === true;
        const finish = (status, output, deliverables = []) => {
            const current = this.run === run;
            if (current) {
                this.run = null;
                this.engine.finishVisuals(status === 'completed');
                this.log(status === 'completed' ? 'success' : 'error', output);
                if (this.plan)
                    this.plan.status = status === 'completed' ? 'completed' : 'failed';
                this.emitPlan(true);
                this.history.push({ role: 'user', content: prompt }, { role: 'assistant', content: output.slice(0, 1500) });
                this.callbacks.onStatus(status === 'completed' ? 'completed' : 'error');
            }
            return { status: run.needsApproval && status !== 'completed' ? 'needs_approval' : signal.aborted ? 'stopped' : status, output, deliverables };
        };
        try {
            let goal = prompt.trim();
            if (!this.background && (0, memoryManager_1.isRememberOnly)(goal)) {
                const found = (0, memoryManager_1.extractMemories)(goal);
                if (!found.length)
                    return finish('failed', 'I did not save that because it looks like a secret. Use Passwords in Settings for credentials.');
                const saved = await memoryManager_1.memoryManager.learnFrom(goal);
                return finish('completed', `Saved to memory:\n${saved.map((m) => `- **${m.key}**: ${m.value}`).join('\n')}`);
            }
            const skill = this.background ? null : await (0, skills_1.skillCommand)(goal);
            if (skill)
                return finish('completed', skill);
            const schedule = this.background ? null : (0, scheduler_1.parseScheduleRequest)(goal);
            if (schedule) {
                const t = await scheduler_1.taskScheduler.scheduleTask({ ...schedule, targetUrl: /\b(this|current) (page|site|tab)\b/i.test(goal) ? startUrl : undefined });
                return finish('completed', `Scheduled **${t.name}**.\n\nNext run: ${new Date(t.nextRunAt).toLocaleString()}. You can change or cancel it in Settings, under Computer & Memory.`);
            }
            const resumed = opts.resume || (!this.background && /^(please )?resume[.!]?$/i.test(goal)) ? await (0, taskStore_1.unfinishedTask)() : null;
            if (opts.resume && !resumed)
                return finish('failed', 'There is no unfinished task to resume.');
            if (resumed)
                goal = resumed.goal;
            else if ((0, agentEngine_1.isFollowUpIntent)(goal)) {
                const previous = [...this.history].reverse().find((m) => m.role === 'user' && !(0, agentEngine_1.isFollowUpIntent)(m.content));
                if (previous) {
                    goal = previous.content;
                    this.log('info', `Continuing: "${goal.slice(0, 100)}"`);
                }
            }
            // "Help me complete them" right after a list of due work means that list.
            if (/^(?:please |yes,? |ok,? )*(?:help (?:me )?(?:to )?)?(?:complete|do|finish|start|draft) (?:them|these|those|all of them)\b/i.test(goal)) {
                const due = [...this.history].reverse().find((m) => m.role === 'user' && (0, preflight_1.isDueWorkIntent)(m.content));
                if (due)
                    goal = `${due.content} and help me complete them`;
            }
            // "Make it better", "buy the cheapest one": work out what "it" is from the chat, or ask instead of guessing.
            if (!resumed && needsContext(goal)) {
                const r = await resolveReference(goal, this.history, settings, startUrl, signal);
                if (signal.aborted)
                    return finish('stopped', 'Stopped.');
                if (r.goal) {
                    if (r.goal !== goal)
                        this.log('info', `Understood as: "${r.goal.slice(0, 160)}"`);
                    goal = r.goal;
                }
                else
                    return finish('completed', r.question);
            }
            await memoryManager_1.memoryManager.learnFrom(goal).catch(() => []);
            const memory = await memoryManager_1.memoryManager.getRelevantContext(goal, 6).catch(() => '');
            if (memory)
                this.log('info', `Using saved memory:\n${memory}`);
            // A direct reminder needs no agent at all.
            const reminder = goal.match(/^remind me (?:to |about |that )?([\s\S]+)$/i);
            if (reminder)
                return finish('completed', `**Reminder:** ${reminder[1]}`);
            if ((0, agentEngine_1.isPureGreetingOrHelp)(goal)) {
                const r = await this.engine.converse(goal, settings, signal);
                return finish('completed', r);
            }
            const context = this.history.slice(-4).map((m) => `${m.role.toUpperCase()}: ${m.content.slice(0, 400)}`).join('\n');
            const plan = resumed ? restart(resumed) : await this.planTask(goal, settings, Boolean(opts.attachedFilePath), signal, context);
            if (signal.aborted)
                return finish('stopped', 'Stopped.');
            // Ask for what is missing now, not halfway through.
            const agents = plan.tasks.map((t) => t.agentType);
            const fields = await (0, preflight_1.missingInfo)(goal, agents, { knownUrls: this.callbacks.knownUrls, currentUrl: startUrl, hasAttachment: Boolean(opts.attachedFilePath), settings, memory, signal });
            if (signal.aborted)
                return finish('stopped', 'Stopped.');
            if (fields.length && !resumed) {
                const res = await this.askApproval({ type: 'intake', actionSummary: 'Before I start, I need a few details. I will remember them for next time.', elementLabel: 'A few details first', currentUrl: startUrl ?? '', fields }, signal);
                if (signal.aborted)
                    return finish('stopped', 'Stopped.');
                if (!(0, agentContext_1.isApproved)(res))
                    return finish('failed', this.background ? `Needs details first: ${fields.map((f) => f.label).join(', ')}` : 'Cancelled before starting. Nothing was done.');
                const extra = await (0, preflight_1.saveAnswers)(fields, res.values ?? {});
                if (extra) {
                    for (const t of plan.tasks)
                        t.input += `\n\nDetails from the user:\n${extra}`;
                }
            }
            // Longer plans that act on the user's behalf are shown first, so a wrong one costs nothing.
            const acts = plan.tasks.some((t) => BROWSER_AGENTS.includes(t.agentType));
            if (!resumed && !turbo && !this.background && plan.tasks.length > 2 && acts) {
                const names = plan.tasks.map((t, i) => `${i + 1}. ${t.title}`);
                const res = await this.askApproval({ actionSummary: 'Here is my plan. Untick anything you do not want, then start.', elementLabel: 'Plan', currentUrl: startUrl ?? '', fields: [{ key: 'plan', label: 'Steps', type: 'checklist', options: names, hint: '', optional: false }] }, signal);
                if (signal.aborted)
                    return finish('stopped', 'Stopped.');
                if (!(0, agentContext_1.isApproved)(res))
                    return finish('failed', 'Cancelled before starting. Nothing was done.');
                const keep = res.values?.plan;
                if (keep) {
                    const gone = new Set(plan.tasks.filter((_, i) => !keep.includes(names[i])).map((t) => t.id));
                    plan.tasks = plan.tasks.filter((t) => !gone.has(t.id));
                    for (const t of plan.tasks)
                        t.dependsOn = t.dependsOn.filter((d) => !gone.has(d));
                    if (!plan.tasks.length)
                        return finish('failed', 'Every step was unticked, so there was nothing to do.');
                }
            }
            this.plan = plan;
            plan.status = 'running';
            this.emitPlan(true);
            if (plan.tasks.length > 1)
                this.log('info', `Plan: ${plan.tasks.map((t) => t.title).join(' → ')}`);
            await this.runGraph(plan, {
                settings,
                signal,
                startUrl,
                memory,
                // A resumed step may already have done part of its work: never skip the pauses.
                turbo: turbo && !resumed,
                attachments: [opts.attachedFilePath, profileManager_1.profileManager.getProfile().resumePath].filter((f) => Boolean(f)).slice(0, opts.attachedFilePath ? 1 : /\b(resume|cv|apply|application)\b/i.test(goal) ? 1 : 0),
            });
            if (signal.aborted)
                return finish('stopped', 'Stopped.');
            const deliverables = plan.tasks.flatMap((t) => t.artifacts ?? []);
            const { ok, output } = this.compose(plan);
            return finish(ok ? 'completed' : 'failed', output, deliverables);
        }
        catch (err) {
            const message = err instanceof Error ? err.message : String(err);
            return finish(signal.aborted ? 'stopped' : 'failed', signal.aborted ? 'Stopped.' : message);
        }
    }
    async runGraph(plan, env) {
        const running = new Map();
        const byId = new Map(plan.tasks.map((t) => [t.id, t]));
        for (;;) {
            if (env.signal.aborted)
                break;
            for (const task of plan.tasks) {
                if (task.status !== 'pending' || running.size >= MAX_PARALLEL)
                    continue;
                const deps = task.dependsOn.map((id) => byId.get(id));
                if (deps.some((d) => d.status === 'pending' || d.status === 'running'))
                    continue;
                // Writing from partial findings is useful; acting on a failed step is not.
                const good = deps.filter((d) => d.status === 'completed');
                const tolerant = task.agentType === 'write' || task.agentType === 'verify';
                if (deps.length && (tolerant ? good.length === 0 : good.length < deps.length)) {
                    task.status = 'skipped';
                    task.output = 'Skipped because an earlier step did not finish.';
                    this.emitPlan(true);
                    continue;
                }
                running.set(task.id, this.runTask(plan, task, good, env).finally(() => running.delete(task.id)));
            }
            if (!running.size) {
                if (!plan.tasks.some((t) => t.status === 'pending'))
                    break;
                // Everything left depends on something that can no longer run.
                const blocked = plan.tasks.filter((t) => t.status === 'pending' && t.dependsOn.some((id) => ['failed', 'skipped', 'stopped'].includes(byId.get(id).status)));
                if (!blocked.length)
                    continue;
                for (const t of blocked)
                    t.status = 'skipped';
                continue;
            }
            await Promise.race(running.values());
        }
        await Promise.allSettled(running.values());
    }
    async runTask(plan, task, deps, env) {
        const own = new AbortController();
        this.controllers.set(task.id, own);
        const signal = AbortSignal.any([env.signal, own.signal]);
        task.status = 'running';
        task.startedAt = Date.now();
        this.emitPlan(true);
        const notes = deps.map((d) => d.output ?? '').filter(Boolean).join('\n\n');
        const log = (level, message) => {
            if (!env.signal.aborted)
                this.log(level === 'success' || level === 'error' ? 'info' : level, plan.tasks.length > 1 ? `[${task.title}] ${message}` : message);
            this.setProgress(task.id, message.split('\n')[0].slice(0, 120));
        };
        const codeOptions = {
            settings: env.settings,
            signal,
            memory: env.memory,
            notes,
            attachments: env.attachments,
            turbo: env.turbo,
            log,
            progress: (m) => this.setProgress(task.id, m),
            takeGuidance: () => this.takeGuidance(task.id),
            approve: async (req) => (0, agentContext_1.isApproved)(await this.askApproval({ ...req, currentUrl: 'sandbox', subAgent: task.title }, signal)),
            onDeliverable: (item) => this.addDeliverable(item, task.id),
        };
        let result;
        try {
            if (signal.aborted)
                result = { status: 'stopped', output: 'Stopped.' };
            else if (BROWSER_AGENTS.includes(task.agentType))
                result = await this.withTab(task, signal, () => this.engine.runTask(task.input, {
                    kind: task.agentType,
                    startUrl: env.startUrl,
                    settings: env.settings,
                    signal,
                    turbo: env.turbo,
                    memory: env.memory,
                    notes,
                    attachments: env.attachments,
                    takeGuidance: () => this.takeGuidance(task.id),
                }));
            else if (task.agentType === 'research') {
                const r = await (0, researchAgent_1.runResearch)(task.input, { ...codeOptions, maxSources: plan.tasks.filter((t) => t.agentType === 'research').length > 1 ? 3 : 6 });
                result = { status: 'completed', output: r.output };
            }
            else if (task.agentType === 'code')
                result = await (0, codeAgent_1.runCodeAgent)(task.input, codeOptions);
            else if (task.agentType === 'tool')
                result = await (0, codeAgent_1.runToolAgent)(task.input, codeOptions);
            else if (task.agentType === 'write')
                result = await this.writeUp(task, deps, env.settings, signal);
            else
                result = await this.verify(plan);
        }
        catch (err) {
            result = signal.aborted
                ? { status: 'stopped', output: 'Stopped.' }
                : { status: 'failed', output: err instanceof Error ? err.message : String(err) };
        }
        this.controllers.delete(task.id);
        task.finishedAt = Date.now();
        task.output = result.output;
        task.progress = undefined;
        task.status = signal.aborted ? 'stopped' : result.status === 'completed' ? 'completed' : result.status === 'stopped' ? 'stopped' : 'failed';
        if (this.plan === plan && !env.signal.aborted)
            this.emitPlan(true);
    }
    /** Only one sub-agent drives the visible tab at a time. */
    async withTab(task, signal, fn) {
        const previous = this.tabLock;
        let release;
        this.tabLock = new Promise((r) => (release = r));
        await previous;
        if (signal.aborted) {
            release();
            return { status: 'stopped', output: 'Stopped.' };
        }
        this.currentBrowserTask = task.id;
        try {
            return await fn();
        }
        finally {
            this.currentBrowserTask = null;
            release();
        }
    }
    async writeUp(task, deps, settings, signal) {
        // Renumber each report's citations into one shared source list.
        const sources = [];
        const blocks = deps.map((d) => {
            const [body, list = ''] = (d.output ?? '').split(/\n## Sources\n/);
            const map = new Map();
            for (const m of list.matchAll(/^(\d+)\.\s+(.+)$/gm)) {
                let idx = sources.indexOf(m[2]);
                if (idx < 0)
                    idx = sources.push(m[2]) - 1;
                map.set(Number(m[1]), idx + 1);
            }
            return `### ${d.title}\n${body.replace(/\[(\d+)\](?!\()/g, (all, n) => (map.has(Number(n)) ? `[${map.get(Number(n))}]` : all))}`;
        });
        const text = await (0, modelRouter_1.askRole)('planner', settings, [
            { role: 'system', content: 'Combine the findings into one clear markdown answer to the request. For a comparison, include a markdown table. Keep the [n] citations. Use only these findings. Do not add a sources list.' },
            { role: 'user', content: `REQUEST: ${task.input}\n\nFINDINGS:\n${blocks.join('\n\n')}` },
        ], { signal, maxTokens: 1500, temperature: 0.1, timeoutMs: 240_000 });
        const missing = (this.plan?.tasks ?? []).filter((t) => task.dependsOn.includes(t.id) && t.status !== 'completed');
        const gap = missing.length ? `\n\n_Not included: ${missing.map((t) => t.title).join(', ')} (did not finish)._` : '';
        const list = sources.length ? `\n\n## Sources\n\n${sources.map((s, i) => `${i + 1}. ${s}`).join('\n')}` : '';
        return { status: 'completed', output: `${text.replace(/\n#+\s*(sources|references)\b[\s\S]*$/i, '').trim()}${gap}${list}` };
    }
    async verify(plan) {
        const items = plan.tasks.flatMap((t) => t.artifacts ?? []);
        if (!items.length)
            return { status: 'failed', output: 'No files were produced.' };
        const { ok, report } = await (0, codeAgent_1.verifyDeliverables)(items);
        return { status: ok ? 'completed' : 'failed', output: report.map((r) => `- ${r}`).join('\n') };
    }
    compose(plan) {
        const main = plan.tasks.filter((t) => t.agentType !== 'verify');
        const failed = main.filter((t) => t.status !== 'completed');
        const verify = plan.tasks.find((t) => t.agentType === 'verify');
        const check = verify?.output && verify.status !== 'skipped' ? `\n\n**Checked:**\n${verify.output}` : '';
        if (main.length === 1) {
            const ok = main[0].status === 'completed' && verify?.status !== 'failed';
            return { ok, output: `${main[0].output || 'Stopped.'}${check}` };
        }
        const referenced = new Set(main.flatMap((t) => t.dependsOn));
        const finals = main.filter((t) => !referenced.has(t.id) && t.status === 'completed');
        if (!failed.length) {
            // Show what leads to the answer once: the last steps, plus any research behind an action.
            const text = finals.some((t) => t.agentType === 'write' || t.agentType === 'code' || t.agentType === 'research')
                ? finals.map((t) => t.output).join('\n\n')
                : main.map((t) => t.output).join('\n\n');
            return { ok: verify?.status !== 'failed', output: `${text}${check}` };
        }
        const done = main.filter((t) => t.status === 'completed');
        return {
            ok: done.length > 0 && finals.some((t) => t.agentType === 'write'),
            output: [
                ...(finals.some((t) => t.agentType === 'write') ? finals.map((t) => t.output) : done.map((t) => `### ${t.title}\n${t.output}`)),
                ...failed.map((t) => `**${t.title}: ${t.status}.** ${t.output ?? ''}`),
            ].join('\n\n') + check,
        };
    }
    getTaskContents() {
        return this.engine.getTaskContents();
    }
}
exports.ComputerOrchestrator = ComputerOrchestrator;
