import path from 'node:path';
import { app } from 'electron';
import { JsonStore } from './jsonStore';

export interface ScheduledTask {
  id: string;
  name: string;
  instruction: string;
  /** every:30m | every:2h | every:1d | daily:09:00 | weekly:mon:09:00 | once:2026-11-24T10:00 */
  scheduleExpr: string;
  nextRunAt: number;
  lastRunAt?: number;
  enabled: boolean;
  lastResult?: string;
  lastStatus?: 'completed' | 'failed' | 'needs_approval';
  targetUrl?: string;
  createdAt: number;
}

export interface ScheduleRunResult {
  status: 'completed' | 'failed' | 'needs_approval';
  output: string;
}

export type ScheduleInput = Pick<ScheduledTask, 'name' | 'instruction' | 'scheduleExpr'> &
  Partial<Pick<ScheduledTask, 'id' | 'enabled' | 'targetUrl'>>;

const DAYS = ['sun', 'mon', 'tue', 'wed', 'thu', 'fri', 'sat'];
const MIN_INTERVAL_MS = 60_000;

/** Returns the next run time, or null when the expression is invalid or already past. */
export function calculateNextRun(scheduleExpr: string, fromTime = Date.now()): number | null {
  const expr = scheduleExpr.trim();

  const every = expr.match(/^every:(\d+)\s*(m|h|d)[a-z]*$/i);
  if (every) {
    const unit = { m: 60_000, h: 3_600_000, d: 86_400_000 }[every[2].toLowerCase() as 'm' | 'h' | 'd'];
    const ms = parseInt(every[1], 10) * unit;
    return ms >= MIN_INTERVAL_MS && ms <= 366 * 86_400_000 ? fromTime + ms : null;
  }

  const clock = expr.match(/^(?:daily|weekly:([a-z]{3})):(\d{1,2}):(\d{2})$/i);
  if (clock) {
    const hour = parseInt(clock[2], 10);
    const minute = parseInt(clock[3], 10);
    if (hour > 23 || minute > 59) return null;
    const d = new Date(fromTime);
    d.setHours(hour, minute, 0, 0);
    if (clock[1]) {
      const day = DAYS.indexOf(clock[1].toLowerCase());
      if (day < 0) return null;
      d.setDate(d.getDate() + ((day - d.getDay() + 7) % 7));
      if (d.getTime() <= fromTime) d.setDate(d.getDate() + 7);
    } else if (d.getTime() <= fromTime) {
      d.setDate(d.getDate() + 1);
    }
    return d.getTime();
  }

  if (/^once:/i.test(expr)) {
    const t = Date.parse(expr.slice(5));
    return !Number.isNaN(t) && t > fromTime ? t : null;
  }
  return null;
}

function parseClock(text: string): { hour: number; minute: number } | null {
  if (/\bnoon\b/i.test(text)) return { hour: 12, minute: 0 };
  if (/\bmidnight\b/i.test(text)) return { hour: 0, minute: 0 };
  const m = text.match(/\b(?:at\s+)?(\d{1,2})(?::(\d{2}))?\s*(am|pm)\b/i) || text.match(/\bat\s+(\d{1,2}):(\d{2})\b/i) || text.match(/\bat\s+(\d{1,2})\b/i);
  if (!m) return null;
  let hour = parseInt(m[1], 10);
  const minute = m[2] ? parseInt(m[2], 10) : 0;
  const mer = m[3]?.toLowerCase();
  if (mer === 'pm' && hour < 12) hour += 12;
  if (mer === 'am' && hour === 12) hour = 0;
  return hour <= 23 && minute <= 59 ? { hour, minute } : null;
}

const pad = (n: number) => String(n).padStart(2, '0');

