import { execFile, spawn } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { findOnPath, isMac, isWindows } from './platform';
import { userDataDir } from './env';

/** Opening files, folders and links with the computer's own apps, and desktop notifications. */

const quiet = (cmd: string, args: string[]): Promise<void> =>
  new Promise((resolve, reject) => {
    const p = spawn(cmd, args, { detached: true, stdio: 'ignore', windowsHide: true });
    p.once('error', reject);
    p.once('spawn', () => {
      p.unref();
      resolve();
    });
  });

/** In tests nothing opens: the target is written to a log the tests read instead. */
function testOpen(target: string): boolean {
  if (!process.env.AGENT_BROWSER_TEST) return false;
  try {
    fs.appendFileSync(path.join(userDataDir(), 'opened-in-tests.log'), `${target}\n`);
  } catch {
    // The log is only for tests.
  }
  return true;
}

/** Opens a file or folder in its default app. Resolves to '' on success, like Electron's shell.openPath. */
export async function openPath(target: string): Promise<string> {
  if (!fs.existsSync(target)) return `${target} does not exist.`;
  if (testOpen(target)) return '';
  try {
    if (isMac) await quiet('open', [target]);
    // explorer.exe opens files with their default app too, and never runs them as commands.
    else if (isWindows) await quiet('explorer.exe', [target]);
    else await quiet('xdg-open', [target]);
    return '';
  } catch (err) {
    return err instanceof Error ? err.message : String(err);
  }
}

/** Shows a file selected in Finder, Explorer or the Linux file manager. */
export async function showItemInFolder(target: string): Promise<void> {
  if (testOpen(target)) return;
  if (isMac) return quiet('open', ['-R', target]);
  if (isWindows) return quiet('explorer.exe', [`/select,${target}`]);
  await openPath(path.dirname(target));
}

/** Opens an http(s) link in the default browser. Anything else is refused. */
export async function openExternal(url: string): Promise<void> {
  if (!/^https?:\/\//i.test(url)) throw new Error('Only web links can be opened.');
  if (testOpen(url)) return;
  if (isMac) return quiet('open', [url]);
  // rundll32 hands the link to the default browser without a shell, so & and ^ in it are safe.
  if (isWindows) return quiet('rundll32.exe', ['url.dll,FileProtocolHandler', url]);
  return quiet('xdg-open', [url]);
}

/** A desktop notification. Best effort: a computer without a notifier just skips it. */
export function notify(title: string, body: string): void {
  if (process.env.AGENT_BROWSER_TEST) return;
  const t = title.slice(0, 120);
  const b = body.replace(/[#*_`]/g, '').slice(0, 180);
  const done = () => {};
  if (isMac) {
    // Passed as arguments, never pasted into the script, so a quote in a task name cannot break out.
    execFile('osascript', ['-e', 'on run argv', '-e', 'display notification (item 2 of argv) with title (item 1 of argv)', '-e', 'end run', t, b], done);
  } else if (isWindows) {
    const script = [
      '$t=[Environment]::GetEnvironmentVariable("TABHAUS_NOTE_TITLE");$b=[Environment]::GetEnvironmentVariable("TABHAUS_NOTE_BODY")',
      '[Windows.UI.Notifications.ToastNotificationManager,Windows.UI.Notifications,ContentType=WindowsRuntime]|Out-Null',
      '$x=[Windows.UI.Notifications.ToastNotificationManager]::GetTemplateContent([Windows.UI.Notifications.ToastTemplateType]::ToastText02)',
      '$n=$x.GetElementsByTagName("text");$n.Item(0).AppendChild($x.CreateTextNode($t))|Out-Null;$n.Item(1).AppendChild($x.CreateTextNode($b))|Out-Null',
      '[Windows.UI.Notifications.ToastNotificationManager]::CreateToastNotifier("Tabhaus").Show([Windows.UI.Notifications.ToastNotification]::new($x))',
    ].join(';');
    execFile('powershell.exe', ['-NoProfile', '-NonInteractive', '-Command', script], { windowsHide: true, env: { ...process.env, TABHAUS_NOTE_TITLE: t, TABHAUS_NOTE_BODY: b } }, done);
  } else if (findOnPath('notify-send')) {
    execFile('notify-send', ['--app-name=Tabhaus', t, b], done);
  }
}
