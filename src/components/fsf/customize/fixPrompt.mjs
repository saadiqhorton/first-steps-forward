// The follow-up the local service sends after failed checks starts with "<name> ran ..." and
// its notice with "<name> sent ...". Conversations saved before the rename say ADE, new ones say
// FSF, so the reader accepts both.
const NAMES = "(?:ADE|FSF)";
const OPENING = new RegExp(`^${NAMES} ran (?:its|the) checks`);
const SENT = new RegExp(`^${NAMES} sent`);

/** Is this the opening line of an automatic fix follow-up? */
export function isFixOpening(text) {
  return OPENING.test(text);
}

/** Is this the "sent the failing output to the agent" notice? */
export function isFixSentNotice(text) {
  return SENT.test(text ?? "");
}
