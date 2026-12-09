import { request } from "./api";

/** A saved environment variable. The value never leaves the local service. */
export type CustomAcpEnvRef = { name: string; set: boolean };

export type CustomAcpAgent = {
  id: string;
  name: string;
  command: string;
  args: string[];
  cwd?: string;
  installArgv?: string[];
  updateArgv?: string[];
  versionArgv?: string[];
  npmPkg?: string;
  env: CustomAcpEnvRef[];
  createdAt: number;
  updatedAt: number;
};

export type CustomAcpInput = {
  name: string;
  command: string;
  args?: string[];
  cwd?: string | null;
  installArgv?: string[];
  updateArgv?: string[];
  versionArgv?: string[];
  npmPkg?: string | null;
  env?: Record<string, string | null>;
};

export const CUSTOM_ACP_QUERY_KEY = ["custom-acp"] as const;

export function getCustomAcpAgents() {
  return request<{ agents: CustomAcpAgent[] }>("/api/custom-acp");
}

export function addCustomAcpAgent(input: CustomAcpInput) {
  return request<{ agent: CustomAcpAgent }>("/api/custom-acp", "POST", input);
}

export function updateCustomAcpAgent(id: string, patch: CustomAcpInput) {
  return request<{ agent: CustomAcpAgent }>(
    `/api/custom-acp/${encodeURIComponent(id)}`,
    "PATCH",
    patch,
  );
}

export function removeCustomAcpAgent(id: string) {
  return request<{ ok: true }>(`/api/custom-acp/${encodeURIComponent(id)}`, "DELETE");
}
