import type { Agent } from "./types";

export function canUpdateHarness(agent: {
  custom?: boolean;
  installMethod?: string;
  updateArgv?: string[];
  harness?: { update?: string };
}): boolean;

export function pickerHarnessStatus(agent: Agent): {
  kind: "ready" | "signin" | "install" | "update" | "other-update" | "missing";
  label: string;
};
