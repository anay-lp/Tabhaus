# Contributing to Tabhaus

Thanks for helping. Tabhaus is young, so small fixes and honest bug reports are as valuable as features.

## Get it running

Follow the [README setup](README.md#setup). For development:

```bash
npm install
npm run dev     # Vite + Electron with reload
npm test        # typecheck, build, unit tests, end-to-end suite (fake model, local fixture sites)
```

The end-to-end suite needs no model and no network. On Linux, run it under a virtual display: `xvfb-run -a npm run test:e2e`.

## Good places to start

Issues labelled [`good first issue`](https://github.com/anay-lp/tabhaus/labels/good%20first%20issue) are small and self-contained. Bigger open areas:

- **Linux and Windows.** Connector registration paths, a Windows registry entry, and a sandbox for scripts (bubblewrap or firejail on Linux).
- **Encrypted password storage** using the OS keychain.
- **Model reports.** Which local models plan well? Open an issue with the model, hardware and a task you tried.
- **Site recipes** that break when sites change.

## Pull requests

- Keep each PR to one change, and add or update a test when behaviour changes.
- Run `npm test` before opening it.
- Never commit real credentials, saved passwords, or personal data, including in test fixtures.
- Anything that lets the agent act without approval (sending, buying, deleting, submitting) needs a clear reason and a test.

## Security

Please report vulnerabilities (for example prompt injection that bypasses approvals, or sandbox escapes) privately through GitHub's **Security > Report a vulnerability** on this repository rather than in a public issue.
