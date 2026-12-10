import "@xterm/xterm/css/xterm.css";
import {
  Terminal,
  type ITerminalAddon,
  type ITerminalInitOnlyOptions,
  type ITerminalOptions,
} from "@xterm/xterm";
import { useEffect, useRef, useState, type RefObject } from "react";

export type XtermTerminalListeners = {
  onBinary?(data: string): void;
  onCursorMove?(): void;
  onData?(data: string): void;
  onKey?(event: { key: string; domEvent: KeyboardEvent }): void;
  onLineFeed?(): void;
  onScroll?(newPosition: number): void;
  onSelectionChange?(): void;
  onRender?(event: { start: number; end: number }): void;
  onResize?(event: { cols: number; rows: number }): void;
  onTitleChange?(newTitle: string): void;
  customKeyEventHandler?(event: KeyboardEvent): boolean;
};

export type XtermTerminalProps = {
  addons?: ITerminalAddon[];
  options?: ITerminalOptions & ITerminalInitOnlyOptions;
  listeners?: XtermTerminalListeners;
};

/**
 * One xterm.js terminal opened in the element behind `ref`. It is created when the element
 * mounts and again whenever `options` or `addons` change identity, and disposed with the
 * element. `listeners` are read once, when each terminal is created.
 */
export function useXtermTerminal({ options, addons, listeners }: XtermTerminalProps = {}): {
  ref: RefObject<HTMLDivElement | null>;
  instance: Terminal | null;
} {
  const ref = useRef<HTMLDivElement | null>(null);
  const listenersRef = useRef(listeners);
  const [instance, setInstance] = useState<Terminal | null>(null);

  useEffect(() => {
    listenersRef.current = listeners;
  }, [listeners]);

  useEffect(() => {
    const terminal = new Terminal({
      fontFamily: "operator mono,SFMono-Regular,Consolas,Liberation Mono,Menlo,monospace",
      fontSize: 14,
      theme: { background: "#101420" },
      cursorStyle: "underline",
      cursorBlink: false,
      ...options,
    });
    for (const addon of addons ?? []) terminal.loadAddon(addon);
    const current = listenersRef.current;
    if (current?.onBinary) terminal.onBinary(current.onBinary);
    if (current?.onCursorMove) terminal.onCursorMove(current.onCursorMove);
    if (current?.onLineFeed) terminal.onLineFeed(current.onLineFeed);
    if (current?.onScroll) terminal.onScroll(current.onScroll);
    if (current?.onSelectionChange) terminal.onSelectionChange(current.onSelectionChange);
    if (current?.onRender) terminal.onRender(current.onRender);
    if (current?.onResize) terminal.onResize(current.onResize);
    if (current?.onTitleChange) terminal.onTitleChange(current.onTitleChange);
    if (current?.onKey) terminal.onKey(current.onKey);
    if (current?.onData) terminal.onData(current.onData);
    if (current?.customKeyEventHandler)
      terminal.attachCustomKeyEventHandler(current.customKeyEventHandler);
    if (ref.current) {
      terminal.open(ref.current);
      terminal.focus();
    }
    setInstance(terminal);
    return () => {
      terminal.dispose();
      setInstance(null);
    };
  }, [options, addons]);

  return { ref, instance };
}
