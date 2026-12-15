"use strict";
var __importDefault = (this && this.__importDefault) || function (mod) {
    return (mod && mod.__esModule) ? mod : { "default": mod };
};
Object.defineProperty(exports, "__esModule", { value: true });
exports.saveTask = saveTask;
exports.unfinishedTask = unfinishedTask;
exports.dismissTask = dismissTask;
const node_path_1 = __importDefault(require("node:path"));
const env_1 = require("./env");
const jsonStore_1 = require("./jsonStore");
const store = new jsonStore_1.JsonStore(() => node_path_1.default.join((0, env_1.userDataDir)(), 'tasks.json'), () => [], Array.isArray);
/** Writes a task down as it runs, so closing the app does not lose it. */
async function saveTask(plan) {
    const rest = (await store.load()).filter((p) => p.id !== plan.id);
    await store.replace([structuredClone(plan), ...rest].slice(0, 30));
}
/** The last task, if it stopped partway and is recent. */
async function unfinishedTask() {
    const [last] = await store.load();
    const age = Date.now() - Number(last?.id.match(/^plan-(\d+)/)?.[1] ?? 0);
    return last && last.status !== 'completed' && last.tasks.some((t) => t.status !== 'completed') && age < 7 * 86_400_000 ? last : null;
}
async function dismissTask(id) {
    await store.replace((await store.load()).filter((p) => p.id !== id));
}
