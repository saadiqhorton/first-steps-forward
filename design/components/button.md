# Button

## 1. Metadata
- **Name:** Button
- **Category:** ADE / action
- **Status:** active
- **Source:** `src/styles.css` utilities `btn-amber`, `btn-quiet`, `btn-xs|sm|md`

## 2. Overview
- When to use: Primary actions (`btn-amber`), chrome actions (`btn-quiet`), and sized text buttons.
- When not to use: Navigation that should be a link; segmented exclusive choices (use SegmentedControl); theme toggle (use ThemeSwitch).
- Product API is these CSS utilities. Arc `Button` (`src/components/arc/button/`) is quarantined and unused under `src/` except ThemeSwitch. shadcn `src/components/ui/button.tsx` stays only for AlertDialog (`buttonVariants`). Do not import either for new ADE UI.

## 3. Anatomy
- Skin class (`btn-amber` or `btn-quiet`) plus one size (`btn-xs` | `btn-sm` | `btn-md`)
- Icon-only: square (`grid size-7 place-items-center`), still `btn-quiet` / `btn-amber`
- Disabled opacity is `--opacity-disabled` (0.52). Do not add `disabled:opacity-50` or `disabled:opacity-60`.
- Focus-visible: `--focus-ring` (`--accent`) via foundation outline, or `focus-visible:outline-2 focus-visible:outline-primary`

## 4. Tokens used
- `--control-height-sm|md`, `--radius-control`, `--space-2|3`
- `--text-caption` / `--text-xs` / `--text-ui`, `line-height: normal`
- `--duration-fast`, `--opacity-hover` / `--opacity-disabled`
- Colour: `--accent`, `--accent-foreground`, `--surface`, `--surface-muted`, `--focus-ring`

## 5. Props/API

| Size | Height | Text | Padding x | Gap |
| --- | --- | --- | --- | --- |
| `btn-xs` | 24px (`h-6`) floor for WCAG 2.5.8 | `text-caption` (11px) | `px-2` | `gap-1` |
| `btn-sm` | 28px (`h-7`) | `text-xs` (12px) | `px-3` | `gap-1.5` |
| `btn-md` | 36px (`h-9`) | `text-ui` (13px) | `px-3` | `gap-1.5` |

- Override only width (`px-4`, `w-full`, `shrink-0`). Do not add `py-*`, `h-*`, or a text size on these utilities.
- Icon-only buttons stay squares (`grid size-7 place-items-center`).

## 6. States
- default, hover (fine pointer), active/press (`scale(.97)`), focus-visible, disabled (`--opacity-disabled`)
- No loading utility; Arc Button's `loading` is not the product path

## 7. Code example
```tsx
<button type="button" className="btn-amber btn-md px-4" onClick={save}>
  Save
</button>

<button type="button" className="btn-quiet btn-sm" disabled={pending}>
  Cancel
</button>
```

## 8. Cross-references
- Related: ThemeSwitch, Dialog triggers, Composer send, HarnessDialog
- Foundations: `design/foundations/spacing.md`, `design/tokens/token-reference.md`
