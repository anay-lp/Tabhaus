<p align="center"><img src="assets/logo.svg" width="96" alt="Tabhaus logo"></p>

# Tabhaus

A private AI agent that lives in your browser's side panel and does its thinking on your own computer. You bring the model: Ollama, llama.cpp, LM Studio, or any OpenAI-compatible endpoint.

Ask it to do things on the web ("find the cheapest flight to Denver next Friday", "summarize this thread", "what's due this week on my course site") and it plans, opens pages, reads, clicks and types in a background tab while you watch. Anything that sends, submits, buys or deletes stops and asks you first.

![Tabhaus reading a Hacker News thread with Gemma 4 26B on a MacBook (2x speed)](assets/demo.gif)

*Gemma 4 26B via Ollama on a 24 GB MacBook, shown at 2x (Tabhaus 0.1.5). The task itself took under a minute.*

> *Tabhaus*: your browser tabs, at home on your own machine. The logo is a browser tab shaped like a house, with the cursor your agent drives. (Formerly called Ingle.)

**Status:** early. Runs on macOS, Windows and Linux; macOS is the most tested (see [Limitations](#limitations)).

## Download

Click the installer for your computer. Each link downloads the newest release.

| Computer | Download |
|---|---|
| Windows 10/11 | [Tabhaus-Setup.exe](https://github.com/anay-lp/Tabhaus/releases/latest/download/Tabhaus-Setup.exe) |
| Mac with Apple silicon (M1 and later) | [Tabhaus-mac-arm64.dmg](https://github.com/anay-lp/Tabhaus/releases/latest/download/Tabhaus-mac-arm64.dmg) |
| Intel Mac | [Tabhaus-mac-x64.dmg](https://github.com/anay-lp/Tabhaus/releases/latest/download/Tabhaus-mac-x64.dmg) |
| Linux | [Tabhaus-linux-x86_64.AppImage](https://github.com/anay-lp/Tabhaus/releases/latest/download/Tabhaus-linux-x86_64.AppImage) or [Tabhaus-linux-amd64.deb](https://github.com/anay-lp/Tabhaus/releases/latest/download/Tabhaus-linux-amd64.deb) (Debian, Ubuntu) |

Older versions and release notes are on the [Releases](https://github.com/anay-lp/Tabhaus/releases) page.

Open it and a setup window walks you through the two steps: a model, and adding the extension to Edge or Chrome.

- **Models are found for you.** Tabhaus uses models you already have in Ollama, LM Studio, Jan, GPT4All, the Hugging Face cache or Downloads, and starts Ollama when needed.
- **No model yet? It suggests one that fits.** The setup window checks your computer's memory, graphics card, system and free disk space, then recommends up to three models that will run well on it, best first. Each comes with step-by-step instructions: the `ollama pull` command to copy (or a **Download now** button once Ollama is installed), or a direct link to the `.gguf` file on Hugging Face. Downloaded models are picked up by themselves. In the full app window the same list is under **Settings > AI & Models > Suggest models for this computer**.
- **The builds are not code-signed yet.** Windows shows "Windows protected your PC": click **More info**, then **Run anyway**. On a Mac, if it says Tabhaus can't be opened, go to **System Settings > Privacy & Security** and click **Open Anyway**. The AppImage needs FUSE (`sudo apt install libfuse2` on Ubuntu 22.04 and later); the .deb does not.

To build from source instead, follow the steps below.

## How is Tabhaus different?

- **From Comet, Perplexity and other cloud agents:** the model runs on your computer. Pages you visit, your history and your memory are not sent to anyone's servers.
- **From BrowserOS and other agent browsers:** Tabhaus is not a new browser. It is an extension in the Edge or Chrome you already use, with your bookmarks, extensions and sign-ins.
- **From Nanobrowser and other agent extensions:** the work happens in a local service, not inside the extension, so it can keep memory, run schedules, and run scripts in a sandbox. Anything that sends, submits, buys or deletes waits for your approval.

## FAQ

**Does anything leave my computer?** Only the requests to the websites you ask it to visit, and to a cloud model if you choose to configure one.

**Which model should I use?** Gemma 4 26B (`gemma4:26b-a4b-it-qat` in Ollama) plans well on a Mac or PC with 24 GB of memory or more. Smaller models handle short tasks but stall on long ones. If you have no model yet, the setup window suggests ones that fit your computer, and the table in [Start a model](#1-start-a-model) lists them all. Please share what works for you in a model report issue.

**Can a web page take over the agent (prompt injection)?** Page text is treated as data, and instructions aimed at the agent are removed before the model sees them. Actions that send, submit, buy or delete still need your approval. This reduces the risk; no defence against prompt injection is complete.

**Why does the browser show "started debugging this browser"?** That is how the extension drives a tab. The bar stays while a task runs, so you always know when the agent is in control.

**Why does my computer warn about the installer?** The builds are not code-signed yet. See [Download](#download) for how to open them.

## How it works

```
Edge / Chrome side panel  ──native messaging──▶  Tabhaus service (Electron, headless)  ──HTTP──▶  your model
 (chrome/extension)                               (electron/)                                  (Ollama, llama.cpp…)
```

- The **extension** is a thin bridge. It shows the panel and, while a task runs, drives one tab through the browser's debugger API (the browser shows its "started debugging" bar the whole time).
- The **service** is where the agent lives: planning, page reading, approvals, memory, schedules, a sandbox for scripts. The extension starts it when you open the panel. It can also run as a full standalone browser window (`npm start`).
- The **model** is whatever OpenAI-compatible server you point it at. Nothing is sent to a cloud model unless you configure one yourself.

## Requirements

- macOS 13+ (Apple silicon recommended), Windows 10/11, or a recent 64-bit Linux desktop
- Node.js 22+ and git
- On Linux, [bubblewrap](https://github.com/containers/bubblewrap) (`sudo apt install bubblewrap`, `sudo dnf install bubblewrap`) so the agent can run scripts in a sandbox
- 24 GB of memory or more is comfortable for the default model; on 16 GB or less, pick a smaller one (step 1)
- Microsoft Edge or Google Chrome 116+
- A local model server. The default is [Ollama](https://ollama.com) with Gemma 4 26B (about 14 GB of memory). Smaller models work, with weaker planning.

## Setup

### 1. Start a model

Pick one.

**Ollama (default)**

- macOS: `brew install ollama`, or the app from [ollama.com/download](https://ollama.com/download)
- Windows: the installer from [ollama.com/download](https://ollama.com/download)
- Linux: `curl -fsSL https://ollama.com/install.sh | sh`

Then pull the model (a download of many gigabytes):

```bash
ollama pull gemma4:26b-a4b-it-qat
```

Tabhaus starts `ollama serve` itself if it is installed and not already running. It asks Ollama for a 16K-token context on every request, so an Ollama you already run (the Ollama app defaults to 4K, too small for agent steps) works without changing its settings. Not sure what fits? The setup window recommends models for your computer (see below), or use this table. "Memory" means unified memory on Apple silicon, video memory on a PC with a graphics card, and RAM otherwise.

| Memory | Model | Ollama | GGUF file |
|---|---|---|---|
| 24 GB+ (default) | Gemma 4 26B | `ollama pull gemma4:26b-a4b-it-qat` | [gemma-4-26B-A4B-it-Q4_0.gguf](https://huggingface.co/ggml-org/gemma-4-26B-A4B-it-GGUF) (14.6 GB) |
| 32 GB+ | Gemma 4 31B | `ollama pull gemma4:31b-it-qat` | [gemma-4-31B-it-Q4_0.gguf](https://huggingface.co/ggml-org/gemma-4-31B-it-GGUF) (18 GB) |
| 32 GB+ | Qwen 3.5 27B | `ollama pull qwen3.5:27b-q4_K_M` | [Qwen3.5-27B-Q4_K_M.gguf](https://huggingface.co/unsloth/Qwen3.5-27B-GGUF) (16.7 GB) |
| 12–16 GB | Gemma 4 12B | `ollama pull gemma4:12b-it-qat` | [gemma-4-12B-it-Q4_0.gguf](https://huggingface.co/ggml-org/gemma-4-12B-it-GGUF) (7.2 GB) |
| 10–16 GB | Qwen 3.5 9B | `ollama pull qwen3.5:9b-q4_K_M` | [Qwen3.5-9B-Q4_K_M.gguf](https://huggingface.co/unsloth/Qwen3.5-9B-GGUF) (5.7 GB) |
| 8–12 GB | Gemma 4 E4B | `ollama pull gemma4:e4b-it-qat` | [gemma-4-E4B-it-Q4_0.gguf](https://huggingface.co/ggml-org/gemma-4-E4B-it-GGUF) (4.6 GB) |
| 8 GB or less | Gemma 4 E2B | `ollama pull gemma4:e2b-it-qat` | [gemma-4-E2B-it-Q4_0.gguf](https://huggingface.co/ggml-org/gemma-4-E2B-it-GGUF) (2.8 GB) |

Gemma 4 26B is a mixture-of-experts model (only 4B parameters work at a time), so it stays quick even when it does not fit entirely on a graphics card. On a PC with an 8 GB card and 32 GB of RAM it is still the best pick.

**How the recommendation works:** a model fits when its download plus about 1–1.5 GB for the conversation fits in roughly 75% of unified memory (Apple silicon), 95% of video memory (NVIDIA or AMD card with 4 GB or more), or 70% of RAM (no usable graphics card; Intel Macs count here, because Ollama runs on the CPU there). Tabhaus picks the strongest model that fits without being slow, and warns when free disk space is short. Graphics cards are read with `nvidia-smi`, the Windows registry, `/sys/class/drm` on Linux, and `system_profiler` on Intel Macs; nothing is sent anywhere. The list lives in `electron/modelAdvisor.ts`.

**llama.cpp**

```bash
llama-server -m /path/to/model.gguf --port 8080 --jinja -c 16384
```

**LM Studio**: load a model and start its local server (port 1234).

**Embedded (no server):** drop a `.gguf` file in `models/` (or the models folder the setup window opens, or Downloads) and Tabhaus runs it with its built-in engine. To choose one by hand, set the base URL to `local://embedded`.

### 2. Install and build

```bash
git clone https://github.com/anay-lp/tabhaus.git
```

```bash
cd tabhaus && npm install && npm run build
```

The first `npm start` downloads Electron (about 100 MB), so it takes a minute. `npm start` rebuilds every time; that is expected.

### 3. Choose your model

Either open the app (`npm start`) and go to **Settings > AI & Models**, or set environment variables before the first run (`export TABHAUS_MODEL=qwen3:8b` on macOS and Linux, `$env:TABHAUS_MODEL = "qwen3:8b"` in Windows PowerShell):

| Variable | Default | Example |
|---|---|---|
| `TABHAUS_BASE_URL` | `http://localhost:11434/v1` | `http://localhost:8080/v1` |
| `TABHAUS_MODEL` | `gemma4:26b-a4b-it-qat` | `qwen3:8b` |
| `TABHAUS_API_KEY` | empty | only if your endpoint needs one |

The old `INGLE_*` names still work.

Settings saved in the app win over these variables. With auto-detect on (the default), Tabhaus also finds Ollama, llama-server and LM Studio running on this computer and can use a separate vision or coding model for those steps. Seeing screenshots needs a vision-capable model.

> Ollama tip: some default tags reject structured output (HTTP 501). If planning fails, use a `-qat` or other GGUF-based tag.

### 4. Connect the browser extension

1. Open `edge://extensions` (or `chrome://extensions`), turn on **Developer mode**, click **Load unpacked**, and pick the `chrome/extension` folder.
2. Register the local connector once, then quit the app window that opens. Use the line for your browser:

   ```bash
   npm start -- --connect-edge
   ```

   ```bash
   npm start -- --connect-chrome
   ```

   On macOS and Linux this writes a small file into the browser's settings folder. On Windows it adds a registry entry for your user (`HKCU\Software\Microsoft\Edge\NativeMessagingHosts` or `HKCU\Software\Google\Chrome\NativeMessagingHosts`); no administrator rights are needed. Chromium on Linux uses `--connect-chromium`.

3. Click the Tabhaus icon in the toolbar to open the side panel. From now on the panel starts the service by itself.

The connector points at this folder. If you move or re-clone it, run step 2 again.

**Troubleshooting**

- *The panel says the service is offline:* run the registration step again, then fully quit and reopen the browser.
- *Planning fails or the model returns HTTP 501:* use a `-qat` or other GGUF-based Ollama tag (see the tip in step 3).
- *Tasks stall after a step or two:* the model is probably too small; try a larger one.

## Asking for complicated things

You can ask in one go for work with several parts, limits and loose wording. What the agent does with it:

- **Every part gets a step.** "Research the 5 best keyboards under $80 and put them in a spreadsheet" researches, then builds the spreadsheet, then checks the file. "Summarize this page and email it to Sam" reads the page first, then writes the email. "Update plugins on acme.com and bobsbakery.com, then email me a summary" updates the sites, then sends the report.
- **Your limits are kept.** Budgets, dates, counts, "skip X", "only Y", "ask me first" and "don't book" are written down before it starts, shown in the log as *Keeping to: …*, followed on every step, and checked before it says it is done. "Find" or "tell me" means it reports back; it does not buy or book.
- **It asks before it starts, not halfway.** Tasks that act for you (book, register, apply, fill in a form) ask up front for details only you know, such as a date or a delivery address. It never asks for passwords or card numbers, and it does not ask for what you already said or what it already knows.
- **"It" and "that" are read from the chat.** "Buy the cheapest one" or "make it shorter" right after a list or a draft means that list or draft. When nothing earlier explains it, the agent asks what you mean instead of guessing.
- **School work and client sites.** "What's due before Friday?", "anything overdue on Moodle?" and "what's due this weekend?" list the right window. For WordPress, sites can be named without `https://`, "except acme.com" leaves that site alone, and conditions it cannot check itself ("skip any that run WooCommerce") are quoted back on the approval card so you can untick those sites.

## Safety model

- **Approvals.** Sending, submitting, buying, deleting, and calls to MCP tools pause for your OK. "Turbo" skips approvals for ordinary steps, but graded coursework and some site updates still ask. Scheduled runs never use Turbo.
- **Homework.** On graded sites (WebAssign, Gradescope, quiz attempts) the agent explains and checks; it never types into answer boxes or submits.
- **Untrusted pages.** Page text is treated as data. Instructions aimed at the agent inside a page are blanked before the model sees them.
- **Script sandbox.** Code the agent writes runs in its own workspace, with no network and no access to your files unless you approve a folder. macOS uses its built-in sandbox and Linux uses bubblewrap. **On Windows, scripts are turned off** until there is a sandbox there, and on Linux without bubblewrap they are off too: the agent says so instead of running code unprotected.
- **Your data stays local.** Settings, history, memory and saved passwords live in the app's data folder: `~/Library/Application Support/agent-browser/` on macOS, `%APPDATA%\agent-browser\` on Windows, `~/.config/agent-browser/` on Linux. Saved passwords are encrypted with your operating system's credential store: Keychain on macOS, DPAPI on Windows, and the Secret Service (GNOME Keyring or KWallet) on Linux. On a Linux desktop with no keyring running they are stored unencrypted, so install one if you save passwords.

## Development

```bash
npm run dev          # Vite + Electron with reload
```

```bash
npm test             # typecheck, build, unit tests, Electron end-to-end suite (fake model, local fixture sites)
```

```bash
AB_MODEL=gemma4:26b-a4b-it-qat npm run test:live   # real model against the real web
```

```bash
AB_MODEL=gemma4:26b-a4b-it-qat npm run test:eval   # hard, multi-step and vague requests against a real model
```

The eval checks what the model understands before it touches a page: the plan for each request, the questions it asks first, the limits it writes down, and how it reads "it" or "the cheapest one". Add `EVAL_OUT=results.md` for a table of every answer, and `AB_BASE_URL=http://host:port/v1` for a server other than Ollama on this computer. Run `npm run build` first. The same requests are checked without a model in `tests/unit/hardTasks.test.cjs`, which `npm test` runs.

```bash
npm run test:extension   # side panel in a scratch browser profile; AB_BROWSER=/path/to/browser to pick one
```

On Linux both suites need a display (`xvfb-run -a npm run test:e2e`) and bubblewrap for the script tests. CI runs them on every pull request, after typecheck, build and unit tests, and fails a build if `npm audit --omit=dev` finds a critical advisory in what ships. Dependabot opens weekly dependency updates. Keep `version` in `package.json` at the latest release; a release tag still sets the installer's version.

Code identifiers still use the project's old name (`agent-browser`, `window.agentBrowser`).

| Path | What it is |
|---|---|
| `electron/orchestrator.ts` | Splits a task into steps and runs sub-agents |
| `electron/browserLoop.ts` | The see-think-act loop on a page |
| `electron/modelRouter.ts` | OpenAI-compatible client, per-role model routing, JSON output |
| `electron/modelDiscovery.ts`, `modelAdvisor.ts` | Finds models already on the computer; detects the hardware and suggests models that fit |
| `electron/actionGate.ts`, `preflight.ts` | Approvals and up-front questions |
| `tests/eval/` | Real-model eval of hard requests (`npm run test:eval`) |
| `electron/chromeAgent.ts`, `chromeTab.ts` | Service side of the extension bridge |
| `electron/toolSandbox.ts` | Sandboxed script runner |
| `chrome/extension/` | The MV3 extension; `chrome/host/host.cjs` is the native messaging host |
| `src/` | React UI for the app window and the side panel |

## Limitations

- **Windows and Linux are newer.** The automated tests run on all three, but day-to-day use has mostly been on macOS. On Windows the agent cannot run scripts (no sandbox yet). Importing saved passwords from Edge or Chrome, and reading old `.doc` and `.rtf` resumes, work only on macOS; use PDF or `.docx` elsewhere. "Sign in with Chrome" needs Google Chrome itself installed.
- **Linux without a keyring stores passwords unencrypted.** Encryption needs GNOME Keyring, KWallet or another Secret Service provider; most desktop installs have one.
- **Small models plan poorly.** Under ~8B parameters, multi-step tasks often stall.
- Some features (LinkedIn Easy Apply, course-site crawling) are tuned to specific sites and break when those sites change.

## License

[MIT](LICENSE)
