import test from "node:test";
import assert from "node:assert/strict";
import {
  STEER_INTERRUPT,
  STEER_NATIVE,
  STEER_NONE,
  editedQueueItem,
  normalizeQueue,
  queueAttachments,
  queuePrompts,
  steerNote,
} from "./harness-delivery.mjs";

test("normalizeQueue keeps ids so a waiting message can be edited or dropped", () => {
  const queue = normalizeQueue(
    [
      {
        id: "a",
        text: "fix the title",
        prompt: "fix the title",
        attachments: [{ path: "/a.png" }],
      },
      "also the footer",
    ],
    [[], [{ path: "/b.txt" }]],
  );
  assert.equal(queue[0].id, "a");
  assert.equal(queue[0].text, "fix the title");
  assert.deepEqual(queue[0].attachments, [{ path: "/a.png" }]);
  assert.equal(queue[1].id, "q1");
  assert.equal(queue[1].prompt, "also the footer");
  assert.deepEqual(queue[1].attachments, [{ path: "/b.txt" }]);
  assert.deepEqual(queuePrompts(queue), ["fix the title", "also the footer"]);
  assert.deepEqual(queueAttachments(queue), [{ path: "/a.png" }, { path: "/b.txt" }]);
});

test("editing a queued item keeps its attachment footer", () => {
  const item = normalizeQueue([
    {
      id: "a",
      text: "old",
      prompt: "old\n\nThe user attached these files",
      fileNote: "\n\nThe user attached these files",
    },
  ])[0];
  const edited = editedQueueItem(item, "new copy");
  assert.equal(edited.text, "new copy");
  assert.equal(edited.prompt, "new copy\n\nThe user attached these files");
  assert.equal(edited.id, "a");
});

test("steer copy is honest about native vs interrupt vs queue-only", () => {
  assert.match(steerNote(STEER_NATIVE), /current turn/);
  assert.match(steerNote(STEER_INTERRUPT), /stops this step/);
  assert.match(steerNote(STEER_NONE), /cannot take a message during the current turn/);
});
