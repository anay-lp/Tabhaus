"use strict";
var __importDefault = (this && this.__importDefault) || function (mod) {
    return (mod && mod.__esModule) ? mod : { "default": mod };
};
Object.defineProperty(exports, "__esModule", { value: true });
exports.isDueWorkIntent = exports.isWordPressIntent = void 0;
exports.findPortals = findPortals;
exports.missingInfo = missingInfo;
exports.saveAnswers = saveAnswers;
exports.documentText = documentText;
exports.pdfText = pdfText;
exports.readResume = readResume;
const node_child_process_1 = require("node:child_process");
const node_util_1 = require("node:util");
const promises_1 = __importDefault(require("node:fs/promises"));
const node_path_1 = __importDefault(require("node:path"));
const node_url_1 = require("node:url");
const homework_1 = require("./homework");
const agentEngine_1 = require("./agentEngine");
const dueWork_1 = require("./dueWork");
const emailWorkflow_1 = require("./emailWorkflow");
const memoryManager_1 = require("./memoryManager");
const modelRouter_1 = require("./modelRouter");
const profileManager_1 = require("./profileManager");
const siteStore_1 = require("./siteStore");
const wordpress_1 = require("./wordpress");
const zip_1 = require("./zip");
const execFileAsync = (0, node_util_1.promisify)(node_child_process_1.execFile);
const isWordPressIntent = (p) => /\b(update|upgrade|patch|version)\b/i.test(p) &&
    (/\b(wordpress|wp)\b/i.test(p) || (/\b(plugins?|themes?)\b/i.test(p) && /\b(client|my) (?:web)?sites?\b|\b[a-z0-9-]+\.(?:com|net|org|io|co)\b/i.test(p)));
exports.isWordPressIntent = isWordPressIntent;
const SCHOOLWORK = /\b(assignments?|homework|hw|coursework|quiz(?:zes)?|deadlines?|essays?|labs?|problem sets?|readings?)\b/i;
const NOT_SCHOOL = /\b(bills?|rent|payments?|invoices?|tax(?:es)?|loans?|cards?|subscriptions?|library books?|due diligence|due date of my baby)\b/i;
const isDueWorkIntent = (p) => !/\b(on this page|this assignment|the assignment)\b/i.test(p) &&
    !NOT_SCHOOL.test(p) &&
    ((/\b(assignments?|homework|hw|coursework|quizzes|deadlines?)\b/i.test(p) &&
        (/\b(due|deadlines?|assignments)\b/i.test(p) || !(0, homework_1.isHomeworkIntent)(p)) &&
        (/\bweb ?assign|gradescope|moodle|canvas\b/i.test(p) || /\b(due|overdue|upcoming|this week|next week|tomorrow|tonight|today|left|outstanding|missing|late)\b/i.test(p) || /\bwhat\b.*\b(have|got)\b/i.test(p))) ||
        // "what's due", "what do I have due before friday", "anything overdue on moodle"
        /\b(?:what(?:'s| is| do i have| have i got| else is)?|anything|everything|stuff|things?|work)\b[^.?!]{0,25}\b(?:due|overdue|past due)\b/i.test(p) && (SCHOOLWORK.test(p) || /\b(canvas|moodle|gradescope|blackboard|brightspace|d2l|schoology|classroom|web ?assign|class(?:es)?|courses?|school)\b/i.test(p) || /^\W*(?:what(?:'s| is)?|anything)\s+(?:due|overdue)\b/i.test(p.trim())));
