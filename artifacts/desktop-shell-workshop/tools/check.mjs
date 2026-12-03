/* Rendered check for the ADE Desktop workshop. Serves this folder (and src/ read-only
 * for the token imports) on a free port, loads the overview and every option in both
 * themes at 1440 width, runs the central interaction in each (connect with a password
 * in 1-4, switch servers in 5-8), the scenarios, window chrome, reduced motion, label
 * alignment at 90% zoom, a token/style lint of the mock CSS, and logs console errors.
 * Screenshots go to shots/. Temp files go to the repo's test-tmp/.
 * Usage: node tools/check.mjs */
import { chromium } from "playwright-core";
import { createServer } from "node:http";
import { readFile, mkdir, access, rm } from "node:fs/promises";
import { join, extname } from "node:path";
import { fileURLToPath } from "node:url";
import { homedir } from "node:os";

const dir = fileURLToPath(new URL("..", import.meta.url));
const repo = join(dir, "../..");
const outDir = join(dir, "shots");
const tmp = join(repo, "test-tmp", "desktop-shell-check");
await mkdir(outDir, { recursive: true });
await mkdir(tmp, { recursive: true });
process.env.TMPDIR = tmp; // keep the browser profile inside the repo, never the system tmp

const types = { ".html": "text/html; charset=utf-8", ".js": "text/javascript; charset=utf-8", ".css": "text/css; charset=utf-8", ".woff2": "font/woff2" };
const server = createServer(async (req, res) => {
  try {
    let p = decodeURIComponent(new URL(req.url, "http://x").pathname);
    if (p === "/") p = "/index.html";
    const base = p.startsWith("/src/") ? repo : dir;
    res.writeHead(200, { "content-type": types[extname(p)] || "application/octet-stream" });
    res.end(await readFile(join(base, p)));
  } catch {
    res.writeHead(404);
    res.end();
  }
});
await new Promise((r) => server.listen(0, "127.0.0.1", r));
if (server.address().port === 3100) throw new Error("refusing port 3100");
const base = `http://127.0.0.1:${server.address().port}/index.html`;

async function findChromium() {
  for (const c of [
    join(homedir(), ".cache/ms-playwright/chromium_headless_shell-1254/chrome-headless-shell-linux64/chrome-headless-shell"),
    join(homedir(), ".cache/ms-playwright/chromium-1254/chrome-linux64/chrome"),
    "/usr/bin/chromium",
  ]) {
    try { await access(c); return c; } catch { /* keep looking */ }
  }
}
const browser = await chromium.launch({ executablePath: await findChromium() });
const problems = [];
const fail = (m) => problems.push(m);
const pass = (m) => console.log(`ok  ${m}`);

async function open(hash, opts = {}) {
  const page = await browser.newPage({ viewport: { width: opts.width || 1440, height: 1000 }, reducedMotion: opts.reducedMotion || "no-preference" });
  page.setDefaultTimeout(6000);
  page.on("console", (m) => m.type() === "error" && fail(`console error (${hash || "overview"}): ${m.text().split("\n")[0]}`));
  page.on("pageerror", (e) => fail(`pageerror (${hash || "overview"}): ${e.message}`));
  await page.goto(base + hash, { waitUntil: "networkidle" });
  await page.waitForTimeout(150);
  return page;
}
const seg = (page, ctl, v) => page.locator(`#view-option [data-ctl='${ctl}'] button[data-v='${v}']`).click();
const shot = async (page, name) => {
  await page.locator("[data-ctl='fit'] button[data-v='fit']").click().catch(() => {});
  await page.waitForTimeout(80);
  return page.screenshot({ path: join(outDir, name), fullPage: true });
};
const state = (page) => page.evaluate(() => {
  const s = WS.state();
  return { view: s.view, sessions: s.sessions, remembered: [...s.remembered], local: s.servers.local.status, work: s.servers.work, servers: Object.fromEntries(Object.entries(s.servers).map(([k, v]) => [k, { status: v.status, attn: v.attn }])) };
});
const badgeSum = (mock) => mock.locator(".m-badge").evaluateAll((els) => els.reduce((n, e) => n + (Number(e.textContent) || 0), 0));

