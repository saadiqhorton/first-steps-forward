// Adapted from T3 Code (https://github.com/pingdotgg/t3code): apps/server/src/preview/ServerBrowserStream.ts
// and the viewer half of apps/server/src/preview/ServerBrowser.ts.
// Copyright (c) 2026 T3 Tools Inc. MIT License; see THIRD_PARTY_NOTICES.md.
//
// Serves the agent computer's live browser to viewers over WebSocket. Each viewer
// gets its own screencast from the browser session; frames are binary JPEG and
// are acked to Chromium only after the viewer acks them. Project-level state
// (nav, viewport, pointer, dialog, control) is shared by all viewers of a project.
// It has no listener of its own: the server that serves ADE hands it the
// /preview-stream upgrades (see handleUpgrade in ade-local.mjs).
import { randomBytes, timingSafeEqual } from "node:crypto";
import { WebSocket, WebSocketServer } from "ws";
import { browserScope } from "./browser-scope.mjs";
import {
  CLIENT_STREAM_MESSAGE_TYPES,
  DEFAULT_VIEWPORT,
  INPUT_BUTTONS,
  MAX_INPUT_TEXT_CHARS,
  MAX_MODIFIER_MASK,
  STREAM_PATH,
  STREAM_CLOSE_CODES,
  STREAM_QUERY_PARAMS,
  viewportAcceptable,
  WEBSOCKET_CLOSE_REASON_MAX_BYTES,
} from "../shared/browser-contract.mjs";

const DEFAULT_MAX_WIDTH = DEFAULT_VIEWPORT.width;
const MAX_WIDTH = 7680;
const DEFAULT_MAX_HEIGHT = DEFAULT_VIEWPORT.height;
const MAX_HEIGHT = 4320;
const DEFAULT_QUALITY = 70;
const MAX_QUALITY = 100;
const MAX_SOCKET_BUFFER_BYTES = 8 * 1024 * 1024;
const MAX_UNACKNOWLEDGED_FRAMES = 64;
// Per-frame overhead T3 adds to the buffer estimate (WebSocket frame header).
const FRAME_OVERHEAD_BYTES = 14;
// Keep host error messages inside the WebSocket close-reason limit.
const {
  reconnect: CLOSE_RECONNECT,
  slowViewer: CLOSE_SLOW_VIEWER,
  internal: CLOSE_INTERNAL,
  badRequest: CLOSE_BAD_REQUEST,
  unauthorized: CLOSE_UNAUTHORIZED,
  hostUnavailable: CLOSE_HOST_UNAVAILABLE,
} = STREAM_CLOSE_CODES;

const intParam = (params, name, fallback, max) => {
  const value = Number(params.get(name));
  return Number.isFinite(value) && value > 0 ? Math.min(Math.round(value), max) : fallback;
};

const finiteNumber = (value) =>
  typeof value === "number" && Number.isFinite(value) ? value : null;
const isModifiers = (value) => Number.isInteger(value) && value >= 0 && value <= MAX_MODIFIER_MASK;

function parseMessage(data) {
  try {
    const message = JSON.parse(data.toString());
    return typeof message === "object" && message !== null && !Array.isArray(message)
      ? message
      : null;
  } catch {
    return null;
  }
}

/** Validates a viewer's input message and returns the session input shape, or null. */
function inputFrom(msg) {
  switch (msg.type) {
    case "mouse": {
      if (!["move", "down", "up"].includes(msg.action) || !INPUT_BUTTONS.includes(msg.button))
        return null;
      const x = finiteNumber(msg.x);
      const y = finiteNumber(msg.y);
      if (x === null || y === null || !isModifiers(msg.modifiers)) return null;
      const buttons = finiteNumber(msg.buttons) ?? 0;
      const clickCount = finiteNumber(msg.clickCount) ?? (msg.action === "move" ? 0 : 1);
      return {
        type: "mouse",
        action: msg.action,
        x,
        y,
        button: msg.button,
        buttons,
        clickCount,
        modifiers: msg.modifiers,
      };
    }
    case "wheel": {
      const x = finiteNumber(msg.x);
      const y = finiteNumber(msg.y);
      const deltaX = finiteNumber(msg.deltaX);
      const deltaY = finiteNumber(msg.deltaY);
      if ([x, y, deltaX, deltaY].includes(null) || !isModifiers(msg.modifiers)) return null;
      return { type: "wheel", x, y, deltaX, deltaY, modifiers: msg.modifiers };
    }
    case "key": {
      if (!["down", "up"].includes(msg.action)) return null;
      if (typeof msg.key !== "string" || msg.key.length === 0) return null;
      if (typeof msg.code !== "string" || !isModifiers(msg.modifiers)) return null;
      if (msg.keyCode !== undefined && finiteNumber(msg.keyCode) === null) return null;
      if (msg.text !== undefined && typeof msg.text !== "string") return null;
      return {
        type: "key",
        action: msg.action,
        key: msg.key,
        code: msg.code,
        modifiers: msg.modifiers,
        ...(msg.keyCode !== undefined ? { keyCode: msg.keyCode } : {}),
        ...(msg.text !== undefined ? { text: msg.text } : {}),
      };
    }
    case "text": {
      if (typeof msg.text !== "string" || msg.text.length === 0) return null;
      if (msg.text.length > MAX_INPUT_TEXT_CHARS) return null;
      return { type: "text", text: msg.text };
    }
    case "probe": {
      const x = finiteNumber(msg.x);
      const y = finiteNumber(msg.y);
      if (x === null || y === null) return null;
      return { type: "probe", x, y };
    }
    default:
      return null;
  }
}

