"use strict";
Object.defineProperty(exports, "__esModule", { value: true });
exports.VisionUnavailableError = exports.EMBEDDED = void 0;
exports.toOllamaChat = toOllamaChat;
exports.extractFirstBalancedJson = extractFirstBalancedJson;
exports.tryRepairPartialJson = tryRepairPartialJson;
exports.extractJson = extractJson;
exports.callModelChat = callModelChat;
exports.validateSchema = validateSchema;
exports.callModelJson = callModelJson;
exports.detectLocalServers = detectLocalServers;
exports.pickModelForRole = pickModelForRole;
exports.resolveRole = resolveRole;
exports.askRole = askRole;
exports.askRoleJson = askRoleJson;
exports.describeRoles = describeRoles;
exports.isLocalEndpoint = isLocalEndpoint;
exports.callVisionModel = callVisionModel;
exports.testModelConnection = testModelConnection;
const ollama_1 = require("./ollama");
const localModel_1 = require("./localModel");
/* eslint-disable @typescript-eslint/no-explicit-any */
exports.EMBEDDED = 'local://embedded';
function buildCompletionsUrl(baseUrl) {
    const cleaned = baseUrl.trim().replace(/\/+$/, '');
    if (cleaned.endsWith('/chat/completions')) {
        return cleaned;
    }
    return `${cleaned}/chat/completions`;
}
/**
 * The same request for Ollama's own /api/chat. Its OpenAI-style /v1 ignores context size, so an Ollama the user
 * already runs (its app defaults to 4096 tokens) would refuse agent prompts as too long.
 */
