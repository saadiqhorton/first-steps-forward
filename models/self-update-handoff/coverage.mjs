/**
 * Covered JS for the self-update / Customize restart handoff model.
 * `npm test` hashes each function body (comments + whitespace stripped) and
 * compares to PINNED. When a pin drifts, re-check the model with
 * verify-ade-self-update-handoff, then update PINNED and the skill Sync commit.
 */
import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

export const REPO_ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../..");

/** @typedef {{ file: string, name: string }} CoveredFunction */

/** Every function the SelfUpdateHandoff model cites (skill coverage record). */
export const COVERED = Object.freeze([
  { file: "src/local/self-update.mjs", name: "createSelfUpdate" },
  { file: "src/local/self-update.mjs", name: "afterInstall" },
  { file: "src/local/self-update.mjs", name: "restartWhenIdle" },
  { file: "src/local/self-update.mjs", name: "begin" },
  { file: "src/local/self-update.mjs", name: "runNpmJob" },
  { file: "src/local/self-update.mjs", name: "runGitJob" },
  { file: "src/local/customize/update.mjs", name: "createUpdater" },
  { file: "src/local/customize/update.mjs", name: "check" },
  { file: "src/local/customize/update.mjs", name: "finish" },
  { file: "src/local/customize/update.mjs", name: "settleDone" },
  { file: "src/local/customize/update.mjs", name: "stay" },
  { file: "src/local/customize/update.mjs", name: "skip" },
  { file: "src/local/customize/update.mjs", name: "retry" },
  { file: "src/local/customize/update.mjs", name: "kick" },
  { file: "src/local/customize/switch.mjs", name: "createSwitch" },
  { file: "src/local/customize/switch.mjs", name: "restart" },
  { file: "src/local/customize/switch.mjs", name: "waitAndRestart" },
  { file: "src/local/customize/switch.mjs", name: "queueBuild" },
  { file: "src/local/customize/switch.mjs", name: "mineChanged" },
]);

/** pin key → sha256 of normalize(extract(name)) at the Sync commit. */
export const PINNED = Object.freeze({
  "src/local/self-update.mjs#createSelfUpdate":
    "e385da81b34750fc820b6176c979043db3eed44db2184fef6be282054cbc1ab0",
  "src/local/self-update.mjs#afterInstall":
    "f9c261e22d582708a120837c0606fd251ceecb0739f52ceb068056b5d40111e5",
  "src/local/self-update.mjs#restartWhenIdle":
    "94fc1d4b387e1d88c09a0a4cf53215db3349556488c1b71b52b31585ea376a67",
  "src/local/self-update.mjs#begin":
    "9a8b196e5298ec2312323c56d94c30a382df0ba0d2ffab4abb954bf7f1a23277",
  "src/local/self-update.mjs#runNpmJob":
    "ec1771b964c4357501de0ee525e90d4eaa655706357c48631e6c73d6b086e02d",
  "src/local/self-update.mjs#runGitJob":
    "b34c15b098743cc01467605f1e5f2d49d9b8f3c918d3cac77c95dbf0ff97bc7b",
  "src/local/customize/update.mjs#createUpdater":
    "0849af214690c63f31b9d8ff199065bd8b520991b37c08bd30df1ee7f26d1547",
  "src/local/customize/update.mjs#check":
    "12ea3a4d0a792bb4c2e0150d906171c0c159e95755ea27fd683a39dc407343e5",
  "src/local/customize/update.mjs#finish":
    "1c3a50958fa2ad9a320b8ca295c15b4d6e29ab185a20252ddc3e4d7d561922bc",
  "src/local/customize/update.mjs#settleDone":
    "8e69165c983a57a5caa9d9e9ba65592d1278cef204755d6d6e9913c6aa67d186",
  "src/local/customize/update.mjs#stay":
    "97ea4d541cec0d7b2e8259a4215c926527adb13725f4f6964e4f91fa114924e9",
  "src/local/customize/update.mjs#skip":
    "675a1f284540908ba238de559bf85967bf97b5abb8e517b3a76dd1f1c4ece62f",
  "src/local/customize/update.mjs#retry":
    "2f0a9a31c08f018502a0d1e29404e5f8955150bc3bfc340285b5b33838afe750",
  "src/local/customize/update.mjs#kick":
    "9282b04fc9c1b1e9487b72d84199005cc2106ca4130f03a6a30c790f2d5b2a82",
  "src/local/customize/switch.mjs#createSwitch":
    "72486edfad29f240a64b9c812c624727a0c789fff96b981be26a7ae779dddd96",
  "src/local/customize/switch.mjs#restart":
    "081d5075fb9c6720439ac13721cfc02f7a68180b6c25df5c5e8ae0db70d2636d",
  "src/local/customize/switch.mjs#waitAndRestart":
    "853dbadc3266e868938a22717b21724cd943bd4b3f1178a926acdc86d7f32cf6",
  "src/local/customize/switch.mjs#queueBuild":
    "dfe983a16e3f0c9fd33f90b933179cb4fb1a180733fd5306add3459750322e51",
  "src/local/customize/switch.mjs#mineChanged":
    "4d0d7a3203cfb0997b65a0814ed5faad519116262f85b4abb92445a46ddeaf24",
});

