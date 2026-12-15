"use strict";
Object.defineProperty(exports, "__esModule", { value: true });
exports.AgentEngine = exports.COMMON_SITE_MAP = exports.LINKEDIN_GEO_IDS = void 0;
exports.isPageQuestion = isPageQuestion;
exports.isPureGreetingOrHelp = isPureGreetingOrHelp;
exports.isActionTaskIntent = isActionTaskIntent;
exports.isJobWorkflowIntent = isJobWorkflowIntent;
exports.isEmailWorkflowIntent = isEmailWorkflowIntent;
exports.isGameWorkflowIntent = isGameWorkflowIntent;
exports.isAssignmentWorkflowIntent = isAssignmentWorkflowIntent;
exports.parseJobWorkflowPrompt = parseJobWorkflowPrompt;
exports.buildLinkedInJobSearchUrl = buildLinkedInJobSearchUrl;
exports.extractTargetJobCount = extractTargetJobCount;
exports.extractJobKeyword = extractJobKeyword;
exports.isFollowUpIntent = isFollowUpIntent;
exports.isInformationalQuery = isInformationalQuery;
exports.isAccountLoginIntent = isAccountLoginIntent;
exports.resolveQueryTargetUrl = resolveQueryTargetUrl;
exports.pureOpen = pureOpen;
exports.resolveDirectUrl = resolveDirectUrl;
exports.sameSite = sameSite;
exports.extractOpenSiteIntent = extractOpenSiteIntent;
const playwright_1 = require("playwright");
const modelRouter_1 = require("./modelRouter");
const agentContext_1 = require("./agentContext");
const browserLoop_1 = require("./browserLoop");
const emailWorkflow_1 = require("./emailWorkflow");
const linkedinApply_1 = require("./linkedinApply");
const dueWork_1 = require("./dueWork");
const wordpress_1 = require("./wordpress");
const preflight_1 = require("./preflight");
const gameWorkflow_1 = require("./gameWorkflow");
const researchAgent_1 = require("./researchAgent");
const logins_1 = require("./logins");
const homework_1 = require("./homework");
const assignmentWorkflow_1 = require("./assignmentWorkflow");
const agentVisuals_1 = require("./agentVisuals");
/** Questions about what is already open in the tab. */
function isPageQuestion(text) {
    return (/\b(this|current|the open) (page|article|site|tab|post|document)\b/i.test(text) &&
        /\b(summari[sz]e|summary|explain|extract|list|what|who|when|key points|translate|read)\b/i.test(text) &&
        !/\b(click|fill|submit|send|log ?in|sign ?in|every (day|hour|morning))\b/i.test(text)) || /^extract the main structured data\b/i.test(text.trim());
}
function isPureGreetingOrHelp(text) {
    const trimmed = text.trim();
    const greetingPattern = /^(hello+|hi+|hey+|howdy|greetings|good\s+(morning|afternoon|evening)|sup|yo|hola|welcome)([\s!.,?]+(there|agent|assistant|browser|bot|everyone|all))?[\s!.,?]*$/i;
    const helpPattern = /^(who\s+are\s+you|what\s+can\s+you\s+do|what\s+are\s+you|help|capabilities|what\s+is\s+this|how\s+are\s+you(\s+doing)?|what\s+is\s+your\s+name|who\s+made\s+you)[\s!.,?]*$/i;
    return greetingPattern.test(trimmed) || helpPattern.test(trimmed);
}
function isActionTaskIntent(text) {
    const lower = text.toLowerCase().trim();
    return /\b(apply\s+(?:to|for)|fill\s*(?:out|in)?|submit|sign\s*up|register|checkout|place\s*order|buy|purchase|book|reserve|post\s+(?:a\s+)?(?:job|status|comment|message|tweet)|send\s+(?:a\s+)?(?:message|email|dm|application)|upload|download|click\s+on)\b/i.test(lower);
}
function isJobWorkflowIntent(prompt) {
    return (/\b(apply\s+(?:to|for)|find\s+(?:\d+\s+)?jobs?|submit\s+applications?|job\s+applications?)\b/i.test(prompt) ||
        (/\b(apply|application|applications)\b/i.test(prompt) &&
            /\b(jobs?|roles?|positions?|internships?)\b/i.test(prompt)));
}
/** Writing a new message to someone. Reading, searching or tidying the inbox is site work for the browser agent. */
function isEmailWorkflowIntent(prompt) {
    const lower = prompt.toLowerCase();
    const address = /[a-z0-9._%+-]+@[a-z0-9-]+(?:\.[a-z0-9-]+)*\.[a-z]{2,}/;
    const compose = /\b(?:send|compose|draft|write)\s+(?:me\s+|him\s+|her\s+|them\s+)?(?:an?\s+|the\s+|my\s+)?(?:short\s+|quick\s+|polite\s+|follow-?up\s+|thank[- ]you\s+)?e-?mail\b/.test(lower) ||
        new RegExp(`\\b(?:e-?mail|mail|send)\\b[^.?!]*${address.source}`).test(lower) ||
        /\be-?mail\s+(?:it|this|that|them|these|those|the\s+[\w-]+|a\s+[\w-]+|my\s+[\w-]+|him|her|me|everyone)\b[^.?!]*\bto\b/.test(lower) ||
        /^(?:please\s+|can you\s+|could you\s+)*e-?mail\s+(?!from\b|in\b|inbox\b|address\b|list\b|me\s+(?:when|if)\b)[\w@.-]+/.test(lower.trim());
    if (compose)
        return true;
    const reading = /\b(?:check|read|search|find|look (?:through|in|at)|go through|scan|sort|clean ?up|organi[sz]e|archive|label|unsubscribe|summari[sz]e|reply to|answer)\b[^.?!]*\b(?:e-?mails?|inbox|gmail|outlook|messages)\b/.test(lower) ||
        /\b(?:in|from|through) my (?:e-?mail|inbox|gmail|outlook)\b/.test(lower);
    return !reading && /\b(email|gmail|outlook)\b/.test(lower) && /\b(send|write|compose)\b/.test(lower);
}
function isGameWorkflowIntent(prompt) {
    const lower = prompt.toLowerCase();
    return (/\b(play\s+(?:a\s+)?game|play\s+2048|play\s+snake|play\s+pacman|play\s+canvas|play\s+the\s+game|play\s+tetris|game\s+loop)\b/i.test(lower) ||
        (/\b(play)\b/i.test(lower) && /\b(game|canvas|arcade|puzzle|2048|snake|flappy)\b/i.test(lower)));
}
function isAssignmentWorkflowIntent(prompt) {
    const lower = prompt.toLowerCase();
    return /\b(complete\s+(?:the\s+)?assignment|do\s+(?:my\s+)?assignment|finish\s+(?:the\s+)?assignment|answer\s+(?:the\s+)?questions|fill\s+(?:out\s+)?quiz|complete\s+(?:the\s+)?quiz|submit\s+assignment|homework)\b/i.test(lower);
}
exports.LINKEDIN_GEO_IDS = {
    canada: '101174742',
    'united states': '103644278',
    usa: '103644278',
    us: '103644278',
    uk: '102257491',
    'united kingdom': '102257491',
    germany: '101282230',
    india: '102713980',
    australia: '101452733',
    france: '105015875',
    toronto: '104876',
    'new york': '102571732',
    'san francisco': '90000084',
    vancouver: '103366113',
    montreal: '4863',
    remote: '92000000',
};
function parseJobWorkflowPrompt(prompt) {
    let targetCount = 5;
    const countMatch = prompt.match(/\b(?:apply\s+(?:to|for)|find|submit)\s+(\d+)\b/i) ||
        prompt.match(/\b(\d+)\s+(?:jobs?|roles?|positions?|internships?)\b/i) ||
        prompt.match(/\b(\d+)\b/);
    if (countMatch) {
        const n = parseInt(countMatch[1], 10);
        if (!isNaN(n) && n > 0)
            targetCount = Math.min(n, 20);
    }
    const isRemote = /\bremote\b/i.test(prompt);
    const isInternship = /\bintern(?:ship|ships)?\b/i.test(prompt);
    let location = '';
    let geoId = '';
    const locMatch = prompt.match(/\b(?:in|from|near|located in)\s+([a-zA-Z\s]+?)(?:\s+(?:or|and)\s+|\s+remote|$)/i);
    if (locMatch) {
        const rawLoc = locMatch[1].trim().toLowerCase();
        for (const [key, id] of Object.entries(exports.LINKEDIN_GEO_IDS)) {
            if (rawLoc.includes(key)) {
                location = key.charAt(0).toUpperCase() + key.slice(1);
                geoId = id;
                break;
            }
        }
        if (!location) {
            location = locMatch[1].trim();
        }
    }
    let cleaned = prompt
        // Remove site navigation prefixes: "open linkedin and", "search linkedin for", "go to indeed and", etc.
        .replace(/^(?:can you\s+|please\s+)?(?:open|go\s+to|navigate\s+to)\s+[a-z0-9.-]+\s+(?:and\s+)?/i, '')
        .replace(/^(?:can you\s+|please\s+)?(?:search\s+(?:for\s+)?|look\s+(?:up|for)\s+)?(?:linkedin|indeed|glassdoor|ziprecruiter)\s+(?:for\s+)?/i, '')
        .replace(/\b(?:on|in|at)\s+(?:linkedin|indeed|glassdoor|ziprecruiter)\b/gi, '')
        .replace(/^(?:can you\s+|please\s+)?(?:apply\s+(?:to|for)|find|submit|search\s+for)\s+(?:\d+\s+)?/i, '')
        .replace(/(?:\s+and\s+)?(?:apply\s+(?:to|for)|submit)\s+(?:\d+)?/i, '')
        .replace(/\b(?:in|from|near|located in)\s+[a-zA-Z\s]+(?:\s+(?:or|and)\s+remote)?/gi, '')
        .replace(/\b(?:or\s+)?remote(?:\s+from\s+[a-zA-Z\s]+)?/gi, '')
        .trim();
    // If "internships related to finance" or "jobs related to X" -> "finance internships"
    const relatedMatch = cleaned.match(/\b(?:internships?|jobs?|roles?|positions?)\s+related\s+to\s+([a-zA-Z\s]+)/i);
    if (relatedMatch) {
        cleaned = relatedMatch[1].trim() + (isInternship ? ' internships' : '');
    }
    cleaned = cleaned
        .replace(/\b(?:jobs?|roles?|positions?)\b\s*$/i, '')
        .replace(/\s{2,}/g, ' ')
        .trim();
    if (!cleaned || /^(jobs?|them|roles?|positions?)$/i.test(cleaned)) {
        cleaned = isInternship ? 'Internship' : 'Jobs';
    }
    return { targetCount, keywords: cleaned, location, geoId, isRemote, isInternship };
}
function buildLinkedInJobSearchUrl(params, includeRemoteFilter = true) {
    const q = new URLSearchParams();
    q.set('keywords', params.keywords);
    if (params.location) {
        q.set('location', params.location);
    }
    if (params.geoId) {
        q.set('geoId', params.geoId);
    }
    q.set('f_AL', 'true'); // Easy Apply
    if (params.isInternship) {
        q.set('f_E', '1'); // Internship
    }
    if (params.isRemote && includeRemoteFilter) {
        q.set('f_WT', '2'); // Remote
    }
    return `https://www.linkedin.com/jobs/search/?${q.toString()}`;
}
function extractTargetJobCount(prompt) {
    return parseJobWorkflowPrompt(prompt).targetCount;
}
function extractJobKeyword(prompt) {
    return parseJobWorkflowPrompt(prompt).keywords;
}
function isFollowUpIntent(prompt) {
    const lower = prompt.toLowerCase().trim();
    return (/^(continue|keep\s*going|go\s*ahead|proceed|resume|retry|try\s*again|yes|do\s*it|next|run\s*it|carry\s*on|start\s*again)$/i.test(lower) ||
        /^(please\s+)?(continue|keep\s*going|go\s*ahead|proceed|resume|retry|try\s*again)$/i.test(lower) ||
        /^(ok|okay|approve|confirm)\s*(?:continue|go\s*ahead|proceed)?$/i.test(lower));
}
function isInformationalQuery(text) {
    const trimmed = text.trim();
    if (trimmed.startsWith('http://') || trimmed.startsWith('https://'))
        return false;
    if (isActionTaskIntent(trimmed))
        return false;
    if (isJobWorkflowIntent(trimmed))
        return false;
    if (isFollowUpIntent(trimmed))
        return false;
    // If it explicitly asks about the current tab/page
    if (/\b(this page|current page|on page|summarize page|summarize this)\b/i.test(trimmed)) {
        return false;
    }
    // Exclude account login, credentials, and authentication workflows
    if (/\b(log\s*(?:in|into)|sign\s*(?:in|into)|login|signin|authenticate)\b/i.test(trimmed)) {
        return false;
    }
    // Exclude local browser control and data management workflows
    if (/\b(import|export|passwords?|credentials?|bookmarks?|settings|extensions|speed\s*test)\b/i.test(trimmed)) {
        return false;
    }
    return true;
}
function isAccountLoginIntent(prompt) {
    const lower = prompt.toLowerCase().trim();
    const hasLoginVerb = /\b(log\s*(?:in|into)|sign\s*(?:in|into)|login|signin|authenticate)\b/i.test(lower);
    const hasAccountTarget = /\b(accounts?|credentials?|passwords?|profiles?|edge|imported|saved|google|github|twitter|x|all)\b/i.test(lower);
    return hasLoginVerb && hasAccountTarget;
}
function resolveQueryTargetUrl(prompt, currentUrl) {
    const trimmed = prompt.trim();
    if (trimmed.startsWith('http://') || trimmed.startsWith('https://')) {
        return trimmed;
    }
    if (isFollowUpIntent(trimmed)) {
        return null;
    }
    // NBA / Sports queries
    const isNBA = /\b(nba|basketball|mvp|fantasy|player|standings|roster|team|scores|lakers|celtics|warriors|knicks)\b/i.test(trimmed);
    if (isNBA) {
        const cleanQuery = prompt
            .replace(/^(can you\s+|please\s+|search for\s+|look up\s+|check\s+)/i, '')
            .trim();
        return `https://www.bing.com/search?q=${encodeURIComponent('nba ' + cleanQuery)}`;
    }
    // Job search / application workflows — route directly to targeted search URL
    const isJobWorkflow = isJobWorkflowIntent(prompt);
    if (isJobWorkflow) {
        if (/\bindeed\b/i.test(trimmed)) {
            const p = parseJobWorkflowPrompt(prompt);
            return `https://www.indeed.com/jobs?q=${encodeURIComponent(p.keywords)}${p.location ? `&l=${encodeURIComponent(p.location)}` : ''}`;
        }
        const params = parseJobWorkflowPrompt(prompt);
        return buildLinkedInJobSearchUrl(params, params.isRemote);
    }
    // Stock / Financial market queries
    const isMarket = /\b(market|stock|stocks|nasdaq|dow|dow jones|s&p|sp500|crypto|bitcoin|ethereum|shares|investing|wall street)\b/i.test(trimmed);
    if (isMarket) {
        return 'https://finance.yahoo.com';
    }
    // Tech / Startup news
    const isTechNews = /\b(tech news|technology news|hacker news|ycombinator|startup news)\b/i.test(trimmed);
    if (isTechNews) {
        return 'https://news.ycombinator.com';
    }
    // Breaking / World news
    const isNews = /\b(breaking news|world news|top headlines)\b/i.test(trimmed);
    if (isNews) {
        return 'https://www.reuters.com';
    }
    // General questions or search queries (e.g. basketball, what is..., who is...)
    if (isInformationalQuery(prompt)) {
        const cleanQuery = prompt
            .replace(/^(can you\s+|please\s+|search for\s+|look up\s+|check\s+)/i, '')
            .trim();
        return `https://www.bing.com/search?q=${encodeURIComponent(cleanQuery)}`;
    }
    return null;
}
/** "open youtube" and nothing more. Anything longer is work to do, not a page to open. */
function pureOpen(prompt) {
    const open = extractOpenSiteIntent(prompt);
    if (!open || open.hasFollowUp)
        return null;
    const words = open.siteName.split(/\s+/);
    return words.length <= 3 && !/\b(and|then|to|my|see|check|find|update|make|for|with|next|previous|prior|last|first)\b/i.test(open.siteName) ? open : null;
}
exports.COMMON_SITE_MAP = {
    gmail: 'https://mail.google.com',
    google: 'https://www.google.com',
    youtube: 'https://www.youtube.com',
    github: 'https://github.com',
    reddit: 'https://www.reddit.com',
    twitter: 'https://x.com',
    x: 'https://x.com',
    netflix: 'https://www.netflix.com',
    amazon: 'https://www.amazon.com',
    facebook: 'https://www.facebook.com',
    instagram: 'https://www.instagram.com',
    linkedin: 'https://www.linkedin.com',
    whatsapp: 'https://web.whatsapp.com',
    discord: 'https://discord.com/app',
    twitch: 'https://www.twitch.tv',
    spotify: 'https://open.spotify.com',
    chatgpt: 'https://chatgpt.com',
    claude: 'https://claude.ai',
    perplexity: 'https://www.perplexity.ai',
    outlook: 'https://outlook.live.com',
    yahoo: 'https://www.yahoo.com',
    bing: 'https://www.bing.com',
    wikipedia: 'https://www.wikipedia.org',
};
function resolveDirectUrl(rawUrl) {
    try {
        if (rawUrl.includes('bing.com/ck/a')) {
            const u = new URL(rawUrl).searchParams.get('u');
            if (u && u.startsWith('a1')) {
                const decoded = Buffer.from(u.slice(2), 'base64').toString('utf8');
                if (decoded.startsWith('http'))
                    return decoded;
            }
        }
    }
    catch { }
    return rawUrl;
}
/** True when two hosts belong to the same registrable site ("mail.google.com" and "google.com"). */
function sameSite(a, b) {
    const n = (h) => h.toLowerCase().replace(/^www\./, '');
    const x = n(a);
    const y = n(b);
    return x === y || x.endsWith(`.${y}`) || y.endsWith(`.${x}`);
}
function extractOpenSiteIntent(prompt) {
    const trimmed = prompt.trim();
    const match = trimmed.match(/^(?:can you\s+|please\s+|could you\s+)?(?:open\s+up|open|go\s+to|navigate\s+to|visit|take\s+me\s+to|pull\s+up|launch)\s+(.+)$/i);
    if (!match)
        return null;
    let rest = match[1].trim().replace(/[.!?]+$/, '').trim();
    if (!rest)
        return null;
    const followUpMatch = rest.match(/^(.+?)\s+(?:and|then|to)\s+(?:search|find|check|summarize|look|get|apply|fill|log|sign|read|show|tell|extract|click|scroll)\b/i);
    const hasFollowUp = Boolean(followUpMatch);
    if (followUpMatch) {
        rest = followUpMatch[1].trim();
    }
    rest = rest
        .replace(/^(?:the\s+|for\s+example\s+|like\s+)/i, '')
        .replace(/\s+(?:official\s+)?(?:website|web\s*site|site|homepage|home\s*page|page)$/i, '')
        .trim();
    if (!rest || /^(this|current|that)\b/i.test(rest))
        return null;
    return { siteName: rest, hasFollowUp };
}
class AgentEngine {
    userDataDir;
    callbacks;
    context = null;
    liveViewTimer = null;
    turboMode = false;
    taskWc = null;
    lastResult = { status: 'failed', output: '' };
    taskSignal = new AbortController().signal;
    constructor(userDataDir, callbacks) {
        this.userDataDir = userDataDir;
        this.callbacks = callbacks;
    }
    log(level, message) {
        this.callbacks.onLog({
            id: `${Date.now()}-${Math.random().toString(36).slice(2, 7)}`,
            timestamp: new Date().toLocaleTimeString([], { hour: '2-digit', minute: '2-digit', second: '2-digit' }),
            level,
            message,
        });
    }
    getTaskContents() {
        return this.taskWc && !this.taskWc.isDestroyed() ? this.taskWc : null;
    }
    clearVisuals() {
        const wc = this.getTaskContents();
        if (wc)
            void (0, agentVisuals_1.clearAgentVisuals)(wc);
    }
    /** Shows the outcome briefly, then removes every overlay. */
    finishVisuals(success) {
        const wc = this.getTaskContents();
        if (!wc)
            return;
        this.taskWc = null;
        void (0, agentVisuals_1.updateAgentHUD)(wc, success ? 'Task completed' : 'Task ended', success ? 'Done' : 'Stopped');
        setTimeout(() => {
            // A newer task may already be using this tab.
            if (!wc.isDestroyed() && this.taskWc !== wc)
                void (0, agentVisuals_1.clearAgentVisuals)(wc);
        }, 2500);
    }
    setLiveView(enabled) {
        if (this.liveViewTimer)
            clearInterval(this.liveViewTimer);
        this.liveViewTimer = null;
        if (!enabled)
            return;
        let busy = false;
        this.liveViewTimer = setInterval(async () => {
            const wc = this.getTaskContents() ?? this.callbacks.getActiveWebContents?.();
            if (busy || !wc || wc.isDestroyed())
                return;
            busy = true;
            try {
                const img = await wc.capturePage();
                if (!img.isEmpty())
                    this.callbacks.onFrame(`data:image/jpeg;base64,${img.resize({ width: 640 }).toJPEG(55).toString('base64')}`);
            }
            catch {
                // Transient during navigation
            }
            finally {
                busy = false;
            }
        }, 700);
    }
    async openInteractiveLogin(url) {
        if (this.context) {
            await this.context.close().catch(() => { });
            this.context = null;
        }
        this.log('info', 'Opening interactive Chromium window for persistent login...');
        this.context = await playwright_1.chromium.launchPersistentContext(this.userDataDir, {
            headless: false,
            viewport: { width: 1280, height: 840 },
        });
        const pages = this.context.pages();
        const loginPage = pages.length > 0 ? pages[0] : await this.context.newPage();
        await loginPage.goto(url || 'https://www.linkedin.com/login', { waitUntil: 'domcontentloaded' }).catch(() => { });
        this.context.on('close', () => {
            this.context = null;
            this.log('success', 'Interactive login window closed. Session cookies saved.');
        });
    }
    requestApproval(req) {
        return this.callbacks.requestApproval(req, this.taskSignal);
    }
    async dispose() {
        this.setLiveView(false);
        await this.context?.close().catch(() => { });
        this.context = null;
    }
    async converse(prompt, settings, signal) {
        const trimmed = prompt.trim();
        const isHelp = /^(who\s+are\s+you|what\s+can\s+you\s+do|what\s+are\s+you|help|capabilities|what\s+is\s+this)[\s!.,?]*$/i.test(trimmed);
        let response = '';
        try {
            const systemPrompt = `You are a helpful, intelligent desktop AI browser assistant.
The user is sending a greeting or conversational message.
Respond directly and warmly to the user in 1-2 friendly sentences explaining that you are ready to help them browse the web, search for information, fill out forms, or automate browser tasks.
Respond with ONLY a JSON object:
{"response": "Your friendly reply here"}`;
            const raw = await (0, modelRouter_1.callModelChat)({
                baseUrl: settings.baseUrl,
                apiKey: settings.apiKey,
                model: settings.model,
                temperature: 0.3,
            }, [
                { role: 'system', content: systemPrompt },
                { role: 'user', content: trimmed },
            ], {
                jsonSchema: { type: 'object', properties: { response: { type: 'string', maxLength: 400 } } },
                maxTokens: 180,
                signal,
                timeoutMs: 30_000,
            });
            response = ((0, modelRouter_1.extractJson)(raw).response || '').trim();
        }
        catch {
            // Fallback if model call fails or takes too long
        }
        if (!response) {
            if (isHelp) {
                response =
                    "I am Tabhaus, your private AI agent. I work entirely on this computer: I can research the web, operate websites, write and run code, create documents and spreadsheets, remember things, and run tasks on a schedule. What would you like me to do?";
            }
            else {
                response =
                    "Hello! I am your AI browser assistant. I'm ready to help you search the web, visit websites, fill out forms, research topics, or automate browser tasks. What would you like to do?";
            }
        }
        return response;
    }
    async waitForWebContentsLoad(wc, timeoutMs = 12000) {
        if (!wc || wc.isDestroyed())
            return;
        // Allow navigation to initiate
        await new Promise((r) => setTimeout(r, 350));
        if (wc.isDestroyed() || !wc.isLoading())
            return;
        await new Promise((resolve) => {
            let settled = false;
            const done = () => {
                if (settled)
                    return;
                settled = true;
                clearTimeout(timer);
                wc.removeListener('did-stop-loading', onStop);
                wc.removeListener('did-fail-load', onStop);
                setTimeout(resolve, 200);
            };
            const onStop = () => done();
            const timer = setTimeout(done, timeoutMs);
            wc.once('did-stop-loading', onStop);
            wc.once('did-fail-load', onStop);
        });
    }
    async executeAutonomousLogin(wc, username, password) {
        try {
            const injected = await (0, agentVisuals_1.safeExecute)(wc, `
        (async () => {
          const sleep = (ms) => new Promise(r => setTimeout(r, ms));
          const triggerEvents = (el) => {
            el.dispatchEvent(new Event('input', { bubbles: true, cancelable: true }));
            el.dispatchEvent(new Event('change', { bubbles: true, cancelable: true }));
            el.dispatchEvent(new KeyboardEvent('keyup', { bubbles: true, cancelable: true, key: 'Enter' }));
          };
          const setNativeVal = (el, val) => {
            const proto = el instanceof HTMLInputElement ? HTMLInputElement.prototype : HTMLTextAreaElement.prototype;
            const desc = Object.getOwnPropertyDescriptor(proto, 'value');
            if (desc && desc.set) {
              desc.set.call(el, val);
            } else {
              el.value = val;
            }
            triggerEvents(el);
          };

          // Step 1: Detect username / email input
          const inputs = Array.from(document.querySelectorAll('input:not([type="hidden"]):not([disabled])'));
          const userInput = inputs.find(el => {
            const type = (el.type || 'text').toLowerCase();
            const name = (el.name || '').toLowerCase();
            const id = (el.id || '').toLowerCase();
            const placeholder = (el.placeholder || '').toLowerCase();
            const autocomplete = (el.autocomplete || '').toLowerCase();
            const aria = (el.getAttribute('aria-label') || '').toLowerCase();
            return (
              type === 'email' ||
              autocomplete.includes('username') ||
              autocomplete.includes('email') ||
              /(user|email|login|identifier|account|phone)/i.test(name) ||
              /(user|email|login|identifier|account|phone)/i.test(id) ||
              /(user|email|login|identifier|account|phone)/i.test(placeholder) ||
              /(user|email|login|identifier|account|phone)/i.test(aria)
            );
          }) || inputs.find(el => el.type === 'text' || !el.type);

          if (userInput) {
            userInput.focus();
            setNativeVal(userInput, ${JSON.stringify(username)});
            await sleep(250);
          }

          // Step 2: Detect password input
          let passInput = inputs.find(el => (el.type || '').toLowerCase() === 'password');
          if (passInput) {
            passInput.focus();
            setNativeVal(passInput, ${JSON.stringify(password)});
            await sleep(250);
          }

          // Step 3: Find submit / next button
          const buttons = Array.from(document.querySelectorAll('button, input[type="submit"], [role="button"]'));
          const nextBtn = buttons.find(el => {
            const text = (el.innerText || el.value || el.getAttribute('aria-label') || '').trim().toLowerCase();
            return (
              /^(next|sign in|log in|continue|submit|login|signin)$/i.test(text) ||
              /(sign in|log in|continue|next)/i.test(text)
            );
          });

          if (nextBtn && nextBtn.getBoundingClientRect().width > 0) {
            nextBtn.click();
            return true;
          } else if (passInput) {
            passInput.form?.submit();
            return true;
          } else if (userInput) {
            userInput.form?.submit();
            return true;
          }
          return Boolean(userInput || passInput);
        })()`, 6000);
            return Boolean(injected);
        }
        catch {
            return false;
        }
    }
    async handleAccountBatchLogin(prompt, settings, signal) {
        this.log('info', 'Analyzing imported credentials for automated account login...');
        const creds = (await this.callbacks.getImportedCredentials?.()) || [];
        if (!creds || creds.length === 0) {
            this.report('failed', 'No imported accounts found. Import your credentials first from the Edge import tool.');
            return;
        }
        // Group credentials by service/domain
        const serviceMap = new Map();
        for (const c of creds) {
            if (!c.username || !c.password)
                continue;
            let domain = '';
            try {
                if (c.url && (c.url.startsWith('http://') || c.url.startsWith('https://'))) {
                    domain = new URL(c.url).hostname.replace(/^www\./i, '').toLowerCase();
                }
                else if (c.name) {
                    domain = c.name.replace(/^www\./i, '').toLowerCase();
                }
            }
            catch {
                domain = c.name || 'unknown';
            }
            if (!domain)
                continue;
            if (!serviceMap.has(domain))
                serviceMap.set(domain, []);
            serviceMap.get(domain).push(c);
        }
        if (serviceMap.size === 0) {
            this.report('failed', 'No saved logins with both a username and a password were found.');
            return;
        }
        // Build flat list of all candidate accounts
        const accountItems = [];
        const credAccountMap = new Map();
        for (const [domain, credList] of serviceMap.entries()) {
            for (const c of credList) {
                accountItems.push({
                    id: c.id,
                    service: domain,
                    domain,
                    username: c.username,
                    url: c.url,
                });
                credAccountMap.set(c.id, c);
            }
        }
        // SECURITY CONFIRMATION & SELECTION ("some of them i dont want so make it that u can approve each one")
        let chosenAccounts = accountItems;
        let isSequentialMode = false;
        if (this.turboMode) {
            this.log('info', `⚡ Turbo Mode is ACTIVE: Autonomous permission bypass enabled. Logging into all ${accountItems.length} imported accounts without pauses.`);
        }
        else {
            this.log('warn', `Security confirmation required: Choose which accounts to log into (${accountItems.length} accounts found).`);
            const userApproval = await this.requestApproval({
                actionSummary: `Select the imported accounts you want the Agent to log into in the separate window (uncheck any you don't want):`,
                elementLabel: 'Grant Access to Selected Credentials',
                currentUrl: 'local://passwords',
                type: 'account_batch',
                accounts: accountItems,
                totalAccounts: accountItems.length,
            });
            if (!(0, agentContext_1.isApproved)(userApproval) || signal.aborted) {
                this.report('cancelled', 'You declined access to your saved logins, so nothing was signed in.');
                return;
            }
            // Determine target accounts based on user selection
            if (typeof userApproval === 'object' && Array.isArray(userApproval.selectedAccountIds)) {
                const selectedSet = new Set(userApproval.selectedAccountIds);
                chosenAccounts = accountItems.filter((a) => selectedSet.has(a.id));
            }
            if (chosenAccounts.length === 0) {
                this.report('cancelled', 'No accounts were selected.');
                return;
            }
            isSequentialMode =
                typeof userApproval === 'object' && userApproval.mode === 'sequential';
        }
        this.log('success', `User approved ${chosenAccounts.length} account(s) for login${isSequentialMode ? ' (step-by-step approval mode)' : ''}. Initializing dedicated separate Agent Workspace window...`);
        // SEPARATE WINDOW EXECUTION
        const agentWc = await this.callbacks.getAgentWebContents?.();
        if (!agentWc || agentWc.isDestroyed()) {
            this.report('failed', 'Could not open the agent window.');
            return;
        }
        this.log('action', `Running autonomous login in separate window for ${chosenAccounts.length} account(s)...`);
        let successfulLogins = 0;
        for (let i = 0; i < chosenAccounts.length; i++) {
            if (signal.aborted || agentWc.isDestroyed())
                break;
            const acc = chosenAccounts[i];
            const cred = credAccountMap.get(acc.id);
            if (!cred)
                continue;
            let loginUrl = cred.url;
            if (!loginUrl || !loginUrl.startsWith('http')) {
                loginUrl = `https://${acc.domain}`;
            }
            if (sameSite(acc.domain, 'google.com')) {
                loginUrl =
                    'https://accounts.google.com/signin/v2/identifier?continue=https%3A%2F%2Fmyaccount.google.com%2F';
            }
            else if (sameSite(acc.domain, 'twitter.com') || sameSite(acc.domain, 'x.com')) {
                loginUrl = 'https://x.com/i/flow/login';
            }
            else if (sameSite(acc.domain, 'github.com')) {
                loginUrl = 'https://github.com/login';
            }
            else if (sameSite(acc.domain, 'firefox.com')) {
                loginUrl = 'https://accounts.firefox.com/';
            }
            // If sequential mode was selected, ask user to approve each one individually (unless Turbo Mode is enabled)
            if (isSequentialMode && !this.turboMode) {
                this.log('warn', `Waiting for approval for account ${i + 1} of ${chosenAccounts.length}: ${acc.domain} (${acc.username})`);
                const stepDecision = await this.requestApproval({
                    actionSummary: `Account ${i + 1} of ${chosenAccounts.length}: Do you want to sign into ${acc.domain} as "${acc.username}"?`,
                    elementLabel: `Sign into ${acc.domain} (${acc.username})`,
                    currentUrl: loginUrl,
                    type: 'account_single',
                    currentAccountIndex: i + 1,
                    totalAccounts: chosenAccounts.length,
                    accounts: [acc],
                });
                if (stepDecision && typeof stepDecision === 'object' && stepDecision.mode === 'skip') {
                    this.log('info', `Skipped ${acc.domain} (${acc.username}).`);
                    continue;
                }
                if (!(0, agentContext_1.isApproved)(stepDecision)) {
                    this.log('warn', 'Sign-in stopped by user.');
                    break;
                }
            }
            this.log('action', `[Separate Window] Navigating to ${acc.domain} for "${cred.username}"...`);
            try {
                await agentWc.loadURL(loginUrl);
                await this.waitForWebContentsLoad(agentWc, 10000);
                // Never type a password into a site it does not belong to, or over plain HTTP.
                const landed = new URL(agentWc.getURL());
                if (landed.protocol !== 'https:' || !sameSite(landed.hostname, new URL(loginUrl).hostname)) {
                    this.log('warn', `Skipped ${acc.domain}: it redirected to ${landed.hostname}.`);
                    continue;
                }
                this.log('action', `[Separate Window] Injecting credentials for ${cred.username}...`);
                const filled = await this.executeAutonomousLogin(agentWc, cred.username, cred.password);
                if (sameSite(acc.domain, 'google.com')) {
                    await this.waitForWebContentsLoad(agentWc, 5000);
                    await new Promise((r) => setTimeout(r, 1200));
                    await (0, agentVisuals_1.safeExecute)(agentWc, `(() => {
              const pwdInput = document.querySelector('input[type="password"]');
              if (pwdInput) {
                const proto = HTMLInputElement.prototype;
                const desc = Object.getOwnPropertyDescriptor(proto, 'value');
                if (desc && desc.set) desc.set.call(pwdInput, ${JSON.stringify(cred.password)});
                pwdInput.dispatchEvent(new Event('input', { bubbles: true }));
                pwdInput.dispatchEvent(new Event('change', { bubbles: true }));
                const nextBtn = document.querySelector('#passwordNext, button[type="button"]');
                if (nextBtn) nextBtn.click();
              }
            })()`, 3000);
                }
                if (filled) {
                    successfulLogins++;
                    this.log('success', `[Separate Window] Sign-in submitted for ${cred.username} on ${acc.domain}.`);
                }
                else {
                    this.log('info', `[Separate Window] Loaded ${acc.domain}. Ready for user verification.`);
                }
            }
            catch (err) {
                this.log('warn', `Notice while processing ${acc.domain}: ${err?.message || err}`);
            }
            await new Promise((r) => setTimeout(r, 1500));
        }
        this.report(signal.aborted ? 'stopped' : 'completed', `Submitted sign-in for ${successfulLogins} of ${chosenAccounts.length} account(s). Some sites may still ask for a code or a human check in the agent window.`);
    }
    async openTab(url) {
        const wc = this.getTaskContents();
        if (!wc)
            return;
        this.callbacks.onOpenUrl?.(url);
        await this.waitForWebContentsLoad(wc, 15000);
    }
    buildContext(wc, prompt, o) {
        return {
            wc,
            prompt,
            settings: o.settings,
            signal: o.signal,
            turbo: o.turbo,
            memory: o.memory,
            notes: o.notes,
            attachments: o.attachments,
            fresh: !o.startUrl || o.startUrl.startsWith('agent://'),
            log: (level, message) => this.log(level, message),
            navigate: (url) => this.openTab(url),
            waitForLoad: (ms) => this.waitForWebContentsLoad(wc, ms),
            approve: async (req, opts) => {
                if (o.turbo && !opts?.force) {
                    this.log('action', `[Turbo Mode] Proceeding without pausing: ${req.elementLabel}`);
                    return true;
                }
                return (0, agentContext_1.isApproved)(await this.requestApproval({ ...req, currentUrl: wc.getURL() }));
            },
            ask: (req) => this.requestApproval({ ...req, type: 'intake', currentUrl: wc.getURL() }),
            // The saved login for the site on screen, if any; used only after the person approves.
            savedAccount: async () => {
                if (this.callbacks.savedAccount)
                    return (await this.callbacks.savedAccount(wc)) ?? null;
                return (0, logins_1.preferred)((0, logins_1.credentialsFor)(wc.getURL(), (await this.callbacks.getImportedCredentials?.()) ?? []))?.username ?? null;
            },
            signInSaved: async () => {
                if (this.callbacks.signInSaved)
                    return Boolean(await this.callbacks.signInSaved(wc));
                const c = (0, logins_1.preferred)((0, logins_1.credentialsFor)(wc.getURL(), (await this.callbacks.getImportedCredentials?.()) ?? []));
                return c ? this.executeAutonomousLogin(wc, c.username, c.password) : false;
            },
            signIn: async (url) => {
                const host = new URL(url).hostname;
                const here = new URL(wc.getURL());
                const local = /^(localhost|127\.0\.0\.1)$/.test(host);
                if (here.hostname !== host || (here.protocol !== 'https:' && !local))
                    return false;
                const creds = (await this.callbacks.getImportedCredentials?.()) || [];
                const cred = creds.find((c) => {
                    try {
                        return new URL(c.url).hostname.replace(/^www\./, '') === host.replace(/^www\./, '') && c.username && c.password;
                    }
                    catch {
                        return false;
                    }
                });
                return cred ? this.executeAutonomousLogin(wc, cred.username, cred.password) : false;
            },
            takeGuidance: o.takeGuidance,
            onDeliverable: (item) => this.callbacks.onDeliverable?.(item),
        };
    }
    /** Runs one browser sub-task in the task's tab and reports what actually happened. */
    async runTask(prompt, o) {
        this.turboMode = o.turbo;
        this.taskSignal = o.signal;
        let wc = this.callbacks.getActiveWebContents?.() ?? null;
        if (!wc || wc.isDestroyed())
            wc = (await this.callbacks.getAgentWebContents?.()) ?? null;
        if (!wc || wc.isDestroyed())
            return { status: 'failed', output: 'There is no browser tab to work in.' };
        this.taskWc = wc;
        const detach = (0, agentVisuals_1.keepVisualsAlive)(wc);
        const ctx = this.buildContext(wc, prompt, o);
        try {
            await (0, agentVisuals_1.updateAgentHUD)(wc, 'Starting', '');
            const result = await this.dispatch(ctx, o);
            return o.signal.aborted ? { status: 'stopped', output: result.output || 'Stopped.' } : result;
        }
        catch (err) {
            if (o.signal.aborted)
                return { status: 'stopped', output: 'Stopped.' };
            throw err;
        }
        finally {
            detach();
            if (o.signal.aborted && !wc.isDestroyed())
                await (0, agentVisuals_1.clearAgentVisuals)(wc);
        }
    }
    async dispatch(ctx, o) {
        const { wc, prompt } = ctx;
        if (o.kind === 'email')
            return (0, emailWorkflow_1.runEmailWorkflow)(ctx);
        if (o.kind === 'game')
            return (0, gameWorkflow_1.runGameWorkflow)(ctx);
        if ((0, preflight_1.isWordPressIntent)(prompt))
            return (0, wordpress_1.runWordPressUpdates)(ctx);
        if ((0, preflight_1.isDueWorkIntent)(prompt))
            return (0, dueWork_1.runDueWork)(ctx);
        if ((0, homework_1.isHomeworkIntent)(prompt) || ((0, homework_1.onHomeworkPage)(wc.getURL()) && /\b(questions?|problems?|answers?|solve|do|help|check|next|submit|fill|finish|complete|homework|hw)\b/i.test(prompt)))
            return (0, homework_1.runHomework)(ctx);
        if (isAssignmentWorkflowIntent(prompt))
            return (0, assignmentWorkflow_1.runAssignmentWorkflow)(ctx);
        if (isPageQuestion(prompt))
            return (0, browserLoop_1.answerFromPage)(ctx);
        if (isAccountLoginIntent(prompt))
            return this.capture(() => this.handleAccountBatchLogin(prompt, o.settings, o.signal));
        if (isJobWorkflowIntent(prompt))
            return (0, linkedinApply_1.runLinkedInApply)(ctx);
        const open = pureOpen(prompt);
        if (open) {
            const url = await this.resolveSite(open.siteName, o.settings, o.signal);
            if (o.signal.aborted)
                return { status: 'stopped', output: 'Stopped.' };
            if (!url)
                return { status: 'failed', output: `Could not work out which site "${open.siteName}" is.` };
            this.log('action', `Opening ${url}`);
            await this.openTab(url);
            return { status: 'completed', output: `Opened [${open.siteName}](${url}).` };
        }
        else {
            const direct = prompt.match(/https?:\/\/[^\s"'<>]+/)?.[0];
            if (direct && wc.getURL() !== direct)
                await this.openTab(direct);
        }
        return (0, browserLoop_1.runBrowserLoop)(ctx);
    }
    /** Adapts the older workflows, which report through log and status, to a result value. */
    async capture(fn) {
        this.lastResult = { status: 'completed', output: '' };
        await fn();
        return this.lastResult.output ? this.lastResult : { status: 'failed', output: 'Finished without doing anything.' };
    }
    report(status, output) {
        this.lastResult = { status, output };
    }
    async resolveSite(site, settings, signal) {
        const key = site.trim().toLowerCase();
        if (exports.COMMON_SITE_MAP[key])
            return exports.COMMON_SITE_MAP[key];
        if (/^https?:\/\//i.test(site))
            return site;
        if (/^(localhost|127\.0\.0\.1)(:\d+)?(\/|$)/i.test(site))
            return `http://${site}`;
        if (/^[a-z0-9.-]+\.[a-z]{2,}(\/.*)?$/i.test(site))
            return `https://${site}`;
        let candidates = [];
        try {
            candidates = (await (0, researchAgent_1.webSearch)(`${site} official website`, signal)).slice(0, 8);
        }
        catch {
            if (signal.aborted)
                return null;
        }
        const clean = key.replace(/[^a-z0-9]/g, '');
        const scored = candidates
            .map((c, i) => {
            const u = new URL(c.url);
            const base = u.hostname.replace(/^www\./, '').split('.')[0];
            return { url: u.origin, score: (base === clean ? 100 : clean && base.includes(clean) ? 50 : 0) + (u.pathname === '/' ? 20 : 0) - i };
        })
            .sort((a, b) => b.score - a.score);
        if (scored[0]?.score >= 45)
            return scored[0].url;
        try {
            const parsed = (0, modelRouter_1.extractJson)(await (0, modelRouter_1.callModelChat)({ ...settings, temperature: 0.1 }, [
                { role: 'system', content: 'Return the official homepage URL for the website the user means, correcting typos. Use "" if unsure.' },
                { role: 'user', content: `Website: "${site}"\nSearch results:\n${candidates.map((c) => `${c.title} - ${c.url}`).join('\n')}` },
            ], { jsonSchema: { type: 'object', properties: { url: { type: 'string', maxLength: 120 } } }, maxTokens: 80, signal, timeoutMs: 25_000 }));
            if (parsed.url && /^https?:\/\//i.test(parsed.url))
                return new URL(parsed.url).origin;
        }
        catch {
            if (signal.aborted)
                return null;
        }
        return scored[0]?.url ?? null;
    }
}
exports.AgentEngine = AgentEngine;
