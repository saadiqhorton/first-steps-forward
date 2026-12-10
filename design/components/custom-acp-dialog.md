# Custom ACP dialog

## 1. Metadata
- **Name:** CustomAcpDialog
- **Category:** ADE / overlay
- **Status:** active
- **Source:** `src/components/ade/CustomAcpDialog.tsx`, `CustomAcpSection.tsx`

## 2. Overview
- When to use: Add or edit a local ACP harness (command + argv + env).
- When not to use: Built-in harness install (`HarnessDialog`); picker itself.

## 3. Anatomy
- Radix Dialog nested on Agents
- Fields: name, command, argv, optional cwd, env/secret rows (`h-[var(--control-height-md)]`)
- Phases: editing, **validating** (handshake shimmer `data-state="validating"`), saved, failed
- Validating can finish in one frame when the binary is missing; empty list and failed handshake stay on screen
- Agents panel has a sticky "Add ACP harness" so the section is reachable below the fold

## 4. Tokens used
- Dialog: `bg-background`, `sm:rounded-md`, `border-border`
- Fields: `--control-height-md`, `--opacity-disabled`
- Validating: `TextShimmer`, `border-border`

## 5. Props/API
- `target: { kind: "add" } | { kind: "edit", agent } | null`
- `onClose`, `onSaved`

## 6. States
- empty list, loading, error, ready
- validating handshake (easy to miss if the command fails immediately)
- saved / failed with retry

## 7. Code example
```tsx
<CustomAcpDialog target={dialog} onClose={() => setDialog(null)} onSaved={refresh} />
```

## 8. Cross-references
- AgentsPanel, HarnessDialog, AgentPicker, `.agents/skills/verify-ade-harnesses/features/custom-acp.md`
