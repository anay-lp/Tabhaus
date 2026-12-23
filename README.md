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
| Linux | [Tabhaus-linux-amd64.deb](https://github.com/anay-lp/Tabhaus/releases/latest/download/Tabhaus-linux-amd64.deb) (Debian, Ubuntu) or [Tabhaus-linux-x64.tar.gz](https://github.com/anay-lp/Tabhaus/releases/latest/download/Tabhaus-linux-x64.tar.gz) (any distribution: unpack it and run `Tabhaus/tabhaus`) |

Older versions and release notes are on the [Releases](https://github.com/anay-lp/Tabhaus/releases) page. Versions up to 0.1.5 were a separate app window built on Electron; from 0.2 Tabhaus is a small background service and everything happens in the side panel. Installing the new version over the old one keeps your settings, memory and saved passwords.

Open it and a setup page opens in your browser and walks you through the two steps: a model, and adding the extension to Edge or Chrome. Tabhaus has no window of its own: after setup it runs quietly in the background, and the side panel is where you use it. To see the setup page again, open Tabhaus again (from Applications, the Start menu or your app list), or click **Setup page** in the panel's settings.

- **Models are found for you.** Tabhaus uses models you already have in Ollama, LM Studio, Jan, GPT4All, the Hugging Face cache or Downloads, and starts Ollama when needed.
- **No model yet? It suggests one that fits.** The setup window checks your computer's memory, graphics card, system and free disk space, then recommends up to three models that will run well on it, best first. Each comes with step-by-step instructions: the `ollama pull` command to copy (or a **Download now** button once Ollama is installed), or a direct link to the `.gguf` file on Hugging Face. Downloaded models are picked up by themselves. The panel's **Settings > Model** links to the same list.
- **The builds are not code-signed yet.** Windows shows "Windows protected your PC": click **More info**, then **Run anyway**. On a Mac, if it says Tabhaus can't be opened, go to **System Settings > Privacy & Security** and click **Open Anyway**.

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
Edge / Chrome side panel  ──native messaging──▶  Tabhaus service (Node.js, no window)  ──HTTP──▶  your model
 (chrome/extension)                               (service/)                                    (Ollama, llama.cpp…)
```

- The **extension** is a thin bridge. It shows the panel (chat and all settings) and, while a task runs, drives one tab through the browser's debugger API (the browser shows its "started debugging" bar the whole time).
- The **service** is where the agent lives: planning, page reading, approvals, memory, schedules, a sandbox for scripts. It is a plain Node.js program with no window; the installers ship it with its own copy of Node.js. The extension starts it when you open the panel, and only one copy runs at a time.
- **Scheduled tasks** run in a background tab of your browser when it is open (so your sign-ins work), and otherwise in a windowless copy of Edge or Chrome that Tabhaus starts with its own profile. Results show up in the panel and as a desktop notification. To have schedules run when the browser has not been opened since you logged in, tick **Start Tabhaus when I log in to this computer** in the panel's **Settings > Tabhaus**.
- The **model** is whatever OpenAI-compatible server you point it at. Nothing is sent to a cloud model unless you configure one yourself.

## Requirements

- macOS 13+ (Apple silicon recommended), Windows 10/11, or a recent 64-bit Linux desktop
- To build from source: Node.js 22+ and git (the installers include Node.js)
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

**How the recommendation works:** a model fits when its download plus about 1–1.5 GB for the conversation fits in roughly 75% of unified memory (Apple silicon), 95% of video memory (NVIDIA or AMD card with 4 GB or more), or 70% of RAM (no usable graphics card; Intel Macs count here, because Ollama runs on the CPU there). Tabhaus picks the strongest model that fits without being slow, and warns when free disk space is short. Graphics cards are read with `nvidia-smi`, the Windows registry, `/sys/class/drm` on Linux, and `system_profiler` on Intel Macs; nothing is sent anywhere. The list lives in `service/modelAdvisor.ts`.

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

`npm start` builds, then starts the service and opens the setup page in your browser. It rebuilds every time; that is expected. `npm start -- --background` starts it without the setup page, and `npm start -- --quit` stops a running copy.

### 3. Choose your model

Either open the side panel (step 4) and go to **Settings > Model** (the gear at the top of the panel), or set environment variables before the first run (`export TABHAUS_MODEL=qwen3:8b` on macOS and Linux, `$env:TABHAUS_MODEL = "qwen3:8b"` in Windows PowerShell):

| Variable | Default | Example |
|---|---|---|
| `TABHAUS_BASE_URL` | `http://localhost:11434/v1` | `http://localhost:8080/v1` |
| `TABHAUS_MODEL` | `gemma4:26b-a4b-it-qat` | `qwen3:8b` |
| `TABHAUS_API_KEY` | empty | only if your endpoint needs one |

The old `INGLE_*` names still work.

Settings saved in the panel win over these variables. With auto-detect on (the default), Tabhaus also finds Ollama, llama-server and LM Studio running on this computer and can use a separate vision or coding model for those steps. Seeing screenshots needs a vision-capable model.

> Ollama tip: some default tags reject structured output (HTTP 501). If planning fails, use a `-qat` or other GGUF-based tag.

### 4. Connect the browser extension

1. Open `edge://extensions` (or `chrome://extensions`), turn on **Developer mode**, click **Load unpacked**, and pick the `chrome/extension` folder. (The installers do this part differently: the setup page shows a ready folder to pick.)
2. Register the local connector once. Use the line for your browser; it prints what it registered and exits:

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

- *The panel says the service is offline:* run the registration step again, then fully quit and reopen the browser. The service writes a log to `service.log` in its data folder (see [Safety model](#safety-model) for where that is).
- *Planning fails or the model returns HTTP 501:* use a `-qat` or other GGUF-based Ollama tag (see the tip in step 3).
- *Tasks stall after a step or two:* the model is probably too small; try a larger one.

## Asking for complicated things

You can ask in one go for work with several parts, limits and loose wording. What the agent does with it:

- **Every part gets a step.** "Research the 5 best keyboards under $80 and put them in a spreadsheet" researches, then builds the spreadsheet, then checks the file. "Summarize this page and email it to Sam" reads the page first, then writes the email. "Update plugins on acme.com and bobsbakery.com, then email me a summary" updates the sites, then sends the report.
- **Your limits are kept.** Budgets, dates, counts, "skip X", "only Y", "ask me first" and "don't book" are written down before it starts, shown in the log as *Keeping to: …*, followed on every step, and checked before it says it is done. "Find" or "tell me" means it reports back; it does not buy or book.
- **It asks before it starts, not halfway.** Tasks that act for you (book, register, apply, fill in a form) ask up front for details only you know, such as a date or a delivery address. It never asks for passwords or card numbers, and it does not ask for what you already said or what it already knows.
- **"It" and "that" are read from the chat.** "Buy the cheapest one" or "make it shorter" right after a list or a draft means that list or draft. When nothing earlier explains it, the agent asks what you mean instead of guessing.
- **Prices for a date go to the live search.** "Cheapest flight from LA to New York on January 2", "cheapest hotel in downtown Chicago on January 15" and "cheapest 2024 Cadillac Escalade for sale" read Google Flights, Google Hotels and Cars.com results for exactly that date or year (in a private, windowless browser, sorted by price where the site allows; for "for sale in Florida" also the listings near that state; if Cars.com blocks the request, nationwide listings on Autotrader or Carvana instead, with a note at the top of the answer) before any articles. Well-known models work without the make ("cheapest 2023 f150"). Each car comes with a link to its own listing, matched by price, year and model, and by mileage when two cost the same; if they still can't be told apart, up to three are linked, and if no listing page is found, the line links to the results it came from. A price guide's estimate is never given as a car for sale. Answers are never cached: asking again searches again, so the answer is a real fare or listing rather than a "flights from $49" headline. It never gives a price for a different date as the answer. If the live page could not be read (for example, the site showed a "Just a moment..." check), a note at the top of the answer says so, since the price shown may not be the cheapest. When nothing matches every condition (say, a recipe that is both quick and well reviewed), it gives the closest match and says which condition it misses.
- **Jobs.** "Apply to 5 finance internships in Canada" searches LinkedIn and uses Easy Apply. "Apply to the job on this page", a job link or another job site is filled in where it is, after asking up front for the details it needs. "Find jobs and give me the links" only reports back. Names, emails and phone numbers typed into a form always come from what you gave it; it never makes one up, and leaves a field empty instead. Work authorization, visa sponsorship and other legal questions (background checks, demographic questions) are answered only from what you said; otherwise they are left for you. Any free-text answer it writes for you ("Why do you want to work here?") is quoted on the card that asks before sending.
- **Forms from facts online.** "Fill out my open accounting form for Apple Inc. using details from the internet" looks the facts up in a hidden browser first, then fills the form in your tab without leaving it, so nothing typed is lost. Comparisons ("Stripe, Figma, Canva and Notion") search each name separately. Questions that want links ("find 3 remote React jobs and give me the links") get each item's address from the page it was found on, listed by code under *Postings found*; an address the model mistyped is removed rather than shown. For job searches it opens the best-matching postings and checks each one's date (including the posting's hidden "date posted"), level and place in code, then lists the ones that fit first under *Postings that fit*, and ones with the right date and place but no stated level under *Might fit*. It opens up to ten postings until three fit.
- **Comparing companies.** "Research these 4 companies: Stripe, Figma, Canva and Notion" looks for each company's own Wikipedia article and its current value on stockanalysis.com (today's market value if its shares trade publicly, the latest known valuation if not), besides the pages the search finds.
- **Shopping.** "Add a 12-pack of AA batteries to my Amazon cart" opens the product's own page before adding it, so it can check the size and count; it does not add from a list of search results. If the title shows another battery size or pack count than you asked for, it goes back to find one that matches. The card that asks before adding to the cart, buying or checking out names the item and its price.
- **School work and client sites.** "What's due before Friday?", "anything overdue on Moodle?" and "what's due this weekend?" list the right window. For WordPress, sites can be named without `https://`, "except acme.com" leaves that site alone, and conditions it cannot check itself ("skip any that run WooCommerce") are quoted back on the approval card so you can untick those sites.

## Safety model

- **Approvals.** Sending, submitting, buying, deleting, and calls to MCP tools pause for your OK. "Turbo" skips approvals for ordinary steps, but graded coursework and some site updates still ask. Scheduled runs never use Turbo.
- **Human checks.** "I am human" buttons, CAPTCHAs and "press and hold" checks are never answered by the agent. It pauses and hands the tab to you, even in Turbo.
- **Homework.** On graded sites (WebAssign, Gradescope, quiz attempts) the agent explains and checks; it never types into answer boxes or submits.
- **Untrusted pages.** Page text is treated as data. Instructions aimed at the agent inside a page are blanked before the model sees them.
- **Script sandbox.** Code the agent writes runs in its own workspace, with no network and no access to your files unless you approve a folder. macOS uses its built-in sandbox and Linux uses bubblewrap. **On Windows, scripts are turned off** until there is a sandbox there, and on Linux without bubblewrap they are off too: the agent says so instead of running code unprotected.
- **Your data stays local.** Settings, history, memory and saved passwords live in the app's data folder: `~/Library/Application Support/agent-browser/` on macOS, `%APPDATA%\agent-browser\` on Windows, `~/.config/agent-browser/` on Linux. Saved passwords are encrypted (AES-256-GCM) with a key kept in your operating system's credential store: the login Keychain on macOS (item "tabhaus-passwords"), DPAPI on Windows, and the Secret Service (GNOME Keyring or KWallet) on Linux. On a Linux desktop with no keyring running they are stored unencrypted, so install one if you save passwords. Passwords saved by 0.1.x (the Electron app) are read once with that app's old key and re-encrypted with the new one; the old file is kept as `agent-passwords.json.before-0.2.bak` until you delete it. If the old key cannot be read (for example, you click **Deny** on the Keychain prompt), Tabhaus leaves the file untouched and says so in **Settings > Passwords** instead of replacing it.

## Development

```bash
npm run dev          # rebuilds the panel and restarts the service when files change (reload the extension for panel changes)
```

```bash
npm test             # typecheck, build, unit tests, end-to-end suites (service + side panel in Chromium, fake model, local fixture sites)
```

```bash
AB_MODEL=gemma4:26b-a4b-it-qat npm run test:live   # real model against the real web
```

```bash
AB_MODEL=gemma4:26b-a4b-it-qat npm run test:eval   # hard, multi-step and vague requests against a real model
```

The eval checks what the model understands before it touches a page: the plan for each request, the questions it asks first, the limits it writes down, and how it reads "it" or "the cheapest one". Add `EVAL_OUT=results.md` for a table of every answer, and `AB_BASE_URL=http://host:port/v1` for a server other than Ollama on this computer. Run `npm run build` first. The same requests are checked without a model in `tests/unit/hardTasks.test.cjs`, which `npm test` runs.

```bash
AB_MODEL=gemma4:26b-a4b-it-qat node tests/eval/realWorld.mjs            # everyday requests on live websites
AB_MODEL=gemma4:26b-a4b-it-qat node tests/eval/realWorld.mjs flight hotel   # only these tasks
```

The real-world run asks for things like the cheapest flight on a date, a car for sale, a hotel, a GPU price, a weather forecast, rentals, a recipe, a stock close, an Amazon checkout, flights and cars with other routes, dates, trips, models and states, the same question asked twice to one service (the second answer must come from a fresh search), researching four companies, a job search, applying to a job and filling in an accounting form, one fresh service and browser per task. The job application and the accounting form are local practice pages served by the runner, never a real employer or account; what the agent typed is read back from the page and any submit is recorded. Everything runs headless, so nothing opens on screen or takes focus. Every approval card is cancelled, so nothing is bought or sent. Answers, plans and logs go to `tests/eval/results/<time>.json` for a person to check against the sites; a task that never starts is recorded with the service's log and tried once more. Run `npm run build` first.

```bash
npm run test:extension   # the side-panel suite alone
```

The end-to-end suites start the service with a scratch data folder and drive the real extension in Playwright's Chromium (`npx playwright install chromium` once), never your own browser profile; `AB_BROWSER=/path/to/chrome` picks another browser. On Linux they need a display (`xvfb-run -a npm run test:e2e`) and bubblewrap for the script tests.

```bash
npm run dist   # installer for this computer in release/ (Windows needs NSIS; add --arch=arm64 via node scripts/package.mjs for Apple silicon from an Intel Mac)
```

`scripts/package.mjs` bundles the compiled service, the extension, production dependencies and the official Node.js 22 runtime (checked against nodejs.org's published checksums) into a `.dmg`, a per-user Windows installer, or a `.deb` and `.tar.gz`. `scripts/smoke-installed.mjs` checks an installed copy, and the Installer smoke test workflow runs it on all three systems. CI runs them on every pull request, after typecheck, build and unit tests, and fails a build if `npm audit --omit=dev` finds a critical advisory in what ships. Dependabot opens weekly dependency updates. Keep `version` in `package.json` at the latest release; a release tag still sets the installer's version.

Code identifiers still use the project's old name (`agent-browser`, `window.agentBrowser`).

| Path | What it is |
|---|---|
| `service/main.ts` | Starts the service: settings, the panel's API, schedules, single-copy check |
| `service/orchestrator.ts` | Splits a task into steps and runs sub-agents |
| `service/browserLoop.ts` | The see-think-act loop on a page |
| `service/modelRouter.ts` | OpenAI-compatible client, per-role model routing, JSON output |
| `service/modelDiscovery.ts`, `modelAdvisor.ts` | Finds models already on the computer; detects the hardware and suggests models that fit |
| `service/actionGate.ts`, `preflight.ts` | Approvals and up-front questions |
| `service/chromeAgent.ts`, `chromeTab.ts` | Service side of the extension bridge |
| `service/researchAgent.ts` | Web research: search, read pages privately, take notes, write a cited answer; live listings for dated price questions |
| `service/headlessBrowser.ts` | Windowless browser for scheduled runs and private research reads |
| `service/secretStore.ts` | Password encryption with the OS credential store, and reading 0.1.x passwords |
| `service/setupServer.ts` | The setup page, served on 127.0.0.1 with a one-time token |
| `service/toolSandbox.ts` | Sandboxed script runner |
| `chrome/extension/` | The MV3 extension; `chrome/host/host.cjs` is the native messaging host |
| `src/` | React UI for the side panel (`src/panel.tsx`) |
| `scripts/package.mjs` | Builds the installers |
| `tests/eval/` | Real-model eval of hard requests (`npm run test:eval`) and of everyday tasks on live sites (`realWorld.mjs`) |

## Limitations

- **Windows and Linux are newer.** The automated tests run on all three, but day-to-day use has mostly been on macOS. On Windows the agent cannot run scripts (no sandbox yet). Reading old `.doc` and `.rtf` resumes works only on macOS; use PDF or `.docx` elsewhere.
- **Scheduled tasks need the service running.** It starts when you open the panel, or at log-in if you turn that on. A schedule that comes due while it is off runs the next time it starts.
- **Linux without a keyring stores passwords unencrypted.** Encryption needs GNOME Keyring, KWallet or another Secret Service provider; most desktop installs have one.
- **Small models plan poorly.** Under ~8B parameters, multi-step tasks often stall.
- Some features (LinkedIn Easy Apply, course-site crawling) are tuned to specific sites and break when those sites change.

## License

[MIT](LICENSE)
