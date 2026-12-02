/** Find a command or reference token ending at the caret, at a word boundary. */
export function composerTrigger(text, caret) {
  const before = text.slice(0, caret);
  const match = /(?:^|\s)([\/@])([^\s@]*)$/.exec(before);
  if (!match || (match[1] === "/" && match[2].includes("/"))) return null;
  return {
    kind: match[1] === "/" ? "command" : "reference",
    query: match[2],
    start: caret - match[2].length - 1,
    end: caret,
  };
}

/** Replace only the active token, preserving text after the caret. */
export function replaceComposerTrigger(text, trigger, value) {
  const before = text.slice(0, trigger.start);
  const after = text.slice(trigger.end);
  const suffix = after && !/^\s/.test(after) ? " " : after ? "" : " ";
  const inserted = value + suffix;
  return { text: before + inserted + after, caret: before.length + inserted.length };
}

/**
 * Skills the slash menu offers: only ones added to ADE (this project or My ADE).
 * Skills merely found in `.agents`/`.claude` folders stay importable, not offered.
 */
export function commandSkills(skills, query = "") {
  const needle = query.toLowerCase();
  return skills.filter(
    (skill) =>
      skill.scope === "ade" && `${skill.name} ${skill.description}`.toLowerCase().includes(needle),
  );
}

/** The built-in goal starter matches its command name in the slash menu. */
export function goalSuggestionMatches(query = "") {
  const needle = query.trim().toLowerCase();
  return !needle || "goal".startsWith(needle);
}
