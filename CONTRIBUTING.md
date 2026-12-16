# Contributing to Tabhaus

Thanks for helping. Tabhaus is young, so small fixes and honest bug reports are as valuable as features.

## Get it running

Follow the [README setup](README.md#setup). For development:

```bash
npm install
npx playwright install chromium   # once: the browser the end-to-end tests drive
npm run dev     # rebuilds the panel and restarts the service on changes; reload the extension for panel changes
npm test        # typecheck, build, unit tests, end-to-end suites (fake model, local fixture sites)
```

The end-to-end suites need no model and no network. On Linux, run them under a virtual display: `xvfb-run -a npm run test:e2e`.

## Good places to start

Issues labelled [`good first issue`](https://github.com/anay-lp/tabhaus/labels/good%20first%20issue) are small and self-contained. Bigger open areas:

- **A script sandbox on Windows.** Scripts are turned off there today.
- **Code signing** for the Mac and Windows installers.
- **Model reports.** Which local models plan well? Open an issue with the model, hardware and a task you tried.
- **Site recipes** that break when sites change.

## Pull requests

- Keep each PR to one change, and add or update a test when behaviour changes.
- Run `npm test` before opening it.
- Never commit real credentials, saved passwords, or personal data, including in test fixtures.
- Anything that lets the agent act without approval (sending, buying, deleting, submitting) needs a clear reason and a test.

## Releasing

Push a version tag from `main` (`git tag v0.1.3 && git push origin v0.1.3`). The Installers workflow builds the Windows, Mac and Linux installers with `scripts/package.mjs`, names them after the tag (for example `Tabhaus-Setup-0.1.3.exe`), adds copies with fixed names (`Tabhaus-Setup.exe`, `Tabhaus-mac-arm64.dmg`, …) that the README's download links point to, and puts them all on a draft release that you publish by hand. It takes 10 to 40 minutes (Mac runners can queue); wait until the draft has all its files before publishing. If you made the release by hand first, the workflow adds the files to it instead. The README's download link points to the latest release that is not marked pre-release, so leave "Set as a pre-release" unticked for a release people should download.

## Security

Please report vulnerabilities (for example prompt injection that bypasses approvals, or sandbox escapes) privately through GitHub's **Security > Report a vulnerability** on this repository rather than in a public issue.