/** Turns "every weekday…/every day at 9am check X" style requests into a schedule, or null. */
export function parseScheduleRequest(
  prompt: string,
  now = Date.now()
): { scheduleExpr: string; instruction: string; name: string } | null {
  const text = prompt.trim();
  const clockSrc = '(?:\\s+at\\s+(?:noon|midnight|\\d{1,2}(?::\\d{2})?\\s*(?:am|pm)?)|\\s+\\d{1,2}(?::\\d{2})?\\s*(?:am|pm))?';
  const time = parseClock(text);
  const at = (h: number) => `${pad(time?.hour ?? h)}:${pad(time?.minute ?? 0)}`;

  let expr: string | null = null;
  let phrase: RegExp | null = null;

  const every = text.match(/\bevery\s+(\d+)\s*(minutes?|mins?|hours?|hrs?|days?)\b/i);
  const single = text.match(/\b(?:every\s+(hour)|(hourly))\b/i);
  const weekly = text.match(/\bevery\s+(sun|mon|tues?|wed(?:nes)?|thu(?:rs)?|fri|sat(?:ur)?)(?:day)?\b/i);
  const daily = text.match(/\b(?:every\s+(?:single\s+)?(day|morning|afternoon|evening|night)|daily)\b/i);
  const tomorrow = text.match(/\btomorrow(?:\s+(morning|afternoon|evening|night))?\b/i);
  const inMatch = text.match(/\bin\s+(\d+)\s*(minutes?|mins?|hours?|hrs?|days?)\b/i);
  if (every) {
    expr = `every:${every[1]}${every[2][0].toLowerCase()}`;
    phrase = /\bevery\s+\d+\s*(?:minutes?|mins?|hours?|hrs?|days?)\b/i;
  } else if (single) {
    expr = 'every:1h';
    phrase = /\b(?:every\s+hour|hourly)\b/i;
  } else if (weekly) {
    expr = `weekly:${weekly[1].slice(0, 3).toLowerCase()}:${at(9)}`;
    phrase = new RegExp(`\\b(?:on\\s+)?every\\s+(?:sun|mon|tues?|wed(?:nes)?|thu(?:rs)?|fri|sat(?:ur)?)(?:day)?\\b${clockSrc}`, 'i');
  } else if (daily) {
    const part = daily[1]?.toLowerCase();
    expr = `daily:${at(part === 'afternoon' ? 14 : part === 'evening' ? 18 : part === 'night' ? 21 : 9)}`;
    phrase = new RegExp(`\\b(?:every\\s+(?:single\\s+)?(?:day|morning|afternoon|evening|night)|daily)\\b${clockSrc}`, 'i');
  } else if (tomorrow && /\b(remind|schedule)\b/i.test(text)) {
    const d = new Date(now);
    d.setDate(d.getDate() + 1);
    const part = tomorrow[1]?.toLowerCase();
    expr = `once:${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}T${at(part === 'afternoon' ? 14 : part === 'evening' ? 18 : 9)}`;
    phrase = new RegExp(`\\btomorrow(?:\\s+(?:morning|afternoon|evening|night))?\\b${clockSrc}`, 'i');
  } else if (inMatch && /\b(remind|schedule)\b/i.test(text)) {
    const unit = { m: 60_000, h: 3_600_000, d: 86_400_000 }[inMatch[2][0].toLowerCase() as 'm' | 'h' | 'd'];
    const d = new Date(now + parseInt(inMatch[1], 10) * unit);
    expr = `once:${d.toISOString()}`;
    phrase = /\bin\s+\d+\s*(?:minutes?|mins?|hours?|hrs?|days?)\b/i;
  }
  if (!expr || !phrase || calculateNextRun(expr, now) === null) return null;

  // "every day" in the middle of a sentence is usually about the topic, not a request to repeat.
  const m = text.match(phrase);
  if (!m || m.index === undefined) return null;
  const explicit = /^\s*(?:please\s+|can you\s+|could you\s+)*(?:remind me|schedule)\b/i.test(text);
  const atStart = /^(?:please|can you|could you|on|at [\w: ]+)?[\s,]*$/i.test(text.slice(0, m.index));
  const atEnd = /^[\s.!,]*(?:at\s+[\w: ]+)?[\s.!]*$/i.test(text.slice(m.index + m[0].length));
  if (!explicit && !atStart && !(atEnd && !/^(?:what|why|how|who|when|where|is|are|does|do|did)\b/i.test(text))) return null;

  const instruction = text
    .replace(phrase, ' ')
    .replace(/\bat\s+(?:noon|midnight|\d{1,2}(?::\d{2})?\s*(?:am|pm))\b/i, ' ')
    .replace(/^\s*(?:please\s+)?(?:schedule(?:\s+a\s+task)?(?:\s+to)?)\b\s*:?\s*/i, '')
    .replace(/\s{2,}/g, ' ')
    .replace(/^[\s,:-]+|[\s,]+$/g, '');
  if (instruction.length < 3) return null;
  return { scheduleExpr: expr, instruction, name: instruction.slice(0, 60) };
}

export class TaskScheduler {
  private store: JsonStore<ScheduledTask[]>;
  private timer: NodeJS.Timeout | null = null;
  private initial: NodeJS.Timeout | null = null;
  private onTrigger: ((task: ScheduledTask) => Promise<ScheduleRunResult>) | null = null;
  private onChange: (() => void) | null = null;
  private running = new Set<string>();
  private isProcessing = false;

