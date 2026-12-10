# Agents panel

## 1. Metadata
- **Name:** AgentsPanel
- **Category:** ADE / settings
- **Status:** active
- **Source:** `src/components/ade/AgentsPanel.tsx`

## 2. Overview
- When to use: Agents settings dialog: built-in CLIs, sign-in, install/update, custom ACP list.
- When not to use: Per-session picker (`AgentPicker`).

## 3. Anatomy
- Display `h1` "Agents & accounts"
- Built-in cards, then Custom ACP section, then a sticky **Add ACP harness** footer so the section is not lost below the fold
- Opens `HarnessDialog`, `CustomAcpDialog`, `SignInDialog`, `HarnessCommandsDialog`

## 8. Cross-references
- AgentPicker, CustomAcpDialog, HarnessDialog
