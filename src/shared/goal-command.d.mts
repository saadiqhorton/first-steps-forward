export type GoalCommand =
  { action: "inspect" | "pause" | "resume" | "clear" } | { action: "set"; condition: string };

export function parseGoalCommand(text: string): GoalCommand | null;
