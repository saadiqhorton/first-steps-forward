// The English model writes capitals with no punctuation. Dictation puts the text in a
// message box, so show it as ordinary lower-case text with a leading capital and "I".

/** "THE YELLOW LAMPS" -> "The yellow lamps"; "I'M SURE I'LL GO" -> "I'm sure I'll go". */
export function formatTranscript(raw: string): string {
  const text = raw.replace(/\s+/g, " ").trim().toLowerCase();
  if (!text) return "";
  const withI = text.replace(/\bi(?=$|\s|')/g, "I");
  return withI.charAt(0).toUpperCase() + withI.slice(1);
}
