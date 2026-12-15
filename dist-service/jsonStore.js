"use strict";
var __importDefault = (this && this.__importDefault) || function (mod) {
    return (mod && mod.__esModule) ? mod : { "default": mod };
};
Object.defineProperty(exports, "__esModule", { value: true });
exports.JsonStore = void 0;
const promises_1 = __importDefault(require("node:fs/promises"));
const node_path_1 = __importDefault(require("node:path"));
/**
 * Small JSON file store: serialized atomic writes (tmp + rename) and corrupt-file quarantine,
 * so a crash mid-write or a bad edit never silently wipes user data.
 */
class JsonStore {
    resolvePath;
    fallback;
    isValid;
    cache = null;
    loading = null;
    chain = Promise.resolve();
    constructor(resolvePath, fallback, isValid) {
        this.resolvePath = resolvePath;
        this.fallback = fallback;
        this.isValid = isValid;
    }
    get filePath() {
        return this.resolvePath();
    }
    async load() {
        if (this.cache)
            return this.cache;
        if (!this.loading) {
            this.loading = this.read().then((v) => {
                this.cache = v;
                this.loading = null;
                return v;
            });
        }
        return this.loading;
    }
    async replace(value) {
        this.cache = value;
        await this.save();
    }
    save() {
        const run = async () => {
            if (this.cache === null)
                return;
            const file = this.filePath;
            await promises_1.default.mkdir(node_path_1.default.dirname(file), { recursive: true });
            const tmp = `${file}.${process.pid}.tmp`;
            await promises_1.default.writeFile(tmp, JSON.stringify(this.cache, null, 2), { encoding: 'utf-8', mode: 0o600 });
            await promises_1.default.rename(tmp, file);
        };
        const next = this.chain.then(run, run);
        this.chain = next.catch(() => { });
        return next;
    }
    async read() {
        let raw;
        try {
            raw = await promises_1.default.readFile(this.filePath, 'utf-8');
        }
        catch {
            return this.fallback();
        }
        try {
            const parsed = JSON.parse(raw);
            if (this.isValid(parsed))
                return parsed;
        }
        catch {
            // fall through to quarantine
        }
        await promises_1.default.rename(this.filePath, `${this.filePath}.corrupt-${Date.now()}`).catch(() => { });
        return this.fallback();
    }
}
exports.JsonStore = JsonStore;