// --- lint the mock CSS: tokens only, none of the banned looks -----------------------
{
  const files = ["shared.css", "options/option-1.js", "options/option-2.js", "options/option-3.js", "options/option-4.js", "options/option-5.js", "options/option-6.js", "options/option-7.js", "options/option-8.js", "workshop.js"];
  let shared = await readFile(join(dir, "shared.css"), "utf8");
  // the two token-definition blocks may hold colour literals
  shared = shared.replace(/\.mock \{[\s\S]*?\n\}\n\.mock\[data-mock-theme="dark"\] \{[\s\S]*?\n\}/, "");
  const srcs = { "shared.css": shared };
  for (const f of files.slice(1)) srcs[f] = await readFile(join(dir, f), "utf8");
  for (const [f, text] of Object.entries(srcs)) {
    const css = f === "shared.css" ? text : [...text.matchAll(/css: `([\s\S]*?)`,?\s*\}\);/g)].map((m) => m[1]).join("\n") + (f === "workshop.js" ? [...text.matchAll(/style="([^"]*)"/g)].map((m) => m[1]).join("\n") : "");
    for (const [re, what] of [[/#[0-9a-fA-F]{3,8}\b/, "hex colour"], [/\b(rgb|rgba|hsl|hsla|oklch)\(/, "raw colour function"], [/\b\d+(\.\d+)?px\b/, "px value"], [/gradient\(|drop-shadow|blur\(/, "gradient or glow"], [/text-transform:\s*uppercase/, "uppercase label"], [/letter-spacing:\s*0?\.\d+em/, "tracked label"]]) {
      const m = css.match(re);
      if (m) fail(`lint ${f}: ${what} (${m[0]})`);
    }
    if (/[\u{1F300}-\u{1FAFF}✨✅❌]/u.test(text)) fail(`lint ${f}: emoji`);
    if (/New\s*✨/.test(text)) fail(`lint ${f}: New sparkle badge`);
  }
  pass("mock CSS lint (tokens only, no gradients, glows, emoji or tracked uppercase)");
}

// --- tokens exist; copied values match src/styles.css; icons match lucide-react --------------
{
  const read = (f) => readFile(join(repo, f), "utf8");
  const [tokens, foundation, styles] = await Promise.all([read("src/tokens.css"), read("src/components/arc/foundation.css"), read("src/styles.css")]);
  const block = (text, startRe) => {
    const i = text.search(startRe);
    if (i < 0) return "";
    const open = text.indexOf("{", i);
    let depth = 0, j = open;
    for (; j < text.length; j++) { if (text[j] === "{") depth++; else if (text[j] === "}" && --depth === 0) break; }
    return text.slice(open + 1, j);
  };
  const decls = (body) => new Map([...body.matchAll(/(--[\w-]+)\s*:\s*([^;]+);/g)].map((m) => [m[1], m[2].replace(/\s+/g, " ").trim()]));
  const rootLight = decls(block(styles, /^:root \{/m));
  const rootDark = decls(block(styles, /^:root\[data-theme="dark"\] \{/m));
  const theme = decls(block(styles, /@theme[^{]*\{/));
  const known = new Set([...decls(tokens).keys(), ...decls(foundation).keys(), ...rootLight.keys(), ...rootDark.keys(), ...theme.keys()]);
  const shared = await readFile(join(dir, "shared.css"), "utf8");
  const mockLight = decls(block(shared, /^\.mock \{/m));
  const mockDark = decls(block(shared, /^\.mock\[data-mock-theme="dark"\] \{/m));
  // every var(--x) in shared.css, options/*.js and workshop.js (inside the mock) must be a real token
  const missing = new Set();
  for (const f of ["shared.css", "workshop.js", ...[1, 2, 3, 4, 5, 6, 7, 8].map((n) => `options/option-${n}.js`)]) {
    const text = await readFile(join(dir, f), "utf8");
    for (const m of text.matchAll(/var\((--[\w-]+)/g)) if (!known.has(m[1]) && !mockLight.has(m[1])) missing.add(`${f}: ${m[1]}`);
  }
  for (const m of missing) fail(`unknown token ${m}`);
  // light and dark copies must equal the :root / dark blocks of src/styles.css
  let compared = 0;
  for (const [name, v] of mockDark) {
    if (!rootDark.has(name)) { fail(`dark ${name} is not in the dark block of src/styles.css`); continue; }
    compared++;
    if (rootDark.get(name) !== v) fail(`dark ${name} differs: mock "${v}" vs src "${rootDark.get(name)}"`);
  }
  for (const [name, v] of mockLight) {
    if (!rootLight.has(name)) continue; // fonts, sizes defined only in @theme
    compared++;
    if (rootLight.get(name) !== v) fail(`light ${name} differs: mock "${v}" vs src "${rootLight.get(name)}"`);
  }
  // generated icons.js must match what lucide-react ships
  const { build } = await import("./gen-icons.mjs");
  if ((await build()) !== (await readFile(join(dir, "icons.js"), "utf8"))) fail("icons.js is out of date: run node tools/gen-icons.mjs");
  pass(`tokens: ${missing.size} unknown var(), ${compared} copied colour values match src/styles.css, icons.js matches lucide-react`);
}

// --- overview ---------------------------------------------------------------------
for (const theme of ["light", "dark"]) {
  const page = await open("");
  await page.locator(`#view-overview [data-ctl='theme'] button[data-v='${theme}']`).click();
  await page.waitForTimeout(100);
  const cards = await page.locator(".ov-card").count();
  const cu = await page.locator("#closeups .closeup").count();
  if (cards !== 8) fail(`overview ${theme}: expected 8 cards, got ${cards}`);
  if (cu < 7) fail(`overview ${theme}: expected close-ups, got ${cu}`);
  if ((await page.locator("#grid-A .ov-card").count()) !== 4 || (await page.locator("#grid-B .ov-card").count()) !== 4) fail("overview: parts not grouped 4 + 4");
  for (const sel of ["[data-role=pw]", ".m-badge", "[data-role=quick-menu]", ".scard", ".srv"]) if (!(await page.locator(`#closeups ${sel}`).count())) fail(`close-ups missing ${sel}`);
  if (await page.evaluate(() => document.documentElement.scrollWidth > document.documentElement.clientWidth + 2)) fail(`overview ${theme}: page scrolls sideways`);
  await page.screenshot({ path: join(outDir, `overview-${theme}.png`), fullPage: true });
  pass(`overview ${theme}: ${cards} cards, ${cu} close-ups`);
  await page.close();
}

// --- every option, both themes, hash routes ----------------------------------------
for (const id of [1, 2, 3, 4, 5, 6, 7, 8]) {
  for (const theme of ["light", "dark"]) {
    const page = await open(`#${id}`);
    await seg(page, "theme", theme);
    await page.waitForTimeout(100);
    const mock = page.locator("#stage-frame .mock");
    if ((await mock.count()) !== 1) fail(`option ${id}: no mock mounted`);
    if ((await mock.getAttribute("data-mock-theme")) !== theme) fail(`option ${id}: theme not applied`);
    if ((await page.locator("html").getAttribute("data-theme")) !== theme) fail(`option ${id}: page theme not applied`);
    if (await page.evaluate(() => document.documentElement.scrollWidth > document.documentElement.clientWidth + 2)) fail(`option ${id}: page scrolls sideways`);
    if ((await page.locator("#opt-title").innerText()).length < 3) fail(`option ${id}: no title`);
    await shot(page, `option-${id}-${theme}.png`);
    await page.close();
  }
  const page = await open(`#option-${id}`);
  if ((await page.locator("#stage-frame .mock").count()) !== 1) fail(`option ${id}: #option-${id} route did not mount`);
  await page.close();
}
{ // previous / next / back
  const page = await open("#4");
  await page.locator("#opt-next").click();
  if (!page.url().endsWith("#5")) fail("Next from 4 did not go to 5");
  await page.locator("#opt-prev").click();
  await page.locator("#opt-prev").click();
  if (!page.url().endsWith("#3")) fail("Previous did not go back");
  await page.locator(".optnav .back").click();
  await page.waitForTimeout(150);
  if (await page.locator("#view-overview").isHidden()) fail("Back did not return to the overview");
  pass("navigation: next, previous, back");
  await page.close();
}

// --- Part A: connect flow -----------------------------------------------------------
const A = {
  async focusAddr(page, mock, id) {
    if (id === 3 && !(await mock.locator("[data-role=add-panel]").count())) await mock.locator("[data-act=add-toggle]").click();
    if (id === 2) await mock.locator("[data-fk=addr]").click();
  },
  async pick(page, mock, id, srv) {
    if (id === 2) {
      await mock.locator("[data-fk=addr]").click();
      await mock.locator(`[data-act=sg][data-arg=${srv}]`).first().click();
    } else await mock.locator(`[data-act=connect][data-arg=${srv}]`).click();
  },
};
for (const id of [1, 2, 3, 4]) {
  const page = await open(`#${id}`);
  const mock = page.locator("#stage-frame .mock");
  const st = () => state(page);
  // 1. start local, then connect with no password
  if (id === 2) { await A.pick(page, mock, 2, "local"); } // sg on a stopped local starts it
  else await mock.locator("[data-act=start-local]").first().click();
  await page.waitForTimeout(300);
  if ((await st()).local !== "starting") fail(`option ${id}: local not Starting…`);
  if (id === 3 && !(await mock.locator(".o3-log div").count())) fail("option 3: no log tail while starting");
  await page.waitForFunction(() => WS.state().servers.local.status === "running", null, { timeout: 5000 }).catch(() => fail(`option ${id}: local never Running`));
  await A.pick(page, mock, id, "local");
  await mock.locator("[data-role=ade][data-server=local]").waitFor({ timeout: 4000 }).catch(() => fail(`option ${id}: local did not connect without a password`));
  if (await mock.locator("[data-fk=pw]").count()) fail(`option ${id}: local asked for a password`);
  await mock.locator("[data-act=back]").click();
  // 2. discovered server: wrong password, then right one, remember on
  await A.pick(page, mock, id, "home");
  const pw = mock.locator("[data-fk=pw]");
  await pw.waitFor({ timeout: 2000 }).catch(() => fail(`option ${id}: no password step`));
  if (!(await mock.locator("[data-change=remember]").isChecked())) fail(`option ${id}: Remember this device not on by default`);
  if (!(await page.evaluate(() => document.activeElement?.dataset?.fk === "pw"))) fail(`option ${id}: password field not focused`);
  await shot(page, `option-${id}-password.png`);
  await pw.fill("nope");
  await page.keyboard.press("Enter");
  if (!(await mock.locator("[data-role=pw] .err").innerText().catch(() => "")).includes("isn't right")) fail(`option ${id}: wrong password shows no inline error`);
  if (!(await page.evaluate(() => document.activeElement?.dataset?.fk === "pw"))) fail(`option ${id}: focus lost after a wrong password`);
  await pw.fill("harbor");
  await page.keyboard.press("Enter");
  await mock.locator("[data-role=ade][data-server=home]").waitFor({ timeout: 4000 }).catch(() => fail(`option ${id}: harbor did not connect to home-server`));
  if (!(await st()).remembered.includes("home")) fail(`option ${id}: device not remembered`);
  await shot(page, `option-${id}-connected.png`);
  await mock.locator("[data-act=back]").click();
  await A.pick(page, mock, id, "home");
  await mock.locator("[data-role=ade][data-server=home]").waitFor({ timeout: 3000 }).catch(() => fail(`option ${id}: remembered device asked again`));
  await mock.locator("[data-act=back]").click();
  // Esc closes the password step
  await A.pick(page, mock, id, "studio");
  await mock.locator("[data-fk=pw]").waitFor({ timeout: 2000 }).catch(() => fail(`option ${id}: studio password step missing`));
  await page.keyboard.press("Escape");
  if (await mock.locator("[data-fk=pw]").count()) fail(`option ${id}: Esc did not close the password step`);
  // 3. older server: quiet note, not a block
  await A.pick(page, mock, id, "flex");
  if (!(await mock.locator("[data-role=pw] [data-role=ver-note]").count())) fail(`option ${id}: no version note on the password step`);
  await mock.locator("[data-fk=pw]").fill("harbor");
  await page.keyboard.press("Enter");
  await mock.locator("[data-role=ade][data-server=flex]").waitFor({ timeout: 4000 }).catch(() => fail(`option ${id}: FLEXTOP blocked by version`));
  if (!(await mock.locator(".ade [data-role=ver-note]").count())) fail(`option ${id}: no version note in the connected view`);
  await mock.locator("[data-act=back]").click();
  // 4. typed address: failure, then success
  await A.focusAddr(page, mock, id);
  const addr = mock.locator("[data-fk=addr]");
  await addr.fill("10.0.0.99");
  await page.keyboard.press("Enter");
  await mock.locator("[data-role=addr-error]").waitFor({ timeout: 3000 }).catch(() => fail(`option ${id}: no error for a 99 address`));
  const msg = await mock.locator("[data-role=addr-error]").innerText().catch(() => "");
  if (!msg.includes("Couldn't reach 10.0.0.99:3100. Check ADE is running there with ade --remote.")) fail(`option ${id}: address error text wrong: ${msg}`);
  if (id === 1) await shot(page, "option-1-address-error.png");
  await addr.fill("10.0.0.7");
  await page.keyboard.press("Enter");
  await mock.locator("[data-fk=pw]").waitFor({ timeout: 3000 }).catch(() => fail(`option ${id}: typed address did not reach the password step`));
  await mock.locator("[data-fk=pw]").fill("harbor");
  await page.keyboard.press("Enter");
  await mock.locator("[data-role=ade][data-server^=typed]").waitFor({ timeout: 4000 }).catch(() => fail(`option ${id}: typed address did not connect`));
  await mock.locator("[data-act=back]").click();
  // 5. offline server: Retry
  const retry = id === 2 ? mock.locator("[data-act=tile][data-arg=work]") : mock.locator("[data-act=retry][data-arg=work]");
  if (!(await retry.count())) fail(`option ${id}: work-vm has no Retry`);
  else {
    await retry.first().click();
    await page.waitForTimeout(150);
    if ((await st()).work.status !== "checking") fail(`option ${id}: Retry did not show Checking…`);
    await page.waitForFunction(() => WS.state().servers.work.note, null, { timeout: 3000 }).catch(() => fail(`option ${id}: Retry never finished`));
  }
  // 6. reset clears a draft and timers
  await A.focusAddr(page, mock, id);
  await mock.locator("[data-fk=addr]").fill("draft.example");
  await page.locator("#ctl-reset").click();
  await page.waitForTimeout(150);
  if ((await st()).local !== "stopped") fail(`option ${id}: reset left local running`);
  if (await mock.locator("[data-fk=addr]").evaluate((e) => e.value).catch(() => "")) fail(`option ${id}: reset kept the draft`);
  pass(`option ${id}: start, connect, password (wrong, right, remembered, Esc), older server, typed address (fail, success), retry, reset`);
  await page.close();
}
{ // option 2 keyboard path
  const page = await open("#2");
  const mock = page.locator("#stage-frame .mock");
  await mock.locator("[data-fk=addr]").click();
  if (!(await mock.locator("[data-role=suggestions]").count())) fail("option 2: focusing the bar did not open suggestions");
  await shot(page, "option-2-open.png");
  await mock.locator("[data-fk=addr]").fill("home");
  await page.keyboard.press("ArrowDown");
  await page.keyboard.press("ArrowDown");
  await page.keyboard.press("Enter");
  await mock.locator("[data-fk=pw]").waitFor({ timeout: 2000 }).catch(() => fail("option 2: keyboard pick did not open the password step"));
  await page.close();
  const p2 = await open("#2");
  await p2.locator("#stage-frame [data-fk=addr]").click();
  await p2.keyboard.press("Escape");
  if (await p2.locator("#stage-frame [data-role=suggestions]").count()) fail("option 2: Esc did not close suggestions");
  await p2.close();
  pass("option 2: arrows, Enter and Esc");
}

// --- Part B: switching, attention, adding, scenarios --------------------------------
const B = {
  async switchTo(page, mock, id, srv) {
    if (id === 5) await mock.locator(`[data-act=switch][data-arg=${srv}]`).first().click();
    if (id === 6) await mock.locator(`[data-fk=rail-${srv}]`).click();
    if (id === 7) { await mock.locator("[data-fk=pill]").click(); await mock.locator(`[data-role=quick-menu] [data-act=switch][data-arg=${srv}]`).click(); }
    if (id === 8) await mock.locator(`[data-win=launcher] [data-act=switch][data-arg=${srv}]`).click();
  },
  shows: (mock, id, srv) => (id === 8 ? mock.locator(`[data-win=${srv}] [data-role=ade]`) : mock.locator(`[data-role=ade][data-server=${srv}]`)),
  async openAdd(page, mock, id) {
    if (id === 5) await mock.locator("[data-fk=add]").click();
    if (id === 6) await mock.locator("[data-fk=home]").click();
    if (id === 7) { await mock.locator("[data-fk=pill]").click(); await mock.locator("[data-act=menu-add]").click(); }
    if (id === 8) await mock.locator("[data-act=launch-add]").click();
  },
};
for (const id of [5, 6, 7, 8]) {
  const page = await open(`#${id}`);
  const mock = page.locator("#stage-frame .mock");
  const st = () => state(page);
  if ((await st()).sessions.join() !== "local,home,flex") fail(`option ${id}: not three servers connected`);
  if ((await badgeSum(mock)) < 1) fail(`option ${id}: no attention signal for home-server`);
  await B.switchTo(page, mock, id, "home");
  await B.shows(mock, id, "home").waitFor({ timeout: 2000 }).catch(() => fail(`option ${id}: switching to home-server did not show it`));
  if (id !== 8 && (await mock.locator("[data-role=ade]").count()) !== 1) fail(`option ${id}: more than one server shown at once`);
  await shot(page, `option-${id}-home.png`);
  await mock.locator("[data-act=approve][data-arg=home]").click();
  if ((await badgeSum(mock)) !== 0) fail(`option ${id}: attention did not clear after Approve`);
  await B.switchTo(page, mock, id, "flex");
  await B.shows(mock, id, "flex").waitFor({ timeout: 2000 }).catch(() => fail(`option ${id}: switching to FLEXTOP did not show it`));
  if (!(await mock.locator("[data-role=ver-note]").count())) fail(`option ${id}: no quiet version note for FLEXTOP`);
  await B.switchTo(page, mock, id, "local");
  await B.shows(mock, id, "local").waitFor({ timeout: 2000 }).catch(() => fail(`option ${id}: switching back to This computer failed`));
  // add a server from the connect screen
  await B.openAdd(page, mock, id);
  const studio = id === 6 ? "[data-act=tile][data-arg=studio]" : "[data-act=connect][data-arg=studio]";
  await mock.locator(studio).first().waitFor({ timeout: 2000 }).catch(() => fail(`option ${id}: connect screen did not open`));
  await shot(page, `option-${id}-add.png`);
  await mock.locator(studio).first().click();
  await mock.locator("[data-fk=pw]").fill("harbor");
  await page.keyboard.press("Enter");
  await B.shows(mock, id, "studio").waitFor({ timeout: 4000 }).catch(() => fail(`option ${id}: adding studio-mac did not connect`));
  if (!(await st()).sessions.includes("studio")) fail(`option ${id}: studio-mac not added to the connected servers`);
  pass(`option ${id}: switch, attention clears, version note, add server`);
  await page.close();
}
{ // option 7: Ctrl+K, filter, Enter, Esc
  const page = await open("#7");
  const mock = page.locator("#stage-frame .mock");
  await page.keyboard.press("Control+k");
  if (!(await mock.locator("[data-role=quick-menu]").count())) fail("option 7: Ctrl+K did not open the menu");
  if (!(await page.evaluate(() => document.activeElement?.dataset?.fk === "q"))) fail("option 7: filter not focused");
  await page.keyboard.type("home");
  await page.keyboard.press("Enter");
  await mock.locator("[data-role=ade][data-server=home]").waitFor({ timeout: 2000 }).catch(() => fail("option 7: Ctrl+K, type, Enter did not switch"));
  if (await mock.locator("[data-role=quick-menu]").count()) fail("option 7: menu stayed open after switching");
  await page.keyboard.press("Control+k");
  await page.keyboard.press("Escape");
  if (await mock.locator("[data-role=quick-menu]").count()) fail("option 7: Esc did not close the menu");
  if (!(await page.evaluate(() => document.activeElement?.dataset?.fk === "pill"))) fail("option 7: focus did not return to the pill");
  pass("option 7: Ctrl+K, filter, Enter, Esc returns focus");
  await page.close();
}
for (const id of [5, 6, 7, 8]) {
  // scenario: agent waiting elsewhere
  let page = await open(`#${id}`);
  const mock = page.locator("#stage-frame .mock");
  await seg(page, "scenario", "elsewhere");
  const before = await badgeSum(mock);
  await page.waitForFunction(() => WS.state().servers.flex.attn === 1, null, { timeout: 5000 }).catch(() => fail(`option ${id}: no second attention signal`));
  await page.waitForTimeout(100);
  if ((await badgeSum(mock)) <= before) fail(`option ${id}: the new attention signal is not drawn`);
  await shot(page, `option-${id}-elsewhere.png`);
  await page.close();
  // scenario: server went offline
  page = await open(`#${id}`);
  const m2 = page.locator("#stage-frame .mock");
  await seg(page, "scenario", "offline");
  await m2.locator("[data-role=reconnecting]").waitFor({ timeout: 4000 }).catch(() => fail(`option ${id}: no Reconnecting… state`));
  if (!(await m2.locator("[data-role=reconnecting]").innerText().catch(() => "")).includes("Reconnecting to home-server…")) fail(`option ${id}: Reconnecting… text missing`);
  await shot(page, `option-${id}-offline.png`);
  await m2.locator("[data-act=retry-now]").click();
  await page.waitForFunction(() => WS.state().servers.home.status === "online", null, { timeout: 3000 }).catch(() => fail(`option ${id}: Retry now did not reconnect`));
  if (await m2.locator("[data-role=reconnecting]").count()) fail(`option ${id}: Reconnecting… stayed after recovery`);
  // reset clears timers and rebuilds: after the drop, Reset gives a fresh online server
  await seg(page, "scenario", "offline");
  await page.waitForFunction(() => WS.state().servers.home.status === "reconnecting", null, { timeout: 4000 });
  await page.locator("#ctl-reset").click();
  if ((await state(page)).servers.home.status !== "online") fail(`option ${id}: reset did not rebuild the offline scenario`);
  pass(`option ${id}: scenarios elsewhere and offline, Retry now, reset`);
  await page.close();
}


// --- dead-control check: Options 2 and 6 ------------------------------------------------
// After a Reset, put the mock in a state (by setting app state), activate every visible
// button, [role=button|tab|menuitem|option], link, input and checkbox one at a time (click, or
// type for text inputs) and require the mock's DOM, input values or checked states to change.
// Controls that are disabled, readonly, covered, or already the current selection
// (aria-selected / aria-pressed / aria-current) are exempt.
const CONTROL_SEL = "button, [role=button], [role=tab], [role=menuitem], [role=option], a[href], input";
const tagControls = (sel) => {
  const mock = document.querySelector("#stage-frame .mock");
  let n = 0;
  mock.querySelectorAll("[data-dc]").forEach((e) => e.removeAttribute("data-dc"));
  for (const el of mock.querySelectorAll(sel)) {
    if (el.closest("[inert]") || el.disabled || el.getAttribute("aria-disabled") === "true") continue;
    if (el.tagName === "INPUT" && el.readOnly) continue;
    const r = el.getBoundingClientRect();
    const cs = getComputedStyle(el);
    if (!r.width || !r.height || cs.visibility === "hidden" || cs.display === "none") continue;
    const hit = document.elementFromPoint(r.left + r.width / 2, r.top + r.height / 2);
    if (!hit || !(hit === el || el.contains(hit) || hit.contains(el))) continue;
    el.setAttribute("data-dc", String(n++));
  }
  return n;
};
const describeControl = (i) => {
  const el = document.querySelector(`#stage-frame .mock [data-dc="${i}"]`);
  if (!el) return null;
  const current = el.getAttribute("aria-selected") === "true" || el.getAttribute("aria-pressed") === "true" || ["true", "page"].includes(el.getAttribute("aria-current"));
  return { name: (el.getAttribute("aria-label") || el.textContent || el.getAttribute("placeholder") || el.tagName).trim().replace(/\s+/g, " ").slice(0, 40), tag: el.tagName, type: el.type || "", current };
};
const signature = () => {
  const mock = document.querySelector("#stage-frame .mock");
  const vals = [...mock.querySelectorAll("input")].map((x) => `${x.type}:${x.value}:${x.checked}`).join("|");
  return mock.innerHTML.replace(/ data-dc="\d+"/g, "") + "##" + vals + "##" + mock.getAttribute("data-mock-theme");
};
async function deadScan(optId, stateName, setup) {
  const page = await open(`#${optId}`);
  await page.locator("[data-ctl='fit'] button[data-v='fit']").click();
  const prep = async () => {
    await page.locator("#ctl-reset").click();
    await page.evaluate(`(() => { const app = WS.app(); const s = app.s; const P = WS.parts; ${setup}; app.render(); document.querySelector("#stage-frame .mock").scrollIntoView(); })()`);
    await page.waitForTimeout(25);
  };
  await prep();
  const orphans = await page.evaluate(() => {
    const mock = document.querySelector("#stage-frame .mock");
    const out = [];
    const walker = document.createTreeWalker(mock, NodeFilter.SHOW_TEXT);
    let n;
    while ((n = walker.nextNode())) {
      if (!/^(Connect|Open|Retry|Start ADE|Stop)$/.test(n.textContent.trim())) continue;
      const el = n.parentElement;
      const r = el.getBoundingClientRect();
      if (!r.width || getComputedStyle(el).visibility === "hidden") continue;
      if (!el.closest("button, [role=button], [role=menuitem], a[href]")) out.push(n.textContent.trim());
    }
    return out;
  });
  if (orphans.length) fail(`action text outside a button, option ${optId} [${stateName}]: ${orphans.join(", ")}`);
  const n = await page.evaluate(tagControls, CONTROL_SEL);
  let tested = 0;
  for (let i = 0; i < n; i++) {
    if (i) { await prep(); await page.evaluate(tagControls, CONTROL_SEL); }
    const info = await page.evaluate(describeControl, i);
    if (!info || info.current) continue;
    const before = await page.evaluate(signature);
    const el = page.locator(`#stage-frame .mock [data-dc="${i}"]`);
    try {
      if (info.tag === "INPUT" && !["checkbox", "radio"].includes(info.type)) { await el.click({ timeout: 2000 }); await page.keyboard.type("x"); }
      else await el.click({ timeout: 2000 });
    } catch (e) {
      fail(`dead control, option ${optId} [${stateName}]: "${info.name}" could not be activated`);
      continue;
    }
    await page.waitForTimeout(40);
    tested++;
    if ((await page.evaluate(signature)) === before) fail(`dead control, option ${optId} [${stateName}]: "${info.name}" (${info.tag.toLowerCase()}) changed nothing`);
  }
  await page.close();
  return tested;
}
const adeStates = (pre) => [
  ["ade base, waiting agent", ""],
  ["ade draft typed", "P.adeState(app,'home').draft='hello'"],
  ["ade attachment", "P.adeState(app,'home').attach=true; P.adeState(app,'home').draft='hi'"],
  ["ade model menu", "P.adeState(app,'home').mm=true"],
  ["ade projects menu", "P.adeState(app,'home').pm=true"],
  ["ade right pane hidden", "P.adeState(app,'home').rp=false"],
  ["ade ready conversation", "P.adeState(app,'home').conv=1"],
  ["ade complete conversation", "P.adeState(app,'home').conv=2"],
  ["ade new conversation", "P.adeState(app,'home').conv=-1"],
  ["ade inbox", "P.adeState(app,'home').nav='inbox'"],
  ["ade luna", "P.adeState(app,'home').nav='luna'"],
  ["ade files", "P.adeState(app,'home').sec='files'"],
  ["ade needs filter", "P.adeState(app,'home').filter='needs'"],
  ["ade diff tab", "P.adeState(app,'home').rtab='diff'"],
  ["ade second project", "P.adeState(app,'home').proj=1"],
].map(([n, x]) => [n, `${pre}; ${x}`]);
{
  const view2 = "s.sessions=['home']; s.view='home'; s.servers.home.attn=1; s.remembered.add('home')";
  const states2 = [
    ["connect screen", ""],
    ["suggestions open", "s.ui.open=true"],
    ["suggestions, highlighted row", "s.ui.open=true; s.ui.hl=2"],
    ["suggestions, local running", "s.ui.open=true; s.servers.local.status='running'"],
    ["suggestions, local starting", "s.ui.open=true; s.servers.local.status='starting'"],
    ["suggestions filtered", "s.addr.text='h'; s.ui.open=true"],
    ["local running", "s.servers.local.status='running'"],
    ["password step", "s.conn={id:'home',step:'password',pw:'',remember:true,error:null}"],
    ["password error, shown", "s.conn={id:'flex',step:'password',pw:'',remember:true,error:'That password isn\\'t right.',show:true}"],
    ["tile menu, remembered", "s.remembered.add('home'); s.ui.tmenu='home'"],
    ["tile menu, saved", "s.ui.tmenu='work'"],
    ["confirm forget", "s.remembered.add('home'); s.ui.confirm={kind:'forget',id:'home'}"],
    ["confirm remove saved", "s.ui.confirm={kind:'remove-saved',id:'work'}"],
    ["typed address error", "s.addr.text='10.0.0.99'; s.addr.error={norm:'10.0.0.99:3100'}"],
    ...adeStates(view2),
  ];
  let total = 0;
  for (const [name, setup] of states2) total += await deadScan(2, name, setup);
  pass(`dead-control check, option 2: ${total} controls activated across ${states2.length} states`);
  const view6 = "s.view='home'";
  const states6 = [
    ["rail with ADE, local", "s.view='local'"],
    ["connect screen", "s.view='connect'"],
    ["connect screen, suggestions", "s.view='connect'; s.ui.open=true"],
    ["connect screen, connecting", "s.view='connect'; s.conn={id:'studio',step:'connecting',pw:'',remember:true,error:null}"],
    ["connect screen, password", "s.view='connect'; s.conn={id:'studio',step:'password',pw:'',remember:true,error:null}"],
    ["connect screen, tile menu", "s.view='connect'; s.ui.tmenu='home'"],
    ["rail menu", "s.ui.smenu={id:'home',from:'rail'}"],
    ["bar menu", "s.ui.smenu={id:'home',from:'bar'}"],
    ["confirm remove from rail", "s.ui.confirm={kind:'remove-rail',id:'flex'}"],
    ["confirm forget", "s.ui.confirm={kind:'forget',id:'home'}"],
    ["reconnecting", "s.servers.home.status='reconnecting'; s.servers.home.attempt=2"],
    ["a disconnected server on the rail", "s.sessions=['local','flex']; s.view='local'"],
    ...adeStates(view6),
  ];
  total = 0;
  for (const [name, setup] of states6) total += await deadScan(6, name, setup);
  pass(`dead-control check, option 6: ${total} controls activated across ${states6.length} states`);
}

// --- window chrome ---------------------------------------------------------------------
for (const id of [1, 5, 8]) {
  const page = await open(`#${id}`);
  const mock = page.locator("#stage-frame .mock");
  for (const [chrome, sel, absent] of [["mac", ".wc-mac", ".wc-win"], ["win", ".wc-win", ".wc-mac"], ["linux", null, ".wc-mac, .wc-win"]]) {
    await seg(page, "chrome", chrome);
    await page.waitForTimeout(80);
    if (sel && !(await mock.locator(sel).count())) fail(`option ${id}: ${chrome} chrome missing ${sel}`);
    if (await mock.locator(absent).count()) fail(`option ${id}: ${chrome} chrome still shows ${absent}`);
    if (id === 8 || id === 5) await shot(page, `option-${id}-chrome-${chrome}.png`);
  }
  await page.close();
}
{ // option 8: windows open, focus and close
  const page = await open("#8");
  const mock = page.locator("#stage-frame .mock");
  if ((await mock.locator("[data-win]:not([data-win=launcher])").count()) !== 2) fail("option 8: expected two server windows and a launcher");
  await mock.locator("[data-win=launcher] [data-act=switch][data-arg=flex]").click();
  if (!(await mock.locator("[data-win=flex]").count())) fail("option 8: launcher did not open FLEXTOP's window");
  await mock.locator("[data-win=launcher] [data-act=win-close][data-arg=flex]").click();
  if (await mock.locator("[data-win=flex]").count()) fail("option 8: Close did not close the window");
  await mock.locator("[data-win=local] .tb").click({ position: { x: 300, y: 10 } });
  const z = await mock.evaluate((m) => ({ l: +m.querySelector("[data-win=local]").style.zIndex, h: +m.querySelector("[data-win=home]").style.zIndex }));
  if (z.l <= z.h) fail("option 8: clicking a window did not bring it to the front");
  pass("option 8: two windows + launcher, open, close, focus");
  await page.close();
}

// --- reduced motion --------------------------------------------------------------------
{
  const page = await open("#1", { reducedMotion: "reduce" });
  const mock = page.locator("#stage-frame .mock");
  await mock.locator("[data-act=start-local]").first().click();
  await page.waitForTimeout(200);
  const anim = await mock.locator(".sp i.pulse").first().evaluate((e) => getComputedStyle(e).animationName);
  if (anim !== "none") fail(`reduced motion: animation still runs (${anim})`);
  pass("prefers-reduced-motion stops animation");
  await page.close();
}

// --- button labels stay centred at 90% zoom ---------------------------------------------
for (const id of [1, 2, 3, 4, 5, 6, 7, 8]) {
  const page = await open(`#${id}`);
  await page.locator("[data-ctl='fit'] button[data-v='100']").click();
  const mock = page.locator("#stage-frame .mock");
  if (id === 7) await mock.locator("[data-fk=pill]").click();
  if (id <= 4) { // reach the password step so its buttons are measured too
    if (id === 2) await mock.locator("[data-fk=addr]").click();
    await mock.locator(id === 2 ? "[data-act=sg][data-arg=home]" : "[data-act=connect][data-arg=home]").first().click();
  }
  await page.evaluate(() => { document.body.style.zoom = "0.9"; });
  await page.waitForTimeout(100);
  const bad = await page.evaluate(() => {
    const out = [];
    for (const b of document.querySelectorAll("#stage-frame .mock .btn-xs, #stage-frame .mock .btn-sm, #stage-frame .mock .btn-md, #stage-frame .mock .m-mi, #stage-frame .mock .o5-main, #stage-frame .mock .pillbtn")) {
      const r = b.getBoundingClientRect();
      if (!r.width || b.closest("[hidden]")) continue;
      const walker = document.createTreeWalker(b, NodeFilter.SHOW_TEXT);
      let n, top = Infinity, bottom = -Infinity;
      while ((n = walker.nextNode())) {
        if (!n.textContent.trim()) continue;
        const range = document.createRange();
        range.selectNodeContents(n);
        const tr = range.getBoundingClientRect();
        top = Math.min(top, tr.top); bottom = Math.max(bottom, tr.bottom);
      }
      if (top === Infinity) continue;
      const off = (top + bottom) / 2 - (r.top + r.bottom) / 2;
      if (Math.abs(off) > 0.6 && !b.classList.contains("m-mi")) out.push(`${(b.textContent || "").trim().slice(0, 20)} off ${off.toFixed(2)}`);
    }
    return out;
  });
  if (bad.length) fail(`option ${id}: labels off-centre at 90% zoom: ${bad.slice(0, 4).join("; ")}`);
  await page.close();
}
pass("button labels centred at 90% zoom (0.6px tolerance)");

// --- fresh shots of Option 2's dropdown and tiles --------------------------------------
for (const theme of ["light", "dark"]) {
  const page = await open("#2");
  await seg(page, "theme", theme);
  await page.locator("[data-ctl='fit'] button[data-v='100']").click();
  await page.evaluate(() => { const app = WS.app(); app.s.servers.local.status = "running"; app.s.ui.open = true; app.s.ui.hl = 3; app.render(); });
  await page.waitForTimeout(100);
  await page.locator(".ab-wrap").screenshot({ path: join(outDir, `option-2-dropdown-${theme}.png`) });
  await page.evaluate(() => { const app = WS.app(); app.s.ui.open = false; app.s.remembered.add("home"); app.render(); });
  await page.waitForTimeout(100);
  await page.locator(".ab-tiles").screenshot({ path: join(outDir, `option-2-tiles-${theme}.png`) });
  await page.close();
}
pass("wrote shots/option-2-dropdown and option-2-tiles, light and dark");

// --- real vs mock comparison ----------------------------------------------------------
for (const [theme, ref] of [["light", "artifacts/shell-regression/1440-direct-conversation-detail.png"], ["dark", "artifacts/customize-ade-workshop/reference/live-ade-new-conversation-dark.png"]]) {
  const page = await open("#5", { width: 1600 }); // wide enough that the 1440 mock is not clipped
  await seg(page, "theme", theme);
  await page.locator("[data-ctl='fit'] button[data-v='100']").click();
  await page.waitForTimeout(150);
  const mockShot = await page.locator("#stage-frame .mock").screenshot();
  await page.close();
  const refData = (await readFile(join(repo, ref))).toString("base64");
  const cp = await browser.newPage({ viewport: { width: 2900, height: 960 } });
  await cp.setContent(`<body style="margin:0;background:#888;font:12px system-ui;color:#fff"><div style="display:flex;gap:20px;padding:10px;align-items:flex-start"><div><div style="padding:4px 0">Real ADE (${ref.split("/").pop()})</div><img style="width:1440px;display:block" src="data:image/png;base64,${refData}"></div><div><div style="padding:4px 0">Mock, option 5, connected view (title bar is the new Electron chrome)</div><img style="width:1440px;display:block" src="data:image/png;base64,${mockShot.toString("base64")}"></div></div></body>`);
  await cp.waitForTimeout(150);
  await cp.screenshot({ path: join(outDir, `compare-real-vs-mock-${theme}.png`), fullPage: true });
  await cp.close();
}
pass("wrote shots/compare-real-vs-mock-light.png and -dark.png");

await browser.close();
server.close();
await rm(tmp, { recursive: true, force: true });
console.log(problems.length ? `PROBLEMS:\n- ${[...new Set(problems)].join("\n- ")}` : "all checks passed");
process.exit(problems.length ? 1 : 0);