// Both inputs are either wheel events or hover moves from the same viewer.
function mergeMotion(previous, next) {
  if (next.type === "mouse") {
    previous.x = next.x;
    previous.y = next.y;
    return true;
  }
  if (
    previous.x !== next.x ||
    previous.y !== next.y ||
    Math.sign(previous.deltaX) !== Math.sign(next.deltaX) ||
    Math.sign(previous.deltaY) !== Math.sign(next.deltaY)
  )
    return false;
  previous.deltaX += next.deltaX;
  previous.deltaY += next.deltaY;
  return true;
}

const controllerFor = (state, viewerId) =>
  state.owner === viewerId ? "you" : state.owner !== null ? "another-viewer" : "agent";

const navMessage = (nav) => ({
  type: "nav",
  url: nav.url,
  title: nav.title,
  loading: nav.loading,
  canGoBack: nav.canGoBack,
  canGoForward: nav.canGoForward,
  error: nav.error ?? null,
  fileNotShown: nav.fileNotShown ?? null,
  // The first page on a tab, so a viewer can show the browser the agent just opened.
  opened: nav.opened === true,
});

const safeCall = (fn) => {
  try {
    fn();
  } catch {} // eslint-disable-line ade/no-swallowed-error, no-empty -- Keeps a WebSocket close reason within the 123-byte limit
};

/** Keeps a WebSocket close reason within the 123-byte limit. */
function hostReason(message) {
  let text = String(message);
  while (Buffer.byteLength(JSON.stringify({ message: text })) > WEBSOCKET_CLOSE_REASON_MAX_BYTES) {
    text = text.slice(0, -1);
  }
  return JSON.stringify({ message: text });
}

/**
 * @param {{
 *   hub: { existing(projectId: string): Promise<any> },
 *   controls: { for(projectId: string): any },
 *   originAllowed: (origin: string, req: import("node:http").IncomingMessage) => boolean,
 * }} options
 */