exports.isDueWorkIntent = isDueWorkIntent;
const PORTAL_RE = /moodle|canvas|instructure|blackboard|brightspace|d2l|schoology|classroom\.google/i;
/** School portals among addresses the user has already been to, best match for their wording first. */
function findPortals(urls, wording) {
    const score = new Map();
    for (const raw of urls) {
        try {
            const u = new URL(raw);
            if (!/^https?:$/.test(u.protocol) || !(PORTAL_RE.test(u.hostname) || /^\/(moodle|d2l|learn)\b/i.test(u.pathname)))
                continue;
            if (/(^|\.)(moodle\.(com|org|net)|instructure\.com|canvas\.com|canva\.com|blackboard\.com|d2l\.com|schoology\.com)$/.test(u.hostname) && u.hostname.split('.').length < 3)
                continue;
            const sub = u.pathname.match(/^\/(moodle|d2l|learn)\b/i)?.[0] ?? '';
            const key = u.origin + sub;
            score.set(key, (score.get(key) ?? 0) + 1);
        }
        catch {
            // Not an address
        }
    }
    const named = wording.toLowerCase().match(/moodle|canvas|blackboard|brightspace|schoology|classroom/)?.[0];
    const rank = (k) => (named && k.toLowerCase().includes(named) ? 1e6 : 0) + (/course/i.test(k) ? 1e5 : 0) + (score.get(k) ?? 0);
    return [...score.keys()].sort((x, y) => rank(y) - rank(x)).slice(0, 4);
}
const text = (key, label, hint = '', optional = false) => ({ key, label, hint, optional, type: 'text' });
const PROFILE_TEXT = {
    firstName: 'First name', lastName: 'Last name', email: 'Email', phone: 'Phone', city: 'City', school: 'School', major: 'Major or field of study',
};
/** Profile fields that are still blank, as questions. */
function missingProfile(...keys) {
    const p = profileManager_1.profileManager.getProfile();
    return keys.filter((k) => !p[k]).map((k) => text(`profile.${k}`, PROFILE_TEXT[k] ?? String(k)));
}
const yesNo = (key, label) => profileManager_1.profileManager.getProfile()[key] === null ? [{ key: `profile.${key}`, label, type: 'choice', options: ['Yes', 'No'], hint: '', optional: true }] : [];
const QUESTIONS_SCHEMA = {
    type: 'object',
    properties: {
        questions: {
            type: 'array',
            minItems: 1, // small models answer [] when allowed to
            maxItems: 3,
            items: { type: 'object', properties: { question: { type: 'string', maxLength: 120 }, shortName: { type: 'string', maxLength: 30 } } },
        },
    },
};
/** What a task needs that is not already known. Known recipes first; the model only fills the gap for open-ended site work. */
async function missingInfo(...args) {
    const skipped = profileManager_1.profileManager.getProfile().skipped;
    return (await findMissing(...args)).filter((f) => !f.optional || !skipped.includes(f.key));
}
async function findMissing(goal, agents, opts) {
    const memories = await memoryManager_1.memoryManager.getAll();
    const knows = (key) => memories.some((m) => m.key.toLowerCase() === key);
    if ((0, exports.isWordPressIntent)(goal)) {
        const named = (0, wordpress_1.sitesInPrompt)(goal).named.length > 0;
        return (await siteStore_1.siteStore.getAll()).length || named
            ? []
            : [{ key: 'sites', label: 'Your client websites', hint: 'One address per line, e.g. acme.com', type: 'long', optional: false }];
    }
    if ((0, exports.isDueWorkIntent)(goal)) {
        const onLms = /canvas|instructure|moodle|blackboard|brightspace|d2l|schoology|classroom\.google/i.test(opts.currentUrl ?? '');
        return [
            ...(onLms || (0, dueWork_1.namedServices)(goal).length || knows('school portal') || /https?:\/\//.test(goal) ? [] : [{ ...text('memory.school portal', 'Where are your assignments?', 'Address of your school portal, e.g. moodle.school.edu'), format: 'url', suggestions: findPortals((await opts.knownUrls?.().catch(() => [])) ?? [], goal) }]),
        ];
    }
    if ((0, homework_1.isHomeworkIntent)(goal))
        return [];
    if ((0, agentEngine_1.isAssignmentWorkflowIntent)(goal))
        return missingProfile('firstName', 'lastName');
    if ((0, agentEngine_1.isJobWorkflowIntent)(goal)) {
        const p = (0, agentEngine_1.parseJobWorkflowPrompt)(goal);
        const us = /united states|usa|\bus\b|new york|san francisco/i.test(p.location);
        const canada = /canada|toronto|vancouver|montreal/i.test(p.location);
        return [
            ...(profileManager_1.profileManager.getProfile().resumePath || opts.hasAttachment ? [] : [{ key: 'profile.resumePath', label: 'Your resume', hint: 'PDF, Word or text. Blank details below are filled in from it.', type: 'file', optional: true }]),
            ...(/^(jobs?|internship)$/i.test(p.keywords) && !knows('job interest') ? [text('memory.job interest', 'What kind of work?', 'e.g. data analyst')] : []),
            ...missingProfile('firstName', 'lastName', 'email', 'phone', 'city'),
            ...(us || !canada ? yesNo('authorizedInUS', 'Authorized to work in the US?') : []),
            ...(canada || !us ? yesNo('authorizedInCanada', 'Authorized to work in Canada?') : []),
            ...yesNo('requireSponsorship', 'Do you need visa sponsorship?'),
        ];
    }
    if (agents.includes('email')) {
        const fields = [];
        if (!(0, emailWorkflow_1.extractRecipients)(goal).length && !/\b(me|myself)\b/i.test(goal))
            fields.push(text('answer.Send it to', 'Who should it go to?', 'Email address'));
        return [...fields, ...missingProfile('firstName')];
    }
    // Open-ended site work: ask the model, but only where acting (not reading) is the point.
    const acting = /\b(fill|book|reserve|order|buy|register|sign up|enrol|apply|create an? account|set up|schedule an? appointment|rsvp|post|publish|submit|renew|request)\b/i.test(goal);
    if (!agents.includes('browser') || !acting || goal.length < 12)
        return [];
    try {
        const p = profileManager_1.profileManager.getProfile();
        const have = Object.entries(p).filter(([, v]) => v !== '' && v !== null && !(Array.isArray(v) && !v.length)).map(([k]) => k);
        const res = await (0, modelRouter_1.askRoleJson)('planner', opts.settings, [
            { role: 'system', content: 'An assistant is about to do a task on a website. List only facts that just the user can know and without which the task cannot be done correctly (for example dates, choices, amounts, names of people). Never ask for passwords, card numbers or codes. Never ask what is already in the request or known. Write each as a short question to the user. If nothing is missing, the only question must be "none".' },
            { role: 'user', content: `REQUEST: ${goal}\nALREADY KNOWN: ${have.join(', ') || 'nothing'}\n${opts.memory}` },
        ], QUESTIONS_SCHEMA, { signal: opts.signal, maxTokens: 260, timeoutMs: 30_000 });
        const seen = new Set();
        return res.questions
            .filter((q) => q.question.trim().length > 5 && !/^"?none\b/i.test(q.question.trim()) && q.shortName.trim() && !(0, memoryManager_1.looksSecret)(`${q.question} ${q.shortName}`) && !/\b(card|payment|bank|account number|routing)\b/i.test(q.question))
            .filter((q) => !have.some((h) => h.toLowerCase() === q.shortName.replace(/\s/g, '').toLowerCase()))
            .filter((q) => !seen.has(q.shortName.toLowerCase()) && seen.add(q.shortName.toLowerCase()))
            .map((q) => text(`answer.${q.shortName.trim()}`, q.question.trim(), '', true));
    }
    catch {
        return [];
    }
}
/** Saves answers where they belong. Returns the one-off answers to add to this task. */
async function saveAnswers(fields, values) {
    const profile = {};
    const extra = [];
    const skipped = [];
    for (const f of fields) {
        const raw = values[f.key];
        const v = typeof raw === 'string' ? raw.trim() : '';
        if (!v) {
            if (f.optional && f.key.startsWith('profile.'))
                skipped.push(f.key);
            continue;
        }
        if (f.key === 'sites')
            for (const line of v.split(/[\n,]+/))
                await siteStore_1.siteStore.add(line);
        else if (f.key.startsWith('profile.'))
            profile[f.key.slice(8)] = f.type === 'choice' ? v === 'Yes' : v;
        else if (f.key.startsWith('memory.'))
            await memoryManager_1.memoryManager.save({ category: 'preference', key: f.key.slice(7), value: v });
        else
            extra.push(`${f.key.slice(7)}: ${v}`);
    }
    if (skipped.length)
        profile.skipped = [...new Set([...profileManager_1.profileManager.getProfile().skipped, ...skipped])];
    if (Object.keys(profile).length)
        profileManager_1.profileManager.saveProfile(profile);
    return extra.join('\n');
}
/** Text of a resume. macOS uses what it ships (PDFKit, textutil); elsewhere pdf.js and a zip reader. */
async function documentText(file) {
    const ext = node_path_1.default.extname(file).toLowerCase();
    const opts = { maxBuffer: 5_000_000, timeout: 20_000 };
    if (ext !== '.pdf' && !['.doc', '.docx', '.rtf', '.txt', '.md', '.odt'].includes(ext))
        throw new Error('Use a PDF, Word, RTF or text file.');
    if (process.platform === 'darwin') {
        if (ext === '.pdf') {
            const js = `ObjC.import('PDFKit'); function run(a) { const d = $.PDFDocument.alloc.initWithURL($.NSURL.fileURLWithPath(a[0])); return d.isNil() ? '' : ObjC.unwrap(d.string) || ''; }`;
            return (await execFileAsync('/usr/bin/osascript', ['-l', 'JavaScript', '-e', js, file], opts)).stdout;
        }
        return (await execFileAsync('/usr/bin/textutil', ['-convert', 'txt', '-stdout', file], opts)).stdout;
    }
    if (ext === '.txt' || ext === '.md')
        return promises_1.default.readFile(file, 'utf8');
    if (ext === '.docx' || ext === '.odt')
        return (0, zip_1.officeText)(await promises_1.default.readFile(file));
    if (ext === '.pdf')
        return pdfText(await promises_1.default.readFile(file));
    throw new Error('Save this file as a PDF or .docx first; older Word and RTF files can only be read on macOS.');
}
// pdf.js ships only as an ES module; this keeps tsc's CommonJS output from turning import() into require().
const importEsm = new Function('u', 'return import(u)'); // eslint-disable-line @typescript-eslint/no-explicit-any
async function pdfText(data) {
    const dir = node_path_1.default.dirname(require.resolve('pdfjs-dist/package.json'));
    const pdfjs = await importEsm((0, node_url_1.pathToFileURL)(node_path_1.default.join(dir, 'legacy', 'build', 'pdf.mjs')).href);
    const task = pdfjs.getDocument({
        data: new Uint8Array(data),
        isEvalSupported: false,
        verbosity: 0,
        // pdf.js wants a trailing forward slash, even for a Windows path.
        standardFontDataUrl: `${node_path_1.default.join(dir, 'standard_fonts').replace(/\\/g, '/')}/`,
    });
    const doc = await task.promise;
    try {
        const pages = [];
        for (let i = 1; i <= Math.min(doc.numPages, 20); i++) {
            const content = await (await doc.getPage(i)).getTextContent();
            pages.push(content.items.map((t) => (t.str ?? '') + (t.hasEOL ? '\n' : ' ')).join(''));
        }
        return pages.join('\n');
    }
    finally {
        await task.destroy();
    }
}
const RESUME_KEYS = ['firstName', 'lastName', 'email', 'phone', 'city', 'school', 'degree', 'major', 'graduationYear', 'gpa', 'linkedinUrl', 'githubUrl'];
/** Key details found in a resume. Anything that is not literally in the document is dropped. */
async function readResume(file, settings) {
    const doc = (await documentText(file)).slice(0, 9000);
    if (doc.trim().length < 40)
        throw new Error('No readable text was found in that file.');
    const found = {};
    const email = doc.match(/[\w.+-]+@[\w-]+(?:\.[\w-]+)+/)?.[0];
    const phone = doc.match(/(?:\+?\d{1,2}[\s.-]?)?\(?\d{3}\)?[\s.-]?\d{3}[\s.-]?\d{4}/)?.[0];
    const link = (host) => doc.match(new RegExp(`(?:https?://)?(?:www\\.)?${host}/[\\w/-]+`, 'i'))?.[0];
    try {
        const r = await (0, modelRouter_1.askRoleJson)('planner', settings, [
            { role: 'system', content: 'Copy these details from the resume exactly as written. Use "" when a detail is not there.' },
            { role: 'user', content: doc },
        ], { type: 'object', properties: Object.fromEntries(RESUME_KEYS.map((k) => [k, { type: 'string', maxLength: 90 }])) }, { maxTokens: 400, timeoutMs: 60_000 });
        const flat = doc.toLowerCase().replace(/\s+/g, ' ');
        for (const k of RESUME_KEYS) {
            const v = (r[k] ?? '').trim();
            if (v && flat.includes(v.toLowerCase().replace(/\s+/g, ' ')))
                found[k] = v;
        }
    }
    catch {
        // The patterns below still give the basics.
    }
    if (email)
        found.email = email;
    if (phone)
        found.phone = phone.trim();
    const li = link('linkedin\\.com');
    const gh = link('github\\.com');
    if (li)
        found.linkedinUrl = li;
    if (gh)
        found.githubUrl = gh;
    return found;
}
