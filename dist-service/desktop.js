"use strict";
var __importDefault = (this && this.__importDefault) || function (mod) {
    return (mod && mod.__esModule) ? mod : { "default": mod };
};
Object.defineProperty(exports, "__esModule", { value: true });
exports.openPath = openPath;
exports.showItemInFolder = showItemInFolder;
exports.openExternal = openExternal;
exports.notify = notify;
const node_child_process_1 = require("node:child_process");
const node_fs_1 = __importDefault(require("node:fs"));
const node_path_1 = __importDefault(require("node:path"));
const platform_1 = require("./platform");
/** Opening files, folders and links with the computer's own apps, and desktop notifications. */
const quiet = (cmd, args) => new Promise((resolve, reject) => {
    const p = (0, node_child_process_1.spawn)(cmd, args, { detached: true, stdio: 'ignore', windowsHide: true });
    p.once('error', reject);
    p.once('spawn', () => {
        p.unref();
        resolve();
    });
});
/** Opens a file or folder in its default app. Resolves to '' on success, like Electron's shell.openPath. */
async function openPath(target) {
    if (!node_fs_1.default.existsSync(target))
        return `${target} does not exist.`;
    try {
        if (platform_1.isMac)
            await quiet('open', [target]);
        // explorer.exe opens files with their default app too, and never runs them as commands.
        else if (platform_1.isWindows)
            await quiet('explorer.exe', [target]);
        else
            await quiet('xdg-open', [target]);
        return '';
    }
    catch (err) {
        return err instanceof Error ? err.message : String(err);
    }
}
/** Shows a file selected in Finder, Explorer or the Linux file manager. */
async function showItemInFolder(target) {
    if (platform_1.isMac)
        return quiet('open', ['-R', target]);
    if (platform_1.isWindows)
        return quiet('explorer.exe', [`/select,${target}`]);
    await openPath(node_path_1.default.dirname(target));
}
/** Opens an http(s) link in the default browser. Anything else is refused. */
async function openExternal(url) {
    if (!/^https?:\/\//i.test(url))
        throw new Error('Only web links can be opened.');
    if (platform_1.isMac)
        return quiet('open', [url]);
    // rundll32 hands the link to the default browser without a shell, so & and ^ in it are safe.
    if (platform_1.isWindows)
        return quiet('rundll32.exe', ['url.dll,FileProtocolHandler', url]);
    return quiet('xdg-open', [url]);
}
/** A desktop notification. Best effort: a computer without a notifier just skips it. */
function notify(title, body) {
    if (process.env.AGENT_BROWSER_TEST)
        return;
    const t = title.slice(0, 120);
    const b = body.replace(/[#*_`]/g, '').slice(0, 180);
    const done = () => { };
    if (platform_1.isMac) {
        // Passed as arguments, never pasted into the script, so a quote in a task name cannot break out.
        (0, node_child_process_1.execFile)('osascript', ['-e', 'on run argv', '-e', 'display notification (item 2 of argv) with title (item 1 of argv)', '-e', 'end run', t, b], done);
    }
    else if (platform_1.isWindows) {
        const script = [
            '$t=[Environment]::GetEnvironmentVariable("TABHAUS_NOTE_TITLE");$b=[Environment]::GetEnvironmentVariable("TABHAUS_NOTE_BODY")',
            '[Windows.UI.Notifications.ToastNotificationManager,Windows.UI.Notifications,ContentType=WindowsRuntime]|Out-Null',
            '$x=[Windows.UI.Notifications.ToastNotificationManager]::GetTemplateContent([Windows.UI.Notifications.ToastTemplateType]::ToastText02)',
            '$n=$x.GetElementsByTagName("text");$n.Item(0).AppendChild($x.CreateTextNode($t))|Out-Null;$n.Item(1).AppendChild($x.CreateTextNode($b))|Out-Null',
            '[Windows.UI.Notifications.ToastNotificationManager]::CreateToastNotifier("Tabhaus").Show([Windows.UI.Notifications.ToastNotification]::new($x))',
        ].join(';');
        (0, node_child_process_1.execFile)('powershell.exe', ['-NoProfile', '-NonInteractive', '-Command', script], { windowsHide: true, env: { ...process.env, TABHAUS_NOTE_TITLE: t, TABHAUS_NOTE_BODY: b } }, done);
    }
    else if ((0, platform_1.findOnPath)('notify-send')) {
        (0, node_child_process_1.execFile)('notify-send', ['--app-name=Tabhaus', t, b], done);
    }
}
