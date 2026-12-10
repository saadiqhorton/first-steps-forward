# Composer

## 1. Metadata

- **Name:** Composer
- **Category:** ADE / input
- **Status:** active
- **Source:** `src/components/ade/Composer.tsx` (+ attachments/suggestions siblings)

## 2. Overview

- When to use: New task or follow-up message input with agent picker, context refs, attachments, and send.
- When not to use: Plain search fields or settings forms.

## 3. Anatomy

- `card-panel` container with optional `extra` header slot
- Context pills row; autosizing textarea
- Attachment strip + drag overlay (`ComposerAttachments`)
- Suggestions popover (`/` commands, workflows, and skills; `@` files)
- The slash menu includes a goal starter that inserts `/goal `; typing `/goal <condition>` submits
  a new task with that observable outcome
- Footer: agent chip (opens `AgentPicker`), branch label, tool buttons, send / send-later / send-now
- The agent chip subtitle is `model · effort`, plus a short permission label when the permission is not `plan` (for example `· Auto-approve`), so a writable mode is visible while the picker is closed
- Dictation (`DictationControl`, in the tool group after attach): mic toggle (`aria-pressed`, "Start dictation" / "Stop dictation"; listening = `bg-amber/15 text-amber` + `animate-pulse-soft` dot) and a chevron `DropdownMenu` with a radio group of mics ("System default" + connected mics), an "Allow microphone access" item while names are hidden, and a note when the saved mic is unplugged. The chevron is hidden when the browser can't dictate; the mic button always shows and explains why on click. Logic: `src/lib/ade/dictation/`
- Dictation status strip (`role="status"` for listening/info, `role="alert"` + `text-danger` for failures)
- Optional error alert strip

## 4. Tokens used

- Panel/border utilities (`border-line` / `--border`, `text-dim` / `--text-muted`)
- Focus: textarea `focus-visible:outline-2 focus-visible:outline-primary`; panel may use `ring-primary/35`
- Danger text for `error`; disabled opacity on controls

## 5. Props/API

- `mode: "new" | "follow-up"`
- `selection: AgentSelection`, `onSelectionChange`
- `branch: string`
- `placeholder: string`
- `sending: boolean`
- `onSend: (text, files, delivery?, presentation?, goalCommand?) => Promise<boolean>`
- Optional: `projectId`, `disabledReason`, `error`, `initialText`, `extra`, `agentLocked`, `running`, `workflow`, `onWorkflowRemove`, `onWorkflowSelect`, `sessionId`, `draftStorageKey`, `steerMode`, `steerNote`

## 6. States

- default, focus-within (panel ring), dragging files, sending, disabled (`disabledReason` / `!draftReady`)
- running turn (Send later always; Send now when the harness can steer or interrupt; copy from `steerNote`). After stop, the same queue is SessionView "Waiting to send" with Send these / Don't send. Same `btn-amber` / `btn-quiet` `btn-sm`.
- error (footer `role="alert"`)
- dictating: textarea `readOnly`, live interim text shown at the caret captured on start, finals committed into the draft; Escape, the mic button, sending, unmount, or the composer becoming disabled stops it

## 7. Code example

```tsx
import { Composer } from "@/components/ade/Composer";

<Composer
  mode="follow-up"
  projectId={projectId}
  sessionId={sessionId}
  selection={selection}
  onSelectionChange={setSelection}
  branch={branch}
  placeholder="Follow-up message"
  sending={sending}
  running={running}
  onSend={handleSend}
/>;
```

## 8. Cross-references

- Related: SessionView (steer/queue), SessionMessage, AgentPicker, ComposerAttachments, DictationControl, ContextPills
