# Button

## 1. Metadata
- **Name:** Button
- **Category:** Arc / action
- **Status:** active
- **Source:** `src/components/arc/button/button.tsx`, `src/components/arc/button/button.module.css`

## 2. Overview
- When to use: Primary actions, secondary chrome actions, ghost icon/text actions, and destructive confirms.
- When not to use: Navigation that should be a link; segmented exclusive choices (use SegmentedControl); theme toggle (use ThemeSwitch).

## 3. Anatomy
- Root `<motion.button>` with variant + size classes
- Optional centered loader (spinner) when `loading`
- Label slot with morphing width and crossfading label phase (text and/or icon children)

## 4. Tokens used
- `--control-height-sm|md|lg`, `--radius-control`, `--space-2|3|4|5`
- `--text-sm`, `--leading-body`
- `--duration-fast|instant`, `--ease-standard`
- `--shadow-resting`
- Colour (semantic `:root` names): `--foreground`, `--background`, `--surface`, `--surface-muted`, `--border`, `--text-secondary`, `--danger`, `--focus-ring`
- Disabled opacity uses `0.52` (matches `--opacity-disabled`)

## 5. Props/API
- Extends `ButtonHTMLAttributes<HTMLButtonElement>` (minus Motion drag/animation start clashes)
- `variant?: "primary" | "secondary" | "ghost" | "danger"` (default `"primary"`)
- `size?: "sm" | "md" | "lg"` (default `"md"`)
- `loading?: boolean` (default `false`) — sets `aria-busy`, keeps focusable, swallows click
- `disabled`, `className`, `children`, `ref` forwarded to button
- Popup anchors (`aria-haspopup`, `data-state`, `role="combobox"`) skip press scale

### Utility classes (`btn-amber`, `btn-quiet`, `btn-xs|sm|md`)
Most ADE actions use these CSS utilities from `src/styles.css`, not Arc Button. There are no `@/components/arc/button` imports under `src/`.
- `btn-amber`: amber fill (`--accent`), dark ink label (`--accent-foreground`), `--radius-control`, hover `--opacity-hover`, press `scale(.97)`. Use for the one primary CTA per view and for composer send.
- `btn-quiet`: surface fill (`--surface`), inset hairline (`--shadow-inset-hairline`), hover `--surface-muted`.
- Every text button pairs a skin with one size, which matches `size` on the Doop BtnQuiet and BtnAmber components:

| Size | Height | Text | Padding x | Gap |
| --- | --- | --- | --- | --- |
| `btn-xs` | 24px (`h-6`) | `text-caption` (11px) | `px-2` | `gap-1` |
| `btn-sm` | 28px (`h-7`) | `text-xs` (12px) | `px-3` | `gap-1.5` |
| `btn-md` | 36px (`h-9`) | `text-ui` (13px) | `px-3` | `gap-1.5` |

- Override only width-wise (`px-4`, `gap-2`, `w-full`, `shrink-0`) or with a responsive `min-h-[var(--control-height-md)] @lg:min-h-0` for thumb-sized phone buttons. Do not add `py-*`, `h-*` or a text size: `button-alignment.integration.test.mjs` fails on hand-sized buttons.
- Icon-only buttons stay squares (`grid size-7 place-items-center`).

### Label alignment
A fixed line-height inside a padded control rounds down at browser zooms like 90% and lifts the label about a pixel. The size utilities use `line-height: normal`. Any other single-line control (tab, menu row, nav link, pill) takes `leading-[normal]` plus a `min-h-*` at its height, keeping its padding. Where classes go through `cn()`, use `lh-normal` instead: tailwind-merge drops `leading-*` when a `text-*` follows, and `--tw-leading` does not inherit, so put it on the element that carries the `text-*` class.

`ui-alignment.integration.test.mjs` runs the built app on seeded data (conversations, Luna, a workflow, a connector) and audits every main route at 90% and 125%, desktop and phone. At 90% it also opens each menu, popover and dialog a page offers. It fails on a label, or an icon-only control's icon, more than 0.6px off centre.

## 6. States
- default, hover (fine pointer), active/press (scale + color), focus-visible, disabled, loading (`aria-busy`)
- error: N/A

## 7. Code example
```tsx
import { Button } from "@/components/arc/button/button";

<Button variant="primary" size="md" onClick={save}>
  Save
</Button>

<Button variant="ghost" size="sm" loading={pending} aria-label="Retry">
  Retry
</Button>
```

## 8. Cross-references
- Related: ThemeSwitch (wraps Button), Dialog triggers, DropdownMenu triggers
- Foundations: `design/foundations/spacing.md`, `design/tokens/token-reference.md`