function toOllamaChat(body) {
    const rf = body.response_format;
    return {
        model: body.model,
        stream: false,
        keep_alive: '30m',
        ...(body.reasoning_effort === 'none' ? { think: false } : {}),
        ...(rf ? { format: rf.type === 'json_schema' ? rf.json_schema.schema : 'json' } : {}),
        options: { num_ctx: ollama_1.OLLAMA_CONTEXT, temperature: body.temperature, num_predict: body.max_tokens },
        messages: body.messages.map((m) => typeof m.content === 'string'
            ? m
            : {
                role: m.role,
                content: m.content.filter((p) => p.type === 'text').map((p) => p.text).join('\n'),
                images: m.content.filter((p) => p.type === 'image_url').map((p) => p.image_url.url.replace(/^data:[^,]*,/, '')),
            }),
    };
}
function extractFirstBalancedJson(str) {
    const objStart = str.indexOf('{');
    const arrStart = str.indexOf('[');
    let start = -1;
    let openChar = '{';
    let closeChar = '}';
    if (objStart !== -1 && (arrStart === -1 || objStart < arrStart)) {
        start = objStart;
        openChar = '{';
        closeChar = '}';
    }
    else if (arrStart !== -1) {
        start = arrStart;
        openChar = '[';
        closeChar = ']';
    }
    else {
        return null;
    }
    let depth = 0;
    let inString = false;
    let escape = false;
    for (let i = start; i < str.length; i++) {
        const char = str[i];
        if (escape) {
            escape = false;
            continue;
        }
        if (char === '\\') {
            escape = true;
            continue;
        }
        if (char === '"') {
            inString = !inString;
            continue;
        }
        if (!inString) {
            if (char === openChar)
                depth++;
            else if (char === closeChar) {
                depth--;
                if (depth === 0) {
                    return str.slice(start, i + 1);
                }
            }
        }
    }
    return null;
}
function tryRepairPartialJson(str) {
    const start = str.indexOf('{');
    if (start === -1)
        return null;
    let partial = str.slice(start);
    let inString = false;
    let escape = false;
    let depth = 0;
    for (let i = 0; i < partial.length; i++) {
        const ch = partial[i];
        if (escape) {
            escape = false;
            continue;
        }
        if (ch === '\\') {
            escape = true;
            continue;
        }
        if (ch === '"') {
            inString = !inString;
            continue;
        }
        if (!inString) {
            if (ch === '{')
                depth++;
            else if (ch === '}')
                depth--;
        }
    }
    if (inString) {
        partial += '"';
    }
    while (depth > 0) {
        partial += '}';
        depth--;
    }
    return partial;
}
function extractJson(raw) {
    const trimmed = raw.trim();
    const fenceMatch = trimmed.match(/```(?:json)?\s*([\s\S]*?)```/i);
    const candidate = fenceMatch ? fenceMatch[1].trim() : trimmed;
    try {
        return JSON.parse(candidate);
    }
    catch {
        const balanced = extractFirstBalancedJson(candidate);
        if (balanced) {
            try {
                return JSON.parse(balanced);
            }
            catch {
                // Fall through to fallback
            }
        }
        const firstObj = candidate.indexOf('{');
        const firstArr = candidate.indexOf('[');
        let start = -1;
        let end = -1;
        if (firstObj !== -1 && (firstArr === -1 || firstObj < firstArr)) {
            start = firstObj;
            end = candidate.lastIndexOf('}');
        }
        else if (firstArr !== -1) {
            start = firstArr;
            end = candidate.lastIndexOf(']');
        }
        if (start !== -1 && end > start) {
            try {
                return JSON.parse(candidate.slice(start, end + 1));
            }
            catch {
                // Fall through
            }
        }
        const repaired = tryRepairPartialJson(candidate);
        if (repaired) {
            try {
                return JSON.parse(repaired);
            }
            catch {
                // Fall through
            }
        }
        throw new Error(`Model response did not contain valid JSON:\n${raw.slice(0, 400)}`);
    }
}
/** JSON Schema treats properties as optional unless listed; agents need every field. */
function strictSchema(schema) {
    if (Array.isArray(schema))
        return schema.map(strictSchema);
    if (!schema || typeof schema !== 'object')
        return schema;
    const out = Object.fromEntries(Object.entries(schema).map(([k, v]) => [k, strictSchema(v)]));
    if (schema.type === 'object' && schema.properties) {
        out.required = schema.required ?? Object.keys(schema.properties);
        out.additionalProperties = false;
    }
    return out;
}
async function callModelChat(config, messages, options) {
    if (config.baseUrl?.trim() === exports.EMBEDDED) {
        return (0, localModel_1.callEmbeddedLocalModel)(messages, {
            preferredModel: config.model,
            temperature: config.temperature,
            ...options,
        });
    }
    if (!config.baseUrl?.trim() || !config.model?.trim()) {
        throw new Error('Model Base URL and Model ID must be set in Settings.');
    }
    const ollama = (0, ollama_1.isOllamaUrl)(config.baseUrl);
    const url = ollama ? `${new URL(config.baseUrl.trim()).origin}/api/chat` : buildCompletionsUrl(config.baseUrl);
    const headers = {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${config.apiKey?.trim() || 'not-needed'}`,
    };
    const body = {
        model: config.model.trim(),
        messages,
        temperature: config.temperature ?? 0.2,
        max_tokens: options?.maxTokens ?? 2048,
    };
    // Reasoning models would spend the whole token budget thinking; agent steps need the answer itself.
    if (isLocalEndpoint(config.baseUrl))
        body.reasoning_effort = 'none';
    if (options?.jsonSchema) {
        body.response_format = {
            type: 'json_schema',
            json_schema: { name: 'agent_output', strict: true, schema: strictSchema(options.jsonSchema) },
        };
    }
    else if (options?.jsonMode) {
        body.response_format = { type: 'json_object' };
    }
    // A large local model can take half a minute to load before its first answer.
    const timeout = AbortSignal.timeout((options?.timeoutMs ?? 120_000) + (isLocalEndpoint(config.baseUrl) ? 60_000 : 0));
    const signal = options?.signal ? AbortSignal.any([options.signal, timeout]) : timeout;
    const post = (payload) => fetch(url, { method: 'POST', headers, body: JSON.stringify(ollama ? toOllamaChat(payload) : payload), signal });
    await (0, ollama_1.ensureOllama)(config.baseUrl);
    let response;
    try {
        response = await post(body);
        // Some servers understand json_object but not json_schema, and some understand neither.
        if ((response.status === 400 || response.status === 501) && options?.jsonSchema) {
            response = await post({ ...body, response_format: { type: 'json_object' } });
        }
        if ((response.status === 400 || response.status === 501) && body.response_format) {
            const { response_format: _drop, reasoning_effort: _effort, ...plain } = body;
            response = await post(plain);
        }
    }
    catch (err) {
        if (options?.signal?.aborted)
            throw err;
        if (timeout.aborted)
            throw new Error(`Model at ${url} timed out.`);
        const msg = err instanceof Error ? err.message : String(err);
        throw new Error(`Could not reach ${url} (${msg}). Make sure your local AI server is running and check Base URL in Settings.`);
    }
    if (!response.ok) {
        const errorText = await response.text().catch(() => '');
        throw new Error(`Model API Error (${response.status}): ${errorText.slice(0, 300)}`);
    }
    const data = (await response.json());
    const content = ollama ? data?.message?.content : data?.choices?.[0]?.message?.content;
    if (!content) {
        throw new Error('Model API returned an empty response.');
    }
    // Reasoning models may prefix their private chain of thought.
    return content.replace(/^\s*<think>[\s\S]*?<\/think>\s*/i, '');
}
/** Minimal structural validation for the JSON-schema subset used by the agents. */
function validateSchema(value, schema, at = '$') {
    if (schema.enum)
        return schema.enum.includes(value) ? null : `${at} must be one of ${schema.enum.join(', ')}`;
    switch (schema.type) {
        case 'object': {
            if (!value || typeof value !== 'object' || Array.isArray(value))
                return `${at} must be an object`;
            const obj = value;
            const props = (schema.properties || {});
            const required = schema.required ?? Object.keys(props);
            for (const key of required)
                if (!(key in obj))
                    return `${at}.${key} is missing`;
            for (const [key, sub] of Object.entries(props)) {
                if (key in obj) {
                    const err = validateSchema(obj[key], sub, `${at}.${key}`);
                    if (err)
                        return err;
                }
            }
            return null;
        }
        case 'array': {
            if (!Array.isArray(value))
                return `${at} must be an array`;
            for (let i = 0; i < value.length; i++) {
                const err = schema.items ? validateSchema(value[i], schema.items, `${at}[${i}]`) : null;
                if (err)
                    return err;
            }
            return null;
        }
        case 'string':
            return typeof value === 'string' ? null : `${at} must be a string`;
        case 'integer':
        case 'number':
            return typeof value === 'number' ? null : `${at} must be a number`;
        case 'boolean':
            return typeof value === 'boolean' ? null : `${at} must be a boolean`;
        default:
            return null;
    }
}
/** Schema-constrained call: grammar-enforced on the embedded model, validated and retried everywhere. */
async function callModelJson(config, messages, schema, options = {}) {
    let lastError = '';
    for (let attempt = 0; attempt < 2; attempt++) {
        const msgs = lastError
            ? [
                ...messages,
                { role: 'user', content: `Your last reply was invalid (${lastError}). Reply with only JSON matching the schema.` },
            ]
            : messages;
        const raw = await callModelChat(config, msgs, { ...options, jsonSchema: schema });
        try {
            const parsed = extractJson(raw);
            const err = validateSchema(parsed, schema);
            if (!err)
                return parsed;
            lastError = err;
        }
        catch (err) {
            lastError = err instanceof Error ? err.message.slice(0, 120) : 'not JSON';
        }
    }
    throw new Error(`Model did not return valid structured output: ${lastError}`);
}
const LOCAL_SERVERS = [
    'http://localhost:11434/v1', // Ollama
    'http://localhost:8080/v1', // llama-server
    'http://localhost:1234/v1', // LM Studio
];
function candidateServers() {
    const env = process.env.AGENT_BROWSER_LOCAL_SERVERS;
    return env !== undefined ? env.split(',').map((s) => s.trim()).filter(Boolean) : LOCAL_SERVERS;
}
let serverCache = null;
async function detectLocalServers(force = false) {
    if (!force && serverCache && Date.now() - serverCache.at < 30_000)
        return serverCache.servers;
    const results = await Promise.all(candidateServers().map(async (baseUrl) => {
        try {
            const res = await fetch(`${baseUrl}/models`, { signal: AbortSignal.timeout(900) });
            if (!res.ok)
                return null;
            const data = (await res.json());
            const models = (data.data || []).map((m) => m.id || '').filter(Boolean);
            return models.length ? { baseUrl, models } : null;
        }
        catch {
            return null;
        }
    }));
    const servers = results.filter((s) => s !== null);
    serverCache = { at: Date.now(), servers };
    return servers;
}
const VISION_RE = /(^|[^a-z])(vl|vision|llava|moondream|minicpm-?v|pixtral|internvl)|[a-z0-9.]vl([^a-z]|$)/i;
const CODER_RE = /coder|codestral|starcoder|devstral|codellama/i;
const PLANNER_RE = /qwq|r1|reason|qwen3|qwen2\.5|gpt-oss|llama-?3|llama-?4|mistral|gemma|phi-?4/i;
/** One model that plans, codes and sees. Loading a second one beside it would not fit in memory. */
const ALL_ROUND_RE = /gemma-?4|qwen-?3\.[5-9]|qwen3-vl|ministral-3/i;
const EMBED_RE = /embed|bge|rerank|whisper/i;
function pickModelForRole(role, models) {
    const chat = models.filter((m) => !EMBED_RE.test(m));
    if (role === 'vision')
        return chat.find((m) => VISION_RE.test(m)) ?? null;
    const text = chat.filter((m) => !VISION_RE.test(m));
    if (role === 'coder')
        return text.find((m) => CODER_RE.test(m)) ?? null;
    if (role === 'planner') {
        return text.find((m) => PLANNER_RE.test(m) && !CODER_RE.test(m)) ?? null;
    }
    return null;
}
/**
 * Picks the engine for one step. Explicit override, then a specialised model found on this machine,
 * then the default model. Vision resolves to null when nothing local can actually see.
 */
async function resolveRole(role, settings) {
    const override = settings.roles?.[role];
    if (override?.baseUrl?.trim() && override.model?.trim()) {
        return {
            role,
            source: 'override',
            baseUrl: override.baseUrl,
            model: override.model,
            apiKey: override.apiKey ?? settings.apiKey,
        };
    }
    if (settings.baseUrl?.trim() !== exports.EMBEDDED && ALL_ROUND_RE.test(settings.model || '')) {
        return { role, source: 'default', baseUrl: settings.baseUrl, apiKey: settings.apiKey, model: settings.model };
    }
    // The fast action model stays on the default engine unless overridden.
    if (role !== 'action' && settings.autoDetect !== false) {
        for (const server of await detectLocalServers()) {
            const model = pickModelForRole(role, server.models);
            if (model)
                return { role, source: 'detected', baseUrl: server.baseUrl, apiKey: '', model };
        }
        if (role === 'coder' && settings.baseUrl?.trim() === exports.EMBEDDED) {
            const gguf = (await (0, localModel_1.listEmbeddedModels)()).find((m) => CODER_RE.test(m));
            if (gguf)
                return { role, source: 'detected', baseUrl: exports.EMBEDDED, apiKey: '', model: gguf };
        }
    }
    if (role === 'vision') {
        if (settings.baseUrl?.trim() !== exports.EMBEDDED && VISION_RE.test(settings.model || '')) {
            return { role, source: 'default', baseUrl: settings.baseUrl, apiKey: settings.apiKey, model: settings.model };
        }
        return null;
    }
    return { role, source: 'default', baseUrl: settings.baseUrl, apiKey: settings.apiKey, model: settings.model };
}
async function requireRole(role, settings) {
    const cfg = await resolveRole(role, settings);
    if (!cfg)
        throw new VisionUnavailableError();
    return cfg;
}
async function askRole(role, settings, messages, options = {}) {
    const cfg = await requireRole(role, settings);
    return callModelChat({ ...cfg, temperature: options.temperature ?? 0.2 }, messages, options);
}
async function askRoleJson(role, settings, messages, schema, options = {}) {
    const cfg = await requireRole(role, settings);
    return callModelJson({ ...cfg, temperature: options.temperature ?? 0.1 }, messages, schema, options);
}
async function describeRoles(settings) {
    const roles = ['planner', 'action', 'vision', 'coder'];
    return Promise.all(roles.map(async (role) => {
        const cfg = await resolveRole(role, settings);
        return {
            role,
            model: cfg?.model ?? null,
            baseUrl: cfg?.baseUrl ?? null,
            source: cfg?.source ?? 'unavailable',
            local: cfg ? isLocalEndpoint(cfg.baseUrl) : true,
        };
    }));
}
function isLocalEndpoint(baseUrl) {
    if (baseUrl.trim() === exports.EMBEDDED)
        return true;
    try {
        const host = new URL(baseUrl).hostname.replace(/^\[|\]$/g, '');
        return host === 'localhost' || host === '::1' || host.endsWith('.localhost') || /^127\./.test(host);
    }
    catch {
        return false;
    }
}
class VisionUnavailableError extends Error {
    constructor() {
        super('No local vision model is available. Install one (for example "ollama pull qwen2.5vl") or set a Vision model in Settings.');
        this.name = 'VisionUnavailableError';
    }
}
exports.VisionUnavailableError = VisionUnavailableError;
/** Vision call. Never falls back to a text-only model pretending to see the frame. */
async function callVisionModel(settings, prompt, imageDataUrl, options = {}) {
    const image = imageDataUrl.startsWith('data:image/')
        ? imageDataUrl
        : `data:image/png;base64,${imageDataUrl}`;
    return askRole('vision', settings, [
        {
            role: 'user',
            content: [
                { type: 'text', text: prompt },
                { type: 'image_url', image_url: { url: image } },
            ],
        },
    ], options);
}
async function testModelConnection(config) {
    const start = Date.now();
    try {
        const reply = await callModelChat(config, [
            { role: 'system', content: 'Reply with exactly: OK' },
            { role: 'user', content: 'Ping' },
        ], { maxTokens: 16 });
        return {
            ok: true,
            message: `Connected (${reply.trim().slice(0, 40)})`,
            latencyMs: Date.now() - start,
        };
    }
    catch (err) {
        return {
            ok: false,
            message: err instanceof Error ? err.message : String(err),
            latencyMs: Date.now() - start,
        };
    }
}
