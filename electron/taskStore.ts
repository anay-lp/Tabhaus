import path from 'node:path';
import { app } from 'electron';
import { JsonStore } from './jsonStore';
import type { TaskPlan } from './orchestrator';

const store = new JsonStore<TaskPlan[]>(() => path.join(app.getPath('userData'), 'tasks.json'), () => [], Array.isArray);

/** Writes a task down as it runs, so closing the app does not lose it. */
export async function saveTask(plan: TaskPlan): Promise<void> {
  const rest = (await store.load()).filter((p) => p.id !== plan.id);
  await store.replace([structuredClone(plan), ...rest].slice(0, 30));
}

/** The last task, if it stopped partway and is recent. */
export async function unfinishedTask(): Promise<TaskPlan | null> {
  const [last] = await store.load();
  const age = Date.now() - Number(last?.id.match(/^plan-(\d+)/)?.[1] ?? 0);
  return last && last.status !== 'completed' && last.tasks.some((t) => t.status !== 'completed') && age < 7 * 86_400_000 ? last : null;
}

export async function dismissTask(id: string): Promise<void> {
  await store.replace((await store.load()).filter((p) => p.id !== id));
}
