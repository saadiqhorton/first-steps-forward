import { useCallback, useEffect, useState } from "react";
import type {
  BrowserStreamControl,
  BrowserTabs,
  ClientMessage,
} from "@/lib/ade/browser/browserStream";

type Control = "take" | "release";
interface ClosingTab {
  readonly scope: string;
  readonly id: string;
  readonly sent: boolean;
  /** Control was taken only for this close, so it goes back to the agent afterwards. */
  readonly handBack: boolean;
  readonly failed: boolean;
}

/**
 * Closes browser tabs whoever is driving. The server takes tab messages only from the viewer in
 * control, so while the agent drives this borrows control for the close and hands it back. The
 * borrow stays out of the reported control: the page is not resized and no "driving" banner shows.
 */
export function useTabClose({
  scope,
  control,
  tabs,
  streamOpen,
  send,
  changeControl,
}: {
  /** The conversation the tabs belong to. */
  scope: string;
  control: BrowserStreamControl | null;
  tabs: BrowserTabs | null;
  streamOpen: boolean;
  send: (message: ClientMessage) => boolean;
  changeControl: (action: Control) => Promise<boolean>;
}) {
  const [pending, setPending] = useState<ClosingTab | null>(null);
  // Leaving a conversation closes its stream, and the server hands control back with it.
  const closing = pending?.scope === scope ? pending : null;

  const closeTab = useCallback(
    async (id: string) => {
      if (closing || !streamOpen || !control || control.controller === "another-viewer") return;
      if (control.controller === "you") {
        send({ type: "tab", action: "close", id });
        return;
      }
      setPending({ scope, id, sent: false, handBack: true, failed: false });
      if (!(await changeControl("take")))
        setPending((current) => (current?.scope === scope && current.id === id ? null : current));
    },
    [scope, closing, streamOpen, control, send, changeControl],
  );

  // Sending is gated on the stream confirming control, so this retries on each control message.
  useEffect(() => {
    if (!closing || closing.sent || control?.controller !== "you") return;
    if (send({ type: "tab", action: "close", id: closing.id }))
      setPending((current) => (current === closing ? { ...closing, sent: true } : current));
  }, [closing, control, send]);

  // Hand back only once the tab is gone: the server drops work still queued at a release.
  const settled =
    !!closing &&
    (!streamOpen ||
      (closing.sent && (closing.failed || !tabs?.tabs.some((tab) => tab.id === closing.id))));
  const handBack = closing?.handBack ?? false;
  useEffect(() => {
    if (!settled) return;
    const done = () => setPending((current) => (current?.scope === scope ? null : current));
    if (handBack) void changeControl("release").then(done);
    else done();
  }, [settled, handBack, scope, changeControl]);

  const tabCloseFailed = useCallback(
    () => setPending((current) => (current?.sent ? { ...current, failed: true } : current)),
    [],
  );

  /** Control changed by the person, who then keeps it whatever a pending close was going to do. */
  const changeControlByHand = useCallback(
    (action: Control) => {
      setPending((current) => (current ? { ...current, handBack: false } : current));
      return changeControl(action);
    },
    [changeControl],
  );

  const reportedControl =
    control?.controller === "you" && handBack
      ? ({ ...control, controller: "agent" } as const)
      : control;

  return {
    closeTab,
    closingTabId: closing?.id ?? null,
    tabCloseFailed,
    changeControlByHand,
    reportedControl,
  };
}