export function createBrowserStreamServer({ hub, controls, originAllowed }) {
  const token = randomBytes(24).toString("hex");
  const rooms = new Map();
  const wss = new WebSocketServer({ noServer: true });

  const tokenMatches = (given) => {
    if (typeof given !== "string") return false;
    const a = Buffer.from(given);
    const b = Buffer.from(token);
    return a.length === b.length && timingSafeEqual(a, b);
  };

  const send = (rec, message) => {
    if (rec.ws.readyState === WebSocket.OPEN) rec.ws.send(JSON.stringify(message));
  };
  const sendError = (rec, error) =>
    send(rec, { type: "error", message: String(error?.message ?? error) });
  const sendControl = (rec, room, state = room.control.state()) =>
    send(rec, {
      type: "control",
      canOperate: true,
      controller: controllerFor(state, rec.viewerId),
      generation: state.generation,
      dialog: room.dialog,
      fileChooser: room.fileChooser,
    });
  const broadcast = (room, message) => {
    for (const rec of room.viewers) send(rec, message);
  };
  const broadcastControl = (room, state) => {
    for (const rec of room.viewers) sendControl(rec, room, state);
  };
  const guarded = (rec, promise) => promise.catch((error) => sendError(rec, error));

  function teardown(room) {
    if (room.closed) return;
    room.closed = true;
    if (rooms.get(room.projectId) === room) rooms.delete(room.projectId);
    for (const off of room.unsubs.splice(0)) safeCall(off);
  }

  function teardownIfEmpty(room) {
    if (room.viewers.size === 0) teardown(room);
  }

  /** Shared state for one project, alive while at least one viewer is attached. */
  function roomFor(projectId) {
    let room = rooms.get(projectId);
    if (room) return room;
    room = {
      projectId,
      session: null,
      control: controls.for(projectId),
      viewers: new Set(),
      pendingMotion: null,
      dialog: null,
      fileChooser: null,
      unsubs: [],
      closed: false,
      ready: null,
    };
    rooms.set(projectId, room);
    room.ready = hub.existing(projectId).then(
      (session) => {
        if (!session) throw new Error("The agent computer's browser is not running.");
        if (room.closed) return;
        room.session = session;
        room.dialog = session.pendingDialog();
        room.fileChooser = session.fileChooser();
        room.unsubs.push(
          session.on("nav", (nav) => broadcast(room, navMessage(nav))),
          session.on("tabs", (tabs) => broadcast(room, { type: "tabs", ...tabs })),
          session.on("downloads", (downloads) => broadcast(room, { type: "downloads", downloads })),
          session.on("viewport", (size) => {
            for (const viewer of room.viewers)
              if (!viewer.recordingTabId || viewer.recordingTabId === size.tabId)
                send(viewer, { type: "viewport", width: size.width, height: size.height });
          }),
          session.on("pointer", (p) =>
            broadcast(room, {
              type: "pointer",
              phase: p.phase,
              tabId: p.tabId,
              x: p.x,
              y: p.y,
              sequence: p.sequence,
            }),
          ),
          session.on("recording-key", (event) => {
            for (const viewer of room.viewers)
              if (viewer.showRecordingKeys && viewer.recordingTabId === event.tabId)
                send(viewer, { type: "recording-key", label: event.label });
          }),
          session.on("dialog", (dialog) => {
            room.dialog = dialog ?? null;
            broadcastControl(room);
          }),
          // The page's open file picker; the viewer in control answers it over HTTP.
          session.on("fileChooser", (fileChooser) => {
            room.fileChooser = fileChooser ?? null;
            broadcastControl(room);
          }),
          session.on("closed", () => {
            // The browser is gone. Drop this room now so reconnecting viewers get a
            // fresh session, then close the current viewers so they reconnect.
            teardown(room);
            for (const rec of [...room.viewers]) rec.ws.close(CLOSE_RECONNECT, "browser closed");
          }),
          room.control.subscribe((state) => broadcastControl(room, state)),
        );
      },
      (error) => {
        teardown(room);
        throw error;
      },
    );
    // eslint-disable-next-line ade/no-swallowed-error -- Drops a viewer: stops its screencast, flushes its acks and releases control if owned
    room.ready.catch(() => {});
    return room;
  }

  /** Drops a viewer: stops its screencast, flushes its acks and releases control if owned. */
  function detach(rec) {
    if (rec.closed) return;
    rec.closed = true;
    for (const ack of rec.unacked.splice(0)) safeCall(ack);
    const stop = rec.stop;
    rec.stop = null;
    if (stop)
      Promise.resolve()
        .then(() => stop())
        // eslint-disable-next-line ade/no-swallowed-error -- Control belongs to the viewer id, not one socket. Release only when the
        .catch(() => {});
    const room = rec.room;
    if (!room) return;
    if (room.pendingMotion?.rec === rec) room.pendingMotion = null;
    room.viewers.delete(rec);
    // Control belongs to the viewer id, not one socket. Release only when the
    // owner's last socket closes, so a reconnecting tab keeps control.
    const ownerStillOpen = [...room.viewers].some((other) => other.viewerId === rec.viewerId);
    if (!ownerStillOpen && room.control.state().owner === rec.viewerId) {
      room.control.release(rec.viewerId, async () => room.session.releaseInput());
    }
    teardownIfEmpty(room);
  }

  function onFrame(rec, jpeg, ack) {
    if (rec.closed || rec.ws.readyState !== WebSocket.OPEN) {
      safeCall(ack);
      return;
    }
    // A slow viewer is dropped, but every frame still acks Chromium.
    if (
      rec.unacked.length >= MAX_UNACKNOWLEDGED_FRAMES ||
      rec.ws.bufferedAmount + jpeg.length + FRAME_OVERHEAD_BYTES > MAX_SOCKET_BUFFER_BYTES
    ) {
      safeCall(ack);
      detach(rec);
      rec.ws.close(CLOSE_SLOW_VIEWER, "slow viewer");
      return;
    }
    rec.unacked.push(ack);
    rec.ws.send(jpeg, { binary: true });
  }

  async function attach(rec, req) {
    const { ws } = rec;
    const params = new URL(req.url ?? "/", "http://127.0.0.1").searchParams;
    const origin = req.headers.origin ?? "";
    if (!tokenMatches(params.get("token")) || !originAllowed(origin, req)) {
      ws.close(CLOSE_UNAUTHORIZED, "unauthorized");
      return false;
    }
    const projectId = params.get("project") ?? "";
    const sessionId = params.get("session");
    const viewerId = params.get("viewer") ?? "";
    const tabId = params.get("tab");
    if (!projectId || !viewerId) {
      ws.close(CLOSE_BAD_REQUEST, "project and viewer are required");
      return false;
    }
    if (tabId !== null && !/^tab-\d+$/.test(tabId)) {
      ws.close(CLOSE_BAD_REQUEST, "invalid tab");
      return false;
    }
    rec.viewerId = viewerId;
    rec.maxWidth = intParam(params, STREAM_QUERY_PARAMS.maxWidth, DEFAULT_MAX_WIDTH, MAX_WIDTH);
    rec.maxHeight = intParam(params, STREAM_QUERY_PARAMS.maxHeight, DEFAULT_MAX_HEIGHT, MAX_HEIGHT);
    rec.quality = intParam(params, STREAM_QUERY_PARAMS.quality, DEFAULT_QUALITY, MAX_QUALITY);
    const frameRate = params.get(STREAM_QUERY_PARAMS.recordingFrameRate);
    rec.showRecordingKeys = params.get(STREAM_QUERY_PARAMS.recordingKeys) === "1" && !!tabId;
    rec.recordingTabId = tabId;

    const room = roomFor(browserScope(projectId, sessionId));
    try {
      await room.ready;
    } catch (error) {
      if (!rec.closed) ws.close(CLOSE_HOST_UNAVAILABLE, hostReason(error?.message ?? error));
      teardownIfEmpty(room);
      return false;
    }
    if (rec.closed || room.closed) {
      if (!rec.closed) ws.close(CLOSE_RECONNECT, "browser closed");
      teardownIfEmpty(room);
      return false;
    }
    rec.room = room;
    room.viewers.add(rec);
    let size;
    try {
      size = room.session.viewport(tabId);
    } catch {
      ws.close(CLOSE_BAD_REQUEST, "browser tab is no longer open");
      return false;
    }
    send(rec, { type: "viewport", width: size.width, height: size.height });
    sendControl(rec, room);
    if (typeof room.session.tabs === "function")
      send(rec, { type: "tabs", ...room.session.tabs() });
    if (typeof room.session.downloads === "function")
      send(rec, { type: "downloads", downloads: room.session.downloads() });
    send(rec, navMessage(room.session.nav()));
    try {
      const stop = await room.session.startScreencast(
        {
          maxWidth: rec.maxWidth,
          maxHeight: rec.maxHeight,
          quality: rec.quality,
          ...(frameRate === "30" || frameRate === "60"
            ? { ackPaceMs: 1000 / Number(frameRate) }
            : {}),
          ...(rec.showRecordingKeys ? { showRecordingKeys: true } : {}),
          ...(tabId ? { tabId } : {}),
        },
        (jpeg, ack) => onFrame(rec, jpeg, ack),
      );
      if (rec.closed)
        Promise.resolve()
          .then(() => stop())
          // eslint-disable-next-line ade/no-swallowed-error -- best-effort follow-up; caller does not own a user-visible failure path
          .catch(() => {});
      else rec.stop = stop;
    } catch (error) {
      sendError(rec, error);
      ws.close(CLOSE_INTERNAL, "screencast failed");
      return false;
    }
    return true;
  }

  async function handleMessage(rec, data) {
    const msg = parseMessage(data);
    const room = rec.room;
    if (!msg || !room || rec.closed) return;
    if (!CLIENT_STREAM_MESSAGE_TYPES.includes(msg.type)) return;
    const { control, session } = room;
    // Combine only adjacent motion waiting for Chromium. A click, tab
    // switch, modifier change or new owner must start a fresh group.
    const previousMotion = room.pendingMotion;
    if (msg.type !== "ack") room.pendingMotion = null;
    switch (msg.type) {
      case "ack": {
        const ack = rec.unacked.shift();
        if (ack) safeCall(ack);
        return;
      }
      case "navigate":
        if (typeof msg.url !== "string" || msg.url.length === 0) return;
        await guarded(
          rec,
          control.human(rec.viewerId, () => session.navigate(msg.url)),
        );
        return;
      case "history":
        if (msg.delta !== -1 && msg.delta !== 1) return;
        await guarded(
          rec,
          control.human(rec.viewerId, () => session.history(msg.delta)),
        );
        return;
      case "reload":
        if (msg.ignoreCache !== undefined && typeof msg.ignoreCache !== "boolean") return;
        await guarded(
          rec,
          control.human(rec.viewerId, () =>
            session.reload({ ignoreCache: msg.ignoreCache === true }),
          ),
        );
        return;
      case "stop-loading":
        await guarded(
          rec,
          control.humanInterrupt(rec.viewerId, () => session.stopLoading()),
        );
        return;
      case "resize": {
        const width = Math.round(Number(msg.width));
        const height = Math.round(Number(msg.height));
        if (!viewportAcceptable({ width, height })) return;
        await guarded(
          rec,
          control.human(rec.viewerId, () => session.resize(width, height)),
        );
        return;
      }
      case "tab-audio":
        if (
          typeof msg.id !== "string" ||
          !/^tab-\d+$/.test(msg.id) ||
          typeof msg.muted !== "boolean"
        )
          return;
        await guarded(
          rec,
          control.human(rec.viewerId, () => session.setTabAudio(msg.id, msg.muted)),
        );
        return;
      case "tab":
        if (!["new", "select", "close"].includes(msg.action)) return;
        if (
          msg.action === "new" &&
          msg.profileId !== undefined &&
          (typeof msg.profileId !== "string" ||
            !/^(?:default|incognito|[0-9a-f-]{36})$/i.test(msg.profileId))
        )
          return;
        if (msg.action !== "new" && (typeof msg.id !== "string" || !/^tab-\d+$/.test(msg.id)))
          return;
        await guarded(
          rec,
          control.human(rec.viewerId, () =>
            msg.action === "new"
              ? session.newTab(msg.profileId)
              : msg.action === "select"
                ? session.selectTab(msg.id)
                : session.closeTab(msg.id),
          ),
        );
        return;
      case "dialog":
        if (typeof msg.accept !== "boolean") return;
        if (msg.promptText !== undefined && typeof msg.promptText !== "string") return;
        await guarded(
          rec,
          control.human(rec.viewerId, () =>
            session.dialog({
              accept: msg.accept,
              ...(msg.promptText !== undefined ? { promptText: msg.promptText } : {}),
            }),
          ),
        );
        return;
      default: {
        const input = inputFrom(msg);
        if (!input) return;
        const hover = input.type === "mouse" && input.action === "move" && !input.buttons;
        if (input.type === "wheel" || hover) {
          const { generation, owner } = control.state();
          if (owner !== rec.viewerId) return;
          const previous = previousMotion?.input;
          if (
            previousMotion?.rec === rec &&
            previousMotion.generation === generation &&
            previous.type === input.type &&
            previous.modifiers === input.modifiers &&
            mergeMotion(previous, input)
          ) {
            room.pendingMotion = previousMotion;
            return;
          }
          room.pendingMotion = { rec, generation, input };
        }
        await guarded(
          rec,
          control.human(rec.viewerId, async () => {
            if (room.pendingMotion?.input === input) room.pendingMotion = null;
            const result = await session.input(input);
            // A copy or cut key's text goes to this viewer's own clipboard.
            if (result?.copied) send(rec, { type: "clipboard", text: result.copied });
            // A touch probe only answers the viewer that asked, so it can raise a keyboard.
            if (result?.probe) send(rec, { type: "probe", ...result.probe });
          }),
        );
      }
    }
  }

  wss.on("connection", (ws, req) => {
    // Errors end the socket through its close event, so there is nothing else to do here.
    // eslint-disable-next-line ade/no-swallowed-error -- Errors end the socket through its close event, so there is nothing else to do here
    ws.on("error", () => {});
    const rec = { ws, viewerId: null, room: null, unacked: [], stop: null, closed: false };
    ws.on("close", () => detach(rec));
    const attached = attach(rec, req).catch(() => false);
    ws.on("message", (data) => {
      attached.then((ok) => {
        if (ok) return handleMessage(rec, data);
      });
    });
  });

  const handleUpgrade = (req, socket, head) => {
    const pathname = new URL(req.url ?? "/", "http://127.0.0.1").pathname;
    if (pathname !== STREAM_PATH) return false;
    wss.handleUpgrade(req, socket, head, (ws) => wss.emit("connection", ws, req));
    return true;
  };

  return {
    handleUpgrade,
    /**
     * @returns {string} origin-relative stream path for `projectId`, without the
     * per-viewer query params; the page resolves it against its own origin.
     */
    url(projectId, sessionId) {
      const params = new URLSearchParams({ project: projectId, token });
      if (sessionId) params.set("session", sessionId);
      return `${STREAM_PATH}?${params}`;
    },
    /** Disconnects every viewer. */
    async close() {
      for (const ws of wss.clients) ws.terminate();
      await new Promise((resolve) => wss.close(() => resolve()));
    },
  };
}
