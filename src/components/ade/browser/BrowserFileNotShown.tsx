// Adapted from T3 Code's PreviewUnreachable.tsx.
// Copyright (c) 2026 T3 Tools Inc. MIT License; see THIRD_PARTY_NOTICES.md.
import { FileWarning } from "lucide-react";
import { withBrowserSession } from "@/lib/ade/browser/api";
import type { BrowserFileNotShown as FileState } from "@/lib/ade/browser/browserStream";
import { openExternally } from "./browserActions";

export function BrowserFileNotShown({
  file,
  projectId,
  sessionId,
}: {
  file: FileState;
  projectId: string;
  sessionId: string | null;
}) {
  let host = file.url;
  try {
    host = new URL(file.url).host || file.url;
  } catch {} // eslint-disable-line ade/no-swallowed-error, no-empty -- Use the address as supplied
  return (
    <div
      className="absolute inset-0 z-[var(--z-chrome-ui)] overflow-y-auto bg-background text-foreground"
      role="status"
    >
      <div className="mx-auto flex min-h-full w-full max-w-xl flex-col px-6 py-8">
        <FileWarning className="mb-5 size-10 text-muted-foreground" aria-hidden />
        <h2 className="mb-3 text-xl font-medium">This file can’t be shown here</h2>
        <p className="text-sm text-muted-foreground">
          <span className="font-medium text-foreground">{file.fileName}</span> from {host} was
          downloaded instead.
        </p>
        <div className="mt-auto flex justify-end gap-2 pt-6">
          <button
            type="button"
            className="btn-quiet btn-sm"
            onClick={() => openExternally(file.url)}
          >
            Open in browser
          </button>
          {file.downloadId ? (
            <a
              className="btn-amber btn-sm"
              href={withBrowserSession(
                `/api/projects/${encodeURIComponent(projectId)}/browser/downloads/${encodeURIComponent(file.downloadId)}`,
                sessionId,
              )}
              download={file.fileName}
            >
              Download
            </a>
          ) : (
            <span className="px-3 py-1.5 text-xs text-muted-foreground">
              {file.status === "failed" ? "Download unavailable" : "Preparing download…"}
            </span>
          )}
        </div>
      </div>
    </div>
  );
}
