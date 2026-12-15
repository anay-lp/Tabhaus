"use strict";
var __importDefault = (this && this.__importDefault) || function (mod) {
    return (mod && mod.__esModule) ? mod : { "default": mod };
};
Object.defineProperty(exports, "__esModule", { value: true });
exports.skillCommand = skillCommand;
exports.learnRoute = learnRoute;
exports.routeSteps = routeSteps;
exports.matchSkills = matchSkills;
const node_path_1 = __importDefault(require("node:path"));
const env_1 = require("./env");
const jsonStore_1 = require("./jsonStore");
const researchAgent_1 = require("./researchAgent");
const agentContext_1 = require("./agentContext");
const store = new jsonStore_1.JsonStore(() => node_path_1.default.join((0, env_1.userDataDir)(), 'skills.json'), () => [], Array.isArray);
const SAVE = /^(?:please )?(?:save|create|add|make)(?: a)? skill(?: called| named)? ["“]?([^:"”]{2,60})["”]?\s*:\s*([\s\S]{5,3000})$/i;
const FORGET = /^(?:please )?(?:forget|delete|remove) (?:the )?skill ["“]?([^"”]{2,60})["”]?$/i;
const LIST = /^(?:list|show|what are)(?: me)?(?: all)?(?: my)? skills\??$/i;
/** Answers "save skill X: ...", "list skills" and "forget skill X"; null for anything else. */
async function skillCommand(text) {
    const save = text.match(SAVE);
    const forget = text.match(FORGET);
    const all = await store.load();
    if (save) {
        const name = save[1].trim();
        if (/password|passcode|api key|secret|token/i.test(save[2]))
            return 'I did not save that because it mentions a secret. Use Passwords in Settings for those.';
        await put({ name, words: (0, researchAgent_1.keywords)(`${name}`), steps: save[2].trim(), by: 'user', at: Date.now() });
        return `Saved the skill **${name}**. I follow it whenever a request matches its name.`;
    }
    if (forget) {
        const left = all.filter((s) => s.name.toLowerCase() !== forget[1].trim().toLowerCase());
        await store.replace(left);
        return left.length < all.length ? `Forgot the skill **${forget[1].trim()}**.` : `There is no skill called "${forget[1].trim()}".`;
    }
    if (LIST.test(text.trim()))
        return all.length ? all.map((s) => `- **${s.name}** (${s.by === 'user' ? 'yours' : 'learned'})`).join('\n') : 'No skills yet. Say “save skill NAME: the steps”, or I learn them as tasks succeed.';
    return null;
}
async function put(s) {
    const rest = (await store.load()).filter((x) => x.name.toLowerCase() !== s.name.toLowerCase());
    // Learned routes make way first; the user's own skills are never dropped.
    const mine = rest.filter((x) => x.by === 'user');
    const learned = rest.filter((x) => x.by === 'learned').sort((a, b) => b.at - a.at).slice(0, 60);
    await store.replace([s, ...mine, ...learned]);
}
/** Keeps the route of a task that succeeded. Typed text is never kept, only where it went. */
async function learnRoute(goal, history, urls) {
    const words = (0, researchAgent_1.keywords)(goal);
    if (words.length < 2 || history.length < 2)
        return;
    const steps = routeSteps(history);
    if (steps.length < 2)
        return;
    const places = [...new Set(urls.map((u) => u.split(/[?#]/)[0]))].slice(0, 6);
    await put({ name: goal.slice(0, 60).trim(), words, steps: `${places.length ? `Pages: ${places.join(' → ')}\n` : ''}${[...new Set(steps)].slice(0, 12).map((s, i) => `${i + 1}. ${s}`).join('\n')}`, by: 'learned', at: Date.now() });
}
/** The steps worth keeping from a run's history. Typed text is never kept, only where it went. */
function routeSteps(history) {
    return history
        .filter((h) => /^Step \d+: (clicked|opened|selected|typed)/.test(h) && !/nothing visible changed/.test(h))
        .map((h) => h.replace(/^Step \d+: /, '').replace(/typed ".*?" into/, 'typed into').replace(/selected ".*?" in/, 'chose an option in').replace(/\. This change is DONE.*$/, '').replace(/(https?:\/\/[^\s?#]+)[?#]\S*/g, '$1'))
        // Labels come from pages: a label that gives orders or names an address never becomes a saved step.
        .filter((h) => !(0, agentContext_1.scrubUntrusted)(h).hits && !/^clicked .*https?:|^clicked .*\bwww\./i.test(h))
        .map((h) => h.replace(/"([^"]{40})[^"]+"/g, '"$1…"'));
}
/** At most two skills that clearly fit; an almost-match would mislead more than it helps. */
async function matchSkills(goal) {
    const want = new Set((0, researchAgent_1.keywords)(goal));
    return (await store.load())
        .map((s) => {
        const hit = s.words.filter((w) => want.has(w)).length;
        const fits = s.by === 'user' ? hit === s.words.length : hit / Math.max(s.words.length, want.size) >= 0.7;
        return { s, score: s.words.length && fits ? hit + (s.by === 'user' ? 100 : 0) : 0 };
    })
        .filter((x) => x.score > 0)
        .sort((a, b) => b.score - a.score)
        .slice(0, 2)
        .map((x) => x.s);
}
