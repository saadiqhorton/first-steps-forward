import type { Agent } from "./types";

export function canUpdateHarness(agent: {
  installMethod?: string;
  updateArgv?: string[];
}): boolean;

export function pickerHarnessStatus(agent: Agent): {
  kind: "ready" | "signin" | "install" | "update" | "other-update" | "missing";
  label: string;
};
