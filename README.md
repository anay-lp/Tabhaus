<p align="center"><img src="assets/logo.svg" width="96" alt="Ingle logo"></p>

# Ingle

A private AI agent that lives in your browser's side panel and does its thinking on your own computer. You bring the model: Ollama, llama.cpp, LM Studio, or any OpenAI-compatible endpoint.

Ask it to do things on the web ("find the cheapest flight to Denver next Friday", "summarize this thread", "what's due this week on my course site") and it plans, opens pages, reads, clicks and types in a background tab while you watch. Anything that sends, submits, buys or deletes stops and asks you first.

> *Ingle* is an old word for the fire on the home hearth. The logo is a roof over an ember: your agent, kept at home.

**Status:** early, works on macOS. Linux and Windows are untested (see [Limitations](#limitations)).

## How it works

```
Edge / Chrome side panel  ──native messaging──▶  Ingle service (Electron, headless)  ──HTTP──▶  your model
 (chrome/extension)                               (electron/)                                  (Ollama, llama.cpp…)
```

- The **extension** is a thin bridge. It shows the panel and, while a task runs, drives one tab through the browser's debugger API (the browser shows its "started debugging" bar the whole time).
- The **service** is where the agent lives: planning, page reading, approvals, memory, schedules, a sandbox for scripts. The extension starts it when you open the panel. It can also run as a full standalone browser window (`npm start`).
- The **model** is whatever OpenAI-compatible server you point it at. Nothing is sent to a cloud model unless you configure one yourself.

## Requirements

- macOS 13+ (Apple silicon recommended), Node.js 20+ and git
- 24 GB of memory or more is comfortable for the default model; on 16 GB or less, pick a smaller one (step 1)
- Microsoft Edge or Google Chrome 116+
- A local model server. The default is [Ollama](https://ollama.com) with Gemma 4 26B (about 14 GB of memory). Smaller models work, with weaker planning.

## Setup

### 1. Start a model

Pick one.

**Ollama (default)**

```bash
brew install ollama
```

(Or download the app from [ollama.com/download](https://ollama.com/download).) Then pull the model (a download of many gigabytes):

```bash
ollama pull gemma4:26b-a4b-it-qat
```

Ingle starts `ollama serve` itself if it is installed and not already running. For less memory, try `gemma4:12b-it-qat` or `qwen3:8b`.

**llama.cpp**

```bash
llama-server -m /path/to/model.gguf --port 8080 --jinja -c 16384
```

**LM Studio**: load a model and start its local server (port 1234).

**Embedded (no server):** drop a `.gguf` file in `models/` and set the base URL to `local://embedded`.

### 2. Install and build

```bash
git clone https://github.com/anay-lp/ingle.git
```

```bash
cd ingle && npm install && npm run build
```

The first `npm start` downloads Electron (about 100 MB), so it takes a minute. `npm start` rebuilds every time; that is expected.

### 3. Choose your model

Either open the app (`npm start`) and go to **Settings > AI & Models**, or set environment variables before the first run:

| Variable | Default | Example |
|---|---|---|
| `INGLE_BASE_URL` | `http://localhost:11434/v1` | `http://localhost:8080/v1` |
| `INGLE_MODEL` | `gemma4:26b-a4b-it-qat` | `qwen3:8b` |
| `INGLE_API_KEY` | empty | only if your endpoint needs one |

Settings saved in the app win over these variables. With auto-detect on (the default), Ingle also finds Ollama, llama-server and LM Studio running on this computer and can use a separate vision or coding model for those steps. Seeing screenshots needs a vision-capable model.

> Ollama tip: some default tags reject structured output (HTTP 501). If planning fails, use a `-qat` or other GGUF-based tag.

### 4. Connect the browser extension

1. Open `edge://extensions` (or `chrome://extensions`), turn on **Developer mode**, click **Load unpacked**, and pick the `chrome/extension` folder.
2. Register the local connector once, then quit the app window that opens:

   For Edge:

   ```bash
   npm start -- --connect-edge
   ```

   For Chrome:

   ```bash
   AGENT_BROWSER_BRIDGE="$HOME/Library/Application Support/Google/Chrome" npm start
   ```

3. Click the Ingle icon in the toolbar to open the side panel. From now on the panel starts the service by itself.

The connector points at this folder. If you move or re-clone it, run step 2 again.

**Troubleshooting**

- *The panel says the service is offline:* run the registration step again, then fully quit and reopen the browser.
- *Planning fails or the model returns HTTP 501:* use a `-qat` or other GGUF-based Ollama tag (see the tip in step 3).
- *Tasks stall after a step or two:* the model is probably too small; try a larger one.

## Safety model

- **Approvals.** Sending, submitting, buying, deleting, and calls to MCP tools pause for your OK. "Turbo" skips approvals for ordinary steps, but graded coursework and some site updates still ask. Scheduled runs never use Turbo.
- **Homework.** On graded sites (WebAssign, Gradescope, quiz attempts) the agent explains and checks; it never types into answer boxes or submits.
- **Untrusted pages.** Page text is treated as data. Instructions aimed at the agent inside a page are blanked before the model sees them.
- **Script sandbox.** Code the agent writes runs in its own workspace under the macOS sandbox, with no network and no access to your files unless you approve a folder.
- **Your data stays local.** Settings, history, memory and saved passwords live in `~/Library/Application Support/agent-browser/`. Saved passwords are stored as plain JSON there (see Limitations).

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
npm run test:extension   # side panel in a scratch browser profile; AB_BROWSER=/path/to/browser to pick one
```

Code identifiers still use the project's old name (`agent-browser`, `window.agentBrowser`).

| Path | What it is |
|---|---|
| `electron/orchestrator.ts` | Splits a task into steps and runs sub-agents |
| `electron/browserLoop.ts` | The see-think-act loop on a page |
| `electron/modelRouter.ts` | OpenAI-compatible client, per-role model routing, JSON output |
| `electron/actionGate.ts`, `preflight.ts` | Approvals and up-front questions |
| `electron/chromeAgent.ts`, `chromeTab.ts` | Service side of the extension bridge |
| `electron/toolSandbox.ts` | Sandboxed script runner |
| `chrome/extension/` | The MV3 extension; `chrome/host/host.cjs` is the native messaging host |
| `src/` | React UI for the app window and the side panel |

## Limitations

- **macOS only, in practice.** The script sandbox uses macOS `sandbox-exec`; elsewhere scripts run unsandboxed. The connector registration only knows macOS browser folders, and Windows needs a registry entry that is not written.
- **Passwords are not encrypted at rest.** Imported or saved passwords are plain JSON in the app's data folder. Don't import a password manager you care about until this is fixed.
- **Small models plan poorly.** Under ~8B parameters, multi-step tasks often stall.
- Some features (LinkedIn Easy Apply, course-site crawling) are tuned to specific sites and break when those sites change.

## License

[MIT](LICENSE)
