# Session Goal

## Metadata

- **Category:** ADE / feedback
- **Status:** active
- **Source:** `src/components/ade/SessionGoalCard.tsx` (rendered by `SessionView.tsx`)

## Use

Show a persistent goal and its controls in the session footer, above the composer. The condition
is primary; status, turn count, and any stop reason or reported evidence support it. “Agent reports
goal met” is the agent's claim, not ADE verification.

## Design

- Same footer card as “Waiting to send”: `rounded-md border border-line bg-paper px-4 py-3`.
- Header row: `Target` icon + “Goal” (`text-xs font-medium text-ink`), a status dot + label in the
  StatusPill style, and `Turn n of m` (`font-mono text-xs text-dim tabular-nums`) pushed right.
- Status colours: active `text-teal-deep` / `bg-teal` (pulses and shimmers while a turn runs),
  paused `text-amber-deep` / `bg-amber`, reported met `text-dim` / `bg-teal`.
- Condition in `text-ui text-ink`. Stop reason and evidence in a `dl`: `text-dim` terms,
  `text-ink` values, `text-xs`.
- Actions use `btn-sm` with a leading 14px icon: Resume is the card's one `btn-amber`;
  Pause and Clear are `btn-quiet`.
- The status row is `role="status"` with `aria-live="polite"`.

## Entry points

- New-task page hint uses the shared inline code chip
  (`rounded-xs border border-line bg-paper px-1.5 py-0.5 font-mono text-xs text-ink`).
- The slash menu lists “Start a goal” as a `Command`, with the `Target` icon.
