/** Read a slash command only at the beginning of a project session message. */
export function parseGoalCommand(text) {
  const match = /^\/goal(?:\s+([\s\S]*))?$/.exec(text.trim());
  if (!match) return null;
  const condition = match[1]?.trim() ?? "";
  if (!condition) return { action: "inspect" };
  if (condition === "pause" || condition === "resume" || condition === "clear")
    return { action: condition };
  return { action: "set", condition };
}
