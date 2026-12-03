// The microphone rule for server views: audio only, own origin, main frame; never video, never
// another origin, never screen. Exercised through the handlers installed on a fake session.
import assert from "node:assert/strict";
import { test } from "node:test";
import { installPermissionRules, mediaAllowed, type PermissionSession } from "../main/permissions.ts";

const ORIGIN = "http://127.0.0.1:3100";
const ALLOWED = new Set(["clipboard-sanitized-write", "fullscreen"]);

function session(origin: string | undefined, micAccess: () => Promise<boolean> = async () => true) {
  let request!: Parameters<PermissionSession["setPermissionRequestHandler"]>[0];
  let check!: Parameters<PermissionSession["setPermissionCheckHandler"]>[0];
  installPermissionRules(
    { setPermissionRequestHandler: (h) => (request = h), setPermissionCheckHandler: (h) => (check = h) },
    ALLOWED,
    { origin: () => origin, micAccess },
  );
  const ask = (permission: string, details: object) =>
    new Promise<boolean>((resolve) => request(null, permission, resolve, details));
  return { ask, check: (permission: string, details: object, from = ORIGIN) => check(null, permission, from, details) };
}

test("audio from the server's own main frame is allowed", async () => {
  const s = session(ORIGIN);
  assert.equal(await s.ask("media", { mediaTypes: ["audio"], requestingUrl: `${ORIGIN}/`, isMainFrame: true }), true);
  assert.equal(s.check("media", { mediaType: "audio", requestingUrl: `${ORIGIN}/`, isMainFrame: true }), true);
});

test("video, screen capture and unknown media are refused, alone or mixed with audio", async () => {
  const s = session(ORIGIN);
  for (const mediaTypes of [["video"], ["audio", "video"], [], undefined]) {
    assert.equal(await s.ask("media", { mediaTypes, requestingUrl: `${ORIGIN}/`, isMainFrame: true }), false, JSON.stringify(mediaTypes));
  }
  assert.equal(s.check("media", { mediaType: "video", requestingUrl: `${ORIGIN}/`, isMainFrame: true }), false);
  assert.equal(s.check("media", { mediaType: "unknown", requestingUrl: `${ORIGIN}/`, isMainFrame: true }), false);
  assert.equal(s.check("media", { requestingUrl: `${ORIGIN}/`, isMainFrame: true }), false);
  assert.equal(await s.ask("display-capture", { requestingUrl: `${ORIGIN}/`, isMainFrame: true }), false);
});

test("another origin, another port or scheme, and subframes get no microphone", async () => {
  const s = session(ORIGIN);
  for (const requestingUrl of ["http://127.0.0.1:3101/", "https://127.0.0.1:3100/", "http://evil.example/", "not a url"]) {
    assert.equal(await s.ask("media", { mediaTypes: ["audio"], requestingUrl, isMainFrame: true }), false, requestingUrl);
    assert.equal(s.check("media", { mediaType: "audio", requestingUrl, isMainFrame: true }, requestingUrl), false, requestingUrl);
  }
  assert.equal(await s.ask("media", { mediaTypes: ["audio"], requestingUrl: `${ORIGIN}/`, isMainFrame: false }), false);
  assert.equal(s.check("media", { mediaType: "audio", requestingUrl: `${ORIGIN}/`, isMainFrame: false }), false);
});

test("a session with no server origin (the shell, the default session) never gets the microphone", async () => {
  const s = session(undefined);
  assert.equal(await s.ask("media", { mediaTypes: ["audio"], requestingUrl: `${ORIGIN}/`, isMainFrame: true }), false);
});

test("the origin is read at request time, so a server that moved to https keeps working", async () => {
  let origin = ORIGIN;
  let request!: Parameters<PermissionSession["setPermissionRequestHandler"]>[0];
  installPermissionRules({ setPermissionRequestHandler: (h) => (request = h), setPermissionCheckHandler: () => undefined }, ALLOWED, {
    origin: () => origin,
    micAccess: async () => true,
  });
  const ask = (url: string) => new Promise<boolean>((resolve) => request(null, "media", resolve, { mediaTypes: ["audio"], requestingUrl: url, isMainFrame: true }));
  assert.equal(await ask("https://host:3100/"), false);
  origin = "https://host:3100";
  assert.equal(await ask("https://host:3100/"), true);
});

test("macOS: the system prompt decides, and a refusal or an error is a denial", async () => {
  const details = { mediaTypes: ["audio"], requestingUrl: `${ORIGIN}/`, isMainFrame: true };
  assert.equal(await session(ORIGIN, async () => false).ask("media", details), false);
  assert.equal(await session(ORIGIN, async () => Promise.reject(new Error("x"))).ask("media", details), false);
});

test("other permissions keep the old rule: only the allow-list", async () => {
  const s = session(ORIGIN);
  assert.equal(await s.ask("fullscreen", {}), true);
  assert.equal(await s.ask("clipboard-sanitized-write", {}), true);
  for (const p of ["geolocation", "notifications", "camera", "clipboard-read", "midi", "openExternal"]) assert.equal(await s.ask(p, {}), false, p);
  assert.equal(s.check("geolocation", {}), false);
  assert.equal(s.check("fullscreen", {}), true);
});

test("mediaAllowed needs the media permission itself", () => {
  assert.equal(mediaAllowed({ permission: "geolocation", mediaTypes: ["audio"], requestingUrl: `${ORIGIN}/`, isMainFrame: true }, ORIGIN), false);
});
