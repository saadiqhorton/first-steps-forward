# Desktop shell

## 1. Metadata
- **Name:** ADE Desktop shell
- **Category:** desktop
- **Status:** active
- **Source:** `desktop/renderer/src/styles/app.css`, `desktop/renderer/src/` address bar and server rail

## 2. Overview
- Address bar (connect) and server rail. Buttons reuse `btn-xs|sm|md` from the web utilities.
- Body type uses `--leading-body` and `--tracking-body` (not raw `1.45` / `0`).
- Theme follows `prefers-color-scheme` in the shell; the web app has an in-window switch.

## 8. Cross-references
- `design/components/browser-chrome.md`, button.md