export const pinKey = (file, name) => `${file}#${name}`;

/**
 * Strip // and block comments and all whitespace. String / template interiors
 * keep their characters (including spaces) so content edits still change the hash.
 * @param {string} source
 */
export function normalizeSource(source) {
  let out = "";
  let i = 0;
  const emit = (ch) => {
    out += ch;
  };
  while (i < source.length) {
    const c = source[i];
    const n = source[i + 1];
    if (c === "/" && n === "/") {
      i += 2;
      while (i < source.length && source[i] !== "\n") i += 1;
      continue;
    }
    if (c === "/" && n === "*") {
      i += 2;
      while (i < source.length && !(source[i] === "*" && source[i + 1] === "/")) i += 1;
      i += 2;
      continue;
    }
    if (c === "'" || c === '"' || c === "`") {
      i = copyQuoted(source, i, emit);
      continue;
    }
    if (/\s/.test(c)) {
      i += 1;
      continue;
    }
    out += c;
    i += 1;
  }
  return out;
}

/**
 * Copy one quoted string or template starting at `i`, invoking `emit` for each
 * kept character. Returns the index after the closer.
 * @param {string} source
 * @param {number} i
 * @param {(ch: string) => void} emit
 */
function copyQuoted(source, i, emit) {
  const quote = source[i];
  emit(quote);
  i += 1;
  if (quote === "'" || quote === '"') {
    while (i < source.length) {
      const q = source[i];
      emit(q);
      if (q === "\\") {
        emit(source[i + 1] ?? "");
        i += 2;
        continue;
      }
      i += 1;
      if (q === quote) return i;
    }
    return i;
  }
  while (i < source.length) {
    const t = source[i];
    emit(t);
    if (t === "\\") {
      emit(source[i + 1] ?? "");
      i += 2;
      continue;
    }
    if (t === "`") return i + 1;
    if (t === "$" && source[i + 1] === "{") {
      emit("{");
      i += 2;
      let depth = 1;
      while (i < source.length && depth > 0) {
        const x = source[i];
        if (x === "'" || x === '"' || x === "`") {
          i = copyQuoted(source, i, emit);
          continue;
        }
        if (x === "/" && source[i + 1] === "/") {
          i += 2;
          while (i < source.length && source[i] !== "\n") i += 1;
          continue;
        }
        if (x === "/" && source[i + 1] === "*") {
          i += 2;
          while (i < source.length && !(source[i] === "*" && source[i + 1] === "/")) i += 1;
          i += 2;
          continue;
        }
        if (/\s/.test(x)) {
          i += 1;
          continue;
        }
        emit(x);
        if (x === "{") depth += 1;
        else if (x === "}") depth -= 1;
        i += 1;
      }
      continue;
    }
    i += 1;
  }
  return i;
}

/**
 * Index of a named function/method. Prefers `function name` / `async function
 * name`, else an object-method `async name(` / `name(` not preceded by `.`.
 * @param {string} source
 * @param {string} name
 */
export function findFunctionStart(source, name) {
  const decl = new RegExp(`(?:async\\s+)?function\\s+${name}\\b`);
  const declMatch = decl.exec(source);
  if (declMatch) return declMatch.index;

  const method = new RegExp(`(?:async\\s+)?${name}\\s*\\(`, "g");
  let m;
  while ((m = method.exec(source))) {
    if (m.index > 0 && source[m.index - 1] === ".") continue;
    // Skip call sites and `name =` / identifiers glued on the left.
    if (m.index > 0 && /[$\w]/.test(source[m.index - 1])) continue;
    return m.index;
  }
  return -1;
}

/**
 * Full text from the function keyword through the body's closing `}`.
 * @param {string} source
 * @param {number} start
 */