  constructor(customPath?: string) {
    this.store = new JsonStore<ScheduledTask[]>(
      () => customPath || path.join(app.getPath('userData'), 'scheduled_tasks.json'),
      () => [],
      Array.isArray
    );
  }

  public setOnTrigger(cb: (task: ScheduledTask) => Promise<ScheduleRunResult>): void {
    this.onTrigger = cb;
  }

  public setOnChange(cb: () => void): void {
    this.onChange = cb;
  }

  private async persist(): Promise<void> {
    await this.store.save();
    this.onChange?.();
  }

  public async getAllTasks(): Promise<ScheduledTask[]> {
    return (await this.store.load()).map((t) => ({ ...t }));
  }

  public async scheduleTask(input: ScheduleInput): Promise<ScheduledTask> {
    const instruction = String(input?.instruction ?? '').trim();
    const scheduleExpr = String(input?.scheduleExpr ?? '').trim();
    if (!instruction) throw new Error('A scheduled task needs an instruction.');
    const nextRunAt = calculateNextRun(scheduleExpr);
    if (nextRunAt === null) {
      throw new Error(
        'Invalid schedule. Use every:30m, every:2h, daily:09:00, weekly:mon:09:00, or once:2026-11-24T10:00 (in the future).'
      );
    }
    const list = await this.store.load();
    const existing = input.id ? list.find((t) => t.id === input.id) : undefined;
    const fields = {
      name: String(input.name ?? '').trim() || instruction.slice(0, 60),
      instruction,
      scheduleExpr,
      targetUrl: input.targetUrl,
      enabled: input.enabled ?? true,
      nextRunAt,
    };
    if (existing) {
      Object.assign(existing, fields);
      await this.persist();
      return { ...existing };
    }
    const created: ScheduledTask = {
      id: `sched-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
      createdAt: Date.now(),
      ...fields,
    };
    list.unshift(created);
    await this.persist();
    return { ...created };
  }

  public async cancelTask(id: string): Promise<boolean> {
    const list = await this.store.load();
    const idx = list.findIndex((t) => t.id === id);
    if (idx === -1) return false;
    list.splice(idx, 1);
    await this.persist();
    return true;
  }

  public async toggleTask(id: string, enabled: boolean): Promise<ScheduledTask | null> {
    const task = (await this.store.load()).find((t) => t.id === id);
    if (!task) return null;
    if (enabled) {
      const next = calculateNextRun(task.scheduleExpr);
      if (next === null) throw new Error('This one-off task is already in the past. Edit its time first.');
      task.nextRunAt = next;
    }
    task.enabled = enabled;
    await this.persist();
    return { ...task };
  }

  public async runTaskNow(id: string): Promise<string> {
    const task = (await this.store.load()).find((t) => t.id === id);
    if (!task) throw new Error('Scheduled task not found.');
    return (await this.execute(task, false)).output;
  }

  public start(pollIntervalMs = 30_000): void {
    this.stop();
    this.timer = setInterval(() => void this.checkNow(), pollIntervalMs);
    this.initial = setTimeout(() => void this.checkNow(), Math.min(5000, pollIntervalMs));
  }

  public stop(): void {
    if (this.timer) clearInterval(this.timer);
    if (this.initial) clearTimeout(this.initial);
    this.timer = this.initial = null;
  }

  private async execute(task: ScheduledTask, advance: boolean): Promise<ScheduleRunResult> {
    if (!this.onTrigger) throw new Error('No trigger handler attached to TaskScheduler');
    if (this.running.has(task.id)) return { status: 'failed', output: 'Already running.' };
    this.running.add(task.id);
    try {
      if (advance) {
        // Advance before running so a crash mid-run cannot cause an immediate re-run loop.
        const next = calculateNextRun(task.scheduleExpr);
        if (next === null) task.enabled = false;
        else task.nextRunAt = next;
        await this.persist();
      }
      let result: ScheduleRunResult;
      try {
        result = await this.onTrigger({ ...task });
      } catch (err) {
        result = { status: 'failed', output: err instanceof Error ? err.message : String(err) };
      }
      task.lastRunAt = Date.now();
      task.lastStatus = result.status;
      task.lastResult = result.output.slice(0, 2000);
      await this.persist();
      return result;
    } finally {
      this.running.delete(task.id);
    }
  }

  public async checkNow(): Promise<void> {
    if (this.isProcessing) return;
    this.isProcessing = true;
    try {
      const due = (await this.store.load()).filter((t) => t.enabled && t.nextRunAt <= Date.now());
      for (const task of due) await this.execute(task, true);
    } catch (err) {
      console.error('[TaskScheduler]', err);
    } finally {
      this.isProcessing = false;
    }
  }
}

export const taskScheduler = new TaskScheduler();
