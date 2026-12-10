# Harness dialog

## 1. Metadata

- **Name:** HarnessDialog
- **Category:** ADE / overlay
- **Status:** active
- **Source:** `src/components/ade/HarnessDialog.tsx`

## 2. Overview

- When to use: Confirm then run a built-in CLI install or update command.
- When not to use: Custom ACP add/edit (`CustomAcpDialog`); picker install links that open this dialog.

## 3. Anatomy

- Radix `Dialog` (same stack as Agents / Custom ACP: one scrim, one Escape)
- Title, command `<pre>`, Run / Cancel, then streaming output + status
- No chrome X (`showClose={false}`); footer Cancel/Close is the only dismiss, so the name is unique
- Escape and overlay click are ignored while the job is running

## 4. Tokens used

- `border-border`, `bg-background`, `sm:rounded-md` (match Agents)
- `btn-amber` / `btn-quiet` `btn-md`
- Output on `--deck`

## 5. Props/API

- `agentId`, `kind: "install" | "update"`, `onClose`

## 6. States

- confirm (command shown)
- running (output streams, close disabled)
- succeeded / failed (`data-testid="harness-status"`)

## 7. Code example

```tsx
<HarnessDialog agentId="codex" kind="update" onClose={() => setHarness(null)} />
```

## 8. Cross-references

- AgentsPanel, AgentPicker, `design/components/dialog.md`