export function sliceFunctionAt(source, start) {
  let i = start;
  while (i < source.length && source[i] !== "(") i += 1;
  if (source[i] !== "(") throw new Error("function has no parameter list");
  i = skipBalanced(source, i, "(", ")");
  while (i < source.length && /\s/.test(source[i])) i += 1;
  if (source[i] !== "{") throw new Error("function has no body `{`");
  const end = skipBalanced(source, i, "{", "}");
  return source.slice(start, end);
}

/**
 * @param {string} source
 * @param {number} openIdx
 * @param {string} open
 * @param {string} close
 */
function skipBalanced(source, openIdx, open, close) {
  let depth = 0;
  let i = openIdx;
  while (i < source.length) {
    const c = source[i];
    const n = source[i + 1];
    if (c === "/" && n === "/") {
      i += 2;
      while (i < source.length && source[i] !== "\n") i += 1;
      continue;
    }
    if (c === "/" && n === "*") {
      i += 2;
      while (i < source.length && !(source[i] === "*" && source[i + 1] === "/")) i += 1;
      i += 2;
      continue;
    }
    if (c === "'" || c === '"') {
      const quote = c;
      i += 1;
      while (i < source.length) {
        if (source[i] === "\\") {
          i += 2;
          continue;
        }
        if (source[i] === quote) {
          i += 1;
          break;
        }
        i += 1;
      }
      continue;
    }
    if (c === "`") {
      i += 1;
      while (i < source.length) {
        if (source[i] === "\\") {
          i += 2;
          continue;
        }
        if (source[i] === "`") {
          i += 1;
          break;
        }
        if (source[i] === "$" && source[i + 1] === "{") {
          i = skipBalanced(source, i + 1, "{", "}");
          continue;
        }
        i += 1;
      }
      continue;
    }
    if (c === open) {
      depth += 1;
      i += 1;
      continue;
    }
    if (c === close) {
      depth -= 1;
      i += 1;
      if (depth === 0) return i;
      continue;
    }
    i += 1;
  }
  throw new Error(`unbalanced ${open}${close}`);
}

/**
 * @param {string} source
 * @param {string} name
 */
export function extractFunction(source, name) {
  const start = findFunctionStart(source, name);
  if (start < 0) throw new Error(`function ${name} not found`);
  return sliceFunctionAt(source, start);
}

/** @param {string} text */
export function hashNormalized(text) {
  return createHash("sha256").update(normalizeSource(text), "utf8").digest("hex");
}

/**
 * @param {string} [repoRoot]
 * @returns {{ key: string, file: string, name: string, hash: string }[]}
 */
export function hashCovered(repoRoot = REPO_ROOT) {
  /** @type {Map<string, string>} */
  const files = new Map();
  return COVERED.map(({ file, name }) => {
    if (!files.has(file)) files.set(file, readFileSync(path.join(repoRoot, file), "utf8"));
    const source = files.get(file) ?? "";
    const body = extractFunction(source, name);
    return { key: pinKey(file, name), file, name, hash: hashNormalized(body) };
  });
}

/**
 * @param {string} [repoRoot]
 */
export function checkPins(repoRoot = REPO_ROOT) {
  /** @type {{ key: string, name: string, file: string, actual: string, expected: string }[]} */
  const mismatches = [];
  for (const row of hashCovered(repoRoot)) {
    const expected = PINNED[row.key];
    if (expected !== row.hash) {
      mismatches.push({
        key: row.key,
        name: row.name,
        file: row.file,
        actual: row.hash,
        expected: expected || "(missing pin)",
      });
    }
  }
  for (const key of Object.keys(PINNED)) {
    if (!COVERED.some((c) => pinKey(c.file, c.name) === key)) {
      mismatches.push({
        key,
        name: key.split("#")[1] ?? key,
        file: key.split("#")[0] ?? "",
        actual: "(not in COVERED)",
        expected: PINNED[key],
      });
    }
  }
  return mismatches.length ? { ok: false, mismatches } : { ok: true };
}

export function pinDriftMessage(mismatch) {
  return (
    `${mismatch.name} in ${mismatch.file} no longer matches the self-update handoff model pin.\n` +
    `Re-check the model with the verify-ade-self-update-handoff skill, then update PINNED` +
    ` for ${mismatch.key} in models/self-update-handoff/coverage.mjs and the skill Sync commit.\n` +
    `expected ${mismatch.expected}\nactual   ${mismatch.actual}`
  );
}
