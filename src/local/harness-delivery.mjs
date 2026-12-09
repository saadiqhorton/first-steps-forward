// How a follow-up joins a running turn. ADE never pretends a harness can
// steer mid-turn: `native` injects into the current run, `interrupt` stops
// that run and sends the message next, `none` can only queue.
export const STEER_NATIVE = "native";
export const STEER_INTERRUPT = "interrupt";
export const STEER_NONE = "none";

export const QUEUE_NOTE =
  "Send later waits until this step finishes, then sends automatically. You can edit or remove a waiting message until then.";

export function steerNote(mode) {
  if (mode === STEER_NATIVE)
    return "Send now goes into the current turn. The agent takes it into account before it finishes.";
  if (mode === STEER_NONE)
    return "This agent cannot take a message during the current turn. Send later queues it until this step finishes.";
  return "Send now stops this step and uses your message as the next turn.";
}

/**
 * Waiting follow-ups ADE owns (not the harness). Old sessions stored plain
 * strings; those still send. New items keep an id so the UI can edit or drop
 * one without sending the rest.
 * @param {unknown[]} [queued]
 * @param {unknown[][]} [attachmentBatches]
 */
export function normalizeQueue(queued = [], attachmentBatches = []) {
  return queued.map((item, index) => {
    if (
      item &&
      typeof item === "object" &&
      typeof (/** @type {{ prompt?: unknown }} */ (item).prompt) === "string"
    ) {
      const row =
        /** @type {{ id?: string, text?: string, prompt: string, attachments?: unknown[], messageId?: string, fileNote?: string }} */ (
          item
        );
      return {
        id: typeof row.id === "string" && row.id ? row.id : `q${index}`,
        text: typeof row.text === "string" ? row.text : row.prompt,
        prompt: row.prompt,
        attachments: Array.isArray(row.attachments)
          ? row.attachments
          : (attachmentBatches[index] ?? []),
        ...(typeof row.messageId === "string" && row.messageId ? { messageId: row.messageId } : {}),
        ...(typeof row.fileNote === "string" ? { fileNote: row.fileNote } : {}),
      };
    }
    const prompt = String(item ?? "");
    return {
      id: `q${index}`,
      text: prompt,
      prompt,
      attachments: attachmentBatches[index] ?? [],
    };
  });
}

/** @param {ReturnType<typeof normalizeQueue>} queue */
export function queuePrompts(queue) {
  return queue.map((item) => item.prompt).filter(Boolean);
}

/** @param {ReturnType<typeof normalizeQueue>} queue */
export function queueAttachments(queue) {
  return queue.flatMap((item) => item.attachments ?? []);
}

/**
 * Rebuild the prompt after the user edits the visible text, keeping the
 * attachment footer captured when the item was queued.
 * @param {ReturnType<typeof normalizeQueue>[number]} item
 * @param {string} text
 */
export function editedQueueItem(item, text) {
  const fileNote = item.fileNote ?? "";
  return { ...item, text, prompt: `${text}${fileNote}` };
}
