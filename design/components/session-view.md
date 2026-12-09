# Session view (steer and queue)

## 1. Metadata
- **Name:** SessionView
- **Category:** ADE / content
- **Status:** active
- **Source:** `src/components/ade/SessionView.tsx`, `src/components/ade/Composer.tsx`

## 2. Overview
- When to use: The running conversation: messages, permissions, failure banners, composer, queued follow-ups.
- Steer vs queue is one job, two moments: while the turn is running, Composer offers **Send now** / **Send later**. After ADE stops the process, the same items are **Waiting to send** with **Send these** / **Don't send**. Same `btn-amber` / `btn-quiet` `btn-sm` and `rounded-md` on both.

## 3. Anatomy
- Thread + goal + permission / dev-command cards
- Failure banners for `blocked` **and** `stopped` when `failureKind` is set (`provider_quota`, `model_not_found`, …). Copy says "Agents settings", not "Agents (settings)".
- Composer footer while `running`: Send later + Send now (hidden when `steerMode === "none"`)
- Queue card `data-testid="queued-messages"`: edit textarea with visible focus, Send these / Don't send

## 4. Tokens used
- `card-panel`, `border-border`, `btn-amber` / `btn-quiet`
- Focus on textareas: `focus-visible:outline-2 focus-visible:outline-primary`

## 5. Props/API
- Session payload: `status`, `failureKind`, `queuedMessages`, `steerMode`

## 6. States
- working / verifying / ready / blocked / stopped
- queue editing vs preview
- native / interrupt / none steer modes

## 7. Code example
Composer while running:
```tsx
<button type="button" className="btn-quiet btn-sm" data-testid="send-later">Send later</button>
<button type="button" className="btn-amber btn-sm" data-testid="send-now">Send now</button>
```

## 8. Cross-references
- Composer, SessionMessage, PermissionRequestCard, `.agents/skills/verify-ade-harnesses/features/steer-and-queue.md`
