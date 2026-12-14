# Workspace hub

## 1. Metadata
- **Name:** WorkspaceHub
- **Category:** ADE / home
- **Status:** active
- **Source:** `src/components/fsf/WorkspaceHub.tsx`

## 2. Overview
- Home for inbox, recent chats, projects. Card previews use `plainPreview` so Markdown markers (`**README**`) do not leak. Relative time uses `timeAgo` ("just now").
- Inbox checkboxes are 24×24 (`--space-6`) with `accent-color: var(--accent)`.

## 8. Cross-references
- TimeAgo (`src/lib/fsf/timeAgo.mjs`), Composer, ConversationList
