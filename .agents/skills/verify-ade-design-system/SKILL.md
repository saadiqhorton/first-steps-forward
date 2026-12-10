---
name: verify-ade-design-system
description: Prove ADE UI values resolve to design tokens and that design/ matches the code. Run token-audit, tokens.json freshness, documented component sources, and the design-system guard tests. Use before claiming design-system or token-audit work.
---

# Verify ADE design system

Canonical copy: `.agents/skills/verify-ade-design-system/`. Identical real-file mirror: `.cursor/skills/verify-ade-design-system/` (not a symlink). Repo root is the working directory.

Promise: every UI style value resolves to a design token defined in the token source, and the documented design system matches the code.

## Check

```sh
node .agents/skills/verify-ade-design-system/bin/verify-ade-design-system.mjs check
```

Runs, then prints JSON:

1. `npm run token-audit` (CSS + TSX; TSX raw colour / type / radius / z / duration / Layer-1 names / shadcn zoom / glass blur / tracking-widest / shadow-lg|xl / Arc violet-gradient are errors). Exit 0 only with zero errors.
2. `node scripts/export-tokens.mjs --check` (`design/tokens.json` matches CSS).
3. Guard tests: `npm test -- src/lib/ade/design-system-guard.test.mjs scripts/token-audit.test.mjs scripts/export-tokens.test.mjs`.

Do not edit live `~/.ade`. Evidence lives under gitignored `test-tmp/` if you capture screenshots. Never commit `test-tmp/`, agent transcripts, or personal screenshots.

## After a token or component change

1. Use semantic names (`text-foreground`, `bg-background`, `border-border`, `bg-primary`), not Layer-1 (`text-ink`, `bg-paper`, `bg-amber`).
2. Product buttons are `btn-amber` / `btn-quiet` plus `btn-xs|sm|md`. Hit targets stay ≥ 24px. Focus uses `--focus-ring` (`--accent`). Overlays use `shadow-floating` and `animate-rise`, not `zoom-in-95`, `backdrop-blur-*`, or `tracking-widest`. ADE accent is amber-only.
3. If you add a token in CSS, run `node scripts/export-tokens.mjs` and land `design/tokens.json` in the same change.
4. If you add a product surface, add `design/components/<name>.md` with a `Source:` path that exists.
5. Do not weaken token-audit rules to go green.

## Scratch proof

To prove the gate works: copy a product file into a scratch buffer, insert `bg-[#ff00aa]` or `text-ink`, run `node scripts/token-audit.js` on that tree (or `scanTsxText` in `scripts/token-audit.test.mjs`), confirm it errors, then revert. Do not land the scratch.
