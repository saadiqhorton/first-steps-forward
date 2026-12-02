// @ts-check
import { createHash, randomUUID } from "node:crypto";

export const GOAL_TURN_LIMIT = 5;
export const GOAL_WINDOW_MS = 30 * 60_000;
export const GOAL_CONDITION_LIMIT = 2000;
const EVIDENCE_LIMIT = 1000;

/**
 * @typedef {{
 *   condition: string, status: "active" | "paused" | "reported-met",
 *   turns: number, turnLimit: number, deadline: number, reason?: string,
 *   evidence?: string, evidenceKeys: string[]
 * }} Goal
 */

/** @param {string} condition @returns {Goal} */
export function startGoal(condition) {
  return {
    condition,
    status: "active",
    turns: 0,
    turnLimit: GOAL_TURN_LIMIT,
    deadline: Date.now() + GOAL_WINDOW_MS,
    evidenceKeys: [],
  };
}

/** @param {{ goal?: Goal }} session @param {string} reason */
export function pauseGoal(session, reason) {
  if (session.goal?.status !== "active") return false;
  session.goal = { ...session.goal, status: "paused", reason };
  return true;
}

/** @param {Goal} goal */
export function goalTurn(goal) {
  const marker = "ADE_GOAL_RESULT_" + randomUUID();
  const prompt = [
    "Work toward the explicit session goal below within this project. Use the current session permissions and surface any blocker or need for input.",
    "Check the condition against concrete evidence before deciding the outcome. Use progress only for a newly verified result with an actionable next step. Use blocked when you need human input, permission, or cannot demonstrate progress.",
    "Summarize what you did, then put exactly one machine-readable result on the final line as follows. Use one status: met, progress, or blocked. Evidence should identify an observed command result, artifact, or other concrete observation (up to 1000 characters).",
    marker + ' {"status":"met|progress|blocked","evidence":"observed result"}',
    "Session goal condition: " + JSON.stringify(goal.condition),
    ...(goal.evidence ? ["Previous observation: " + JSON.stringify(goal.evidence)] : []),
  ].join("\n");
  return { marker, prompt };
}

/** @param {Goal} goal @param {string} marker @param {string} response @returns {Goal} */
export function settleGoal(goal, marker, response) {
  const pause = (reason) => ({ ...goal, status: /** @type {const} */ ("paused"), reason });
  const line = response.trimEnd().split("\n").at(-1)?.trim();
  if (!line?.startsWith(marker + " "))
    return pause("The agent did not provide a structured goal result.");
  let result;
  try {
    result = JSON.parse(line.slice(marker.length + 1));
  } catch {
    return pause("The agent provided an invalid goal result.");
  }
  const evidence = typeof result?.evidence === "string" ? result.evidence.trim() : "";
  if (!evidence || evidence.length > EVIDENCE_LIMIT)
    return pause("The agent did not provide usable goal evidence.");
  if (result.status === "met") return { ...goal, status: "reported-met", evidence };
  if (result.status === "blocked")
    return { ...pause("The agent reported a blocker or needs input."), evidence };
  if (result.status !== "progress") return pause("The agent provided an unknown goal status.");
  const evidenceKey = createHash("sha256")
    .update(evidence.toLowerCase().replace(/\s+/g, " "))
    .digest("hex");
  if (goal.evidenceKeys.includes(evidenceKey))
    return pause("The agent repeated previous evidence without showing new progress.");
  const next = { ...goal, evidence, evidenceKeys: [...goal.evidenceKeys, evidenceKey] };
  if (goal.turns >= goal.turnLimit)
    return { ...next, status: "paused", reason: "The goal reached its turn limit." };
  if (Date.now() >= goal.deadline)
    return { ...next, status: "paused", reason: "The goal reached its time limit." };
  return next;
}
