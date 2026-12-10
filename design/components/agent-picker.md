# Agent picker

## 1. Metadata

- **Name:** AgentPicker
- **Category:** ADE / overlay
- **Status:** active
- **Source:** `src/components/ade/AgentPicker.tsx`

## 2. Overview

- When to use: Choose agent, model, effort, speed, and permission for a composer or follow-up.
- When not to use: Agents settings (`AgentsPanel`); one-off model field (`ModelPicker`).

## 3. Anatomy

- Dialog panel (`role="dialog"`, `data-testid="agent-picker"`)
- Five columns: Agent, Model, Effort, Speed, Permissions
- From `@[44rem]/picker` up: five-column grid, body `overflow-hidden` so each column scrolls. Below that, columns stack with a visible label per column and the body scrolls vertically (`overflow-y-auto`) so Effort / Speed / Permissions stay reachable.
- Agent rows: logo, name, version, install/update/sign-in
- Model: search, listed models, optional custom id
- Footer: check for updates, close-after-selection

## 4. Tokens used

- `card-panel`, `bg-surface`, `border-border`, `bg-primary/10` selected
- Focus: `focus-visible:outline-2 focus-visible:outline-primary` / ring-primary on search

## 5. Props/API

- `value: AgentSelection`, `onChange`, `onClose`
- `agentLocked?: string` when the session agent cannot change

## 6. States

- install / update / sign-in / ready per agent
- model listing loading, bundled catalog, unavailable (manual id)
- keyboard: column focus (`data` + arrow keys)

## 7. Code example

```tsx
<AgentPicker value={selection} onChange={onSelectionChange} onClose={() => setOpen(false)} />
```

## 8. Cross-references

- Composer, AgentsPanel, HarnessDialog, CustomAcpDialog, `design/components/tabs.md`
