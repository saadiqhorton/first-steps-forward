import { useState } from "react";
import type { FileChange } from "@/lib/ade/types";

export function DiffView({
  changes,
  unavailable = false,
}: {
  changes: FileChange[];
  unavailable?: boolean;
}) {
  const [open, setOpen] = useState<string | null>(null);
  if (unavailable)
    return (
      <p className="text-(length:--text-xs) text-muted-foreground">
        Changes unavailable for this earlier task.
      </p>
    );
  if (!changes.length)
    return <p className="text-(length:--text-xs) text-muted-foreground">No files changed yet.</p>;
  const added = changes.reduce((n, c) => n + c.added, 0);
  const removed = changes.reduce((n, c) => n + c.removed, 0);
  return (
    <div>
      <div className="mb-2 font-mono text-caption text-muted-foreground">
        {changes.length} file{changes.length === 1 ? "" : "s"} ·{" "}
        <span className="text-teal">+{added}</span> /{" "}
        <span className="text-danger">−{removed}</span>
      </div>
      <ul className="card-panel divide-y divide-border overflow-hidden">
        {changes.map((c) => {
          const isOpen = open === c.path;
          return (
            <li key={c.path}>
              <button
                onClick={() => setOpen(isOpen ? null : c.path)}
                aria-expanded={isOpen}
                className="flex w-full items-center gap-3 px-3 py-2 text-left hover:bg-foreground/[0.03]"
              >
                <span className="font-mono text-2xs text-muted-foreground" aria-hidden>
                  {isOpen ? "▾" : "▸"}
                </span>
                <span className="flex-1 truncate font-mono text-(length:--text-xs)">
                  {c.path}
                  {c.preExisting && (
                    <span
                      className="ml-2 rounded bg-primary/15 px-1.5 py-0.5 font-mono text-2xs text-primary-deep"
                      title="Already dirty before the agent ran — your uncommitted work"
                    >
                      Yours
                    </span>
                  )}
                </span>
                <span className="font-mono text-2xs">
                  <span className="text-teal">+{c.added}</span>{" "}
                  <span className="text-danger">−{c.removed}</span>
                </span>
              </button>
              {isOpen && (
                <pre className="overflow-x-auto bg-deck px-4 py-3 font-mono text-xs leading-relaxed text-deck-foreground">
                  {c.hunk.map((l, i) => (
                    <div
                      key={i}
                      className={
                        l.startsWith("+")
                          ? "bg-teal/30"
                          : l.startsWith("-")
                            ? "bg-danger/30"
                            : l.startsWith("@@")
                              ? "text-primary-deep"
                              : "text-deck-foreground/70"
                      }
                    >
                      {l}
                    </div>
                  ))}
                </pre>
              )}
            </li>
          );
        })}
      </ul>
    </div>
  );
}
