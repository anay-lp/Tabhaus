"use strict";
Object.defineProperty(exports, "__esModule", { value: true });
exports.AdaptivePlayer = void 0;
exports.frameChange = frameChange;
exports.runGameWorkflow = runGameWorkflow;
const modelRouter_1 = require("./modelRouter");
const agentVisuals_1 = require("./agentVisuals");
const agentContext_1 = require("./agentContext");
const browserLoop_1 = require("./browserLoop");
const FIND_GAME = `(() => {
  const els = Array.from(document.querySelectorAll('canvas, .game-container, #game, [data-game], .board, .grid-container'));
  let best = null, area = 0;
  for (const el of els) {
    const r = el.getBoundingClientRect();
    if (r.width * r.height > area && r.width > 80 && r.height > 80) { best = el; area = r.width * r.height; }
  }
  if (!best) return null;
  best.scrollIntoView({ behavior: 'instant', block: 'center', inline: 'center' });
  if (typeof best.focus === 'function') best.focus();
  const r = best.getBoundingClientRect();
  return { x: Math.round(r.left), y: Math.round(r.top), width: Math.round(r.width), height: Math.round(r.height) };
})()`;
const READ_STATE = `(() => {
  const text = document.body?.innerText || '';
  const labelled = text.match(/score\\s*[:=]?\\s*([\\d,]+)/i);
  const el = document.querySelector('#score, .score, .score-container, [data-score]');
  const raw = labelled ? labelled[1] : (el && (el.getAttribute('data-score') || el.textContent || '').match(/[\\d,]+/)?.[0]);
  const visible = (re) => Array.from(document.querySelectorAll('body *')).some((n) => n.childElementCount === 0 && re.test(n.textContent || '') && n.getBoundingClientRect().height > 0);
  return {
    score: raw ? Number(String(raw).replace(/,/g, '')) : null,
    over: visible(/game over|you lose|you died/i),
    won: visible(/you win|you won|victory|level complete/i),
  };
})()`;
const VISION_SCHEMA = {
    type: 'object',
    properties: {
        thought: { type: 'string' },
        state: { enum: ['playing', 'menu', 'won', 'lost'] },
        input: { enum: ['ArrowUp', 'ArrowDown', 'ArrowLeft', 'ArrowRight', 'Space', 'Enter', 'click', 'wait'] },
        x: { type: 'integer' },
        y: { type: 'integer' },
    },
};
function frameChange(a, b) {
    const n = Math.min(a.length, b.length);
    if (!n)
        return 0;
    let changed = 0;
    let px = 0;
    for (let i = 0; i + 3 < n; i += 4, px++) {
        if (Math.abs(a[i] - b[i]) + Math.abs(a[i + 1] - b[i + 1]) + Math.abs(a[i + 2] - b[i + 2]) > 36)
            changed++;
    }
    return px ? changed / px : 0;
}
/** Learns which inputs pay off, from score changes first and visible motion second. */
class AdaptivePlayer {
    inputs;
    stats = new Map();
    constructor(inputs) {
        this.inputs = inputs;
        for (const i of inputs)
            this.stats.set(i, { value: 0, tries: 0, idle: 0 });
    }
    next(rand = Math.random) {
        for (const i of this.inputs)
            if (this.stats.get(i).tries === 0)
                return i;
        const live = this.inputs.filter((i) => this.stats.get(i).idle < 4);
        const pool = live.length ? live : this.inputs;
        if (rand() < 0.2)
            return pool[Math.floor(rand() * pool.length)];
        return pool.reduce((a, b) => {
            const sa = this.stats.get(a);
            const sb = this.stats.get(b);
            // Prefer value, but an input that just did nothing yields to the others.
            return sb.value - sb.idle * 0.5 > sa.value - sa.idle * 0.5 ? b : a;
        });
    }
    feedback(input, scoreDelta, change) {
        const s = this.stats.get(input);
        const reward = Math.max(-1, Math.min(1, scoreDelta > 0 ? 0.6 + scoreDelta / 100 : scoreDelta)) + Math.min(change * 4, 0.4);
        s.value += (reward - s.value) * 0.35;
        s.tries++;
        s.idle = change < 0.0008 && scoreDelta <= 0 ? s.idle + 1 : 0;
    }
}
exports.AdaptivePlayer = AdaptivePlayer;
async function grab(ctx, rect) {
    const full = await (0, agentVisuals_1.captureClean)(ctx.wc);
    const vp = await (0, agentVisuals_1.safeExecute)(ctx.wc, '({ w: innerWidth })');
    if (!full || !vp)
        return null;
    const size = full.getSize();
    const k = size.width / vp.w;
    const x = Math.max(0, Math.round(rect.x * k));
    const y = Math.max(0, Math.round(rect.y * k));
    const crop = {
        x,
        y,
        width: Math.max(1, Math.min(Math.round(rect.width * k), size.width - x)),
        height: Math.max(1, Math.min(Math.round(rect.height * k), size.height - y)),
    };
    if (x >= size.width || y >= size.height)
        return null;
    const image = full.crop(crop);
    return { image, bitmap: image.resize({ width: 96, height: 72, quality: 'good' }).toBitmap() };
}
async function runGameWorkflow(ctx, opts = {}) {
    const { wc, signal } = ctx;
    const maxMoves = opts.maxMoves ?? 60;
    const deadline = Date.now() + (opts.maxMs ?? 180_000);
    const url = ctx.prompt.match(/https?:\/\/\S+/)?.[0];
    if (url && (0, browserLoop_1.safeHttpUrl)(url) && wc.getURL() !== url)
        await ctx.navigate(url);
    if (!(await (0, agentContext_1.passBlockers)(ctx)))
        return { status: 'cancelled', output: 'The game page still needs you to finish a check or sign in.' };
    let rect = await (0, agentVisuals_1.safeExecute)(wc, FIND_GAME, 3000);
    if (!rect && !url) {
        if (/\b2048\b/.test(ctx.prompt))
            await ctx.navigate('https://play2048.co/');
        else {
            ctx.log('info', 'No game on this page yet. Looking for one...');
            const found = await (0, browserLoop_1.runBrowserLoop)({ ...ctx, prompt: `Find and open a free browser game page for: ${ctx.prompt}. Choose done once the game is on screen.` }, 8);
            if (found.status !== 'completed')
                return found;
        }
        await (0, agentContext_1.sleep)(1500, signal);
        rect = await (0, agentVisuals_1.safeExecute)(wc, FIND_GAME, 3000);
    }
    if (!rect)
        return { status: 'failed', output: 'No playable game was found on this page. Open the game first, or include its link.' };
    const vision = await (0, modelRouter_1.resolveRole)('vision', ctx.settings);
    ctx.log('info', vision ? `Playing with local vision (${vision.model}).` : 'No local vision model found, so playing by watching how each input changes the score and the picture.');
    wc.focus();
    await (0, agentVisuals_1.updateAgentHUD)(wc, 'Starting the game', 'Game');
    await (0, agentVisuals_1.visualClickAt)(wc, rect.x + Math.round(rect.width / 2), rect.y + Math.round(rect.height / 2), 'Focus game');
    await (0, agentContext_1.sleep)(250, signal);
    const player = new AdaptivePlayer(['ArrowRight', 'ArrowDown', 'ArrowLeft', 'ArrowUp', 'Space']);
    const readState = async () => (await (0, agentVisuals_1.safeExecute)(wc, READ_STATE, 1500)) ?? { score: null, over: false, won: false };
    const start = await readState();
    let state = start;
    let best = start.score ?? 0;
    let moves = 0;
    let effective = 0;
    let stuck = 0;
    let outcome = 'reached the move limit';
    const targetScore = Number(ctx.prompt.match(/\b(?:score (?:of )?|reach |until )(\d+)/i)?.[1]) || null;
    let prev = await grab(ctx, rect);
    while (moves < maxMoves) {
        if (signal.aborted)
            return { status: 'stopped', output: `Stopped after ${moves} moves.` };
        if (wc.isDestroyed())
            return { status: 'failed', output: 'The game tab was closed.' };
        if (Date.now() > deadline) {
            outcome = 'reached the time limit';
            break;
        }
        const g = ctx.takeGuidance();
        if (/\b(stop|enough|finish)\b/i.test(g)) {
            outcome = 'you asked to finish';
            break;
        }
        let input = player.next();
        let at = null;
        if (vision && prev) {
            try {
                const frame = prev.image.resize({ width: rect.width, height: rect.height });
                const raw = await (0, modelRouter_1.callVisionModel)(ctx.settings, `This is one frame (${rect.width}x${rect.height}) of a browser game. Goal: ${ctx.prompt}. ${g ? `Player guidance: ${g}.` : ''} Choose the single best next input. Reply with JSON {"thought","state":"playing|menu|won|lost","input":"ArrowUp|ArrowDown|ArrowLeft|ArrowRight|Space|Enter|click|wait","x":int,"y":int}. x,y are only for click, on a 0 to 1000 scale across the frame.`, frame.toDataURL(), { signal, jsonSchema: VISION_SCHEMA, maxTokens: 200, timeoutMs: 45_000 });
                const d = (0, modelRouter_1.extractJson)(raw);
                if (!(0, modelRouter_1.validateSchema)(d, VISION_SCHEMA)) {
                    if (d.state === 'won' || d.state === 'lost') {
                        outcome = d.state === 'won' ? 'won' : 'game over';
                        break;
                    }
                    if (d.input === 'click')
                        at = { x: rect.x + Math.min(Math.max(Math.round((d.x / 1000) * rect.width), 0), rect.width - 1), y: rect.y + Math.min(Math.max(Math.round((d.y / 1000) * rect.height), 0), rect.height - 1) };
                    input = d.input;
                }
            }
            catch (err) {
                if (signal.aborted)
                    continue;
                ctx.log('warn', `Vision step failed, using feedback play for this move: ${err instanceof Error ? err.message.slice(0, 80) : err}`);
            }
        }
        moves++;
        await (0, agentVisuals_1.updateAgentHUD)(wc, at ? 'Clicking' : `Move: ${input}`, `${moves}/${maxMoves}${state.score !== null ? ` · ${state.score}` : ''}`);
        if (at)
            await (0, agentVisuals_1.visualClickAt)(wc, at.x, at.y, 'Game click');
        else if (input !== 'wait') {
            await (0, agentVisuals_1.pressKey)(wc, input, 60);
            const dir = { ArrowUp: [0, -1], ArrowDown: [0, 1], ArrowLeft: [-1, 0], ArrowRight: [1, 0] };
            const v = dir[input];
            if (v && moves % 3 === 1) {
                await (0, agentVisuals_1.visualMoveTo)(wc, Math.round(rect.x + rect.width / 2 + (v[0] * rect.width) / 4), Math.round(rect.y + rect.height / 2 + (v[1] * rect.height) / 4));
            }
        }
        await (0, agentContext_1.sleep)(110, signal);
        const next = await grab(ctx, rect);
        const after = await readState();
        const change = prev && next ? frameChange(prev.bitmap, next.bitmap) : 0;
        const delta = (after.score ?? 0) - (state.score ?? 0);
        if (!at && ['ArrowRight', 'ArrowDown', 'ArrowLeft', 'ArrowUp', 'Space'].includes(input))
            player.feedback(input, delta, change);
        if (change >= 0.0008 || delta !== 0) {
            effective++;
            stuck = 0;
        }
        else
            stuck++;
        prev = next ?? prev;
        state = after;
        best = Math.max(best, after.score ?? 0);
        if (moves % 10 === 0)
            ctx.log('action', `${moves} moves${after.score !== null ? `, score ${after.score}` : ''}`);
        if (after.won || (targetScore && best >= targetScore)) {
            outcome = after.won ? 'won' : `reached ${targetScore}`;
            break;
        }
        if (after.over) {
            outcome = 'game over';
            break;
        }
        if (stuck >= 14) {
            outcome = 'the game stopped responding';
            break;
        }
    }
    if (effective === 0)
        return { status: 'failed', output: 'The game did not respond to any input, so nothing was played.' };
    const score = start.score !== null || best ? ` Score went from ${start.score ?? 0} to ${best}.` : '';
    const tip = vision ? '' : '\n\nFor smarter play, install a local vision model: `ollama pull qwen2.5vl`.';
    return { status: 'completed', output: `Played ${moves} moves (${effective} changed the game). Ended because: ${outcome}.${score}${tip}` };
}
