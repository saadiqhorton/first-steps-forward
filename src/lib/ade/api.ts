import type { ProjectDocument, Workflow } from "./types";
import { createDiffInterestController } from "./diffInterest.mjs";

export type RequestError = Error & { status?: number; authRequired?: boolean; code?: string };

export async function request<T>(
  url: string,
  method = "GET",
  data?: unknown,
  init?: Omit<RequestInit, "method" | "body" | "headers">,
): Promise<T> {
  const requestInit: RequestInit = { method, ...init };
  if (data) {
    requestInit.headers = { "content-type": "application/json" };
    requestInit.body = JSON.stringify(data);
  }
  const response = await fetch(url, requestInit);
  // 204 (a DELETE, for one) has no body to parse.
  if (response.status === 204) return undefined as T;
  const value = (await response.json()) as {
    error?: string;
    authRequired?: boolean;
    code?: string;
  };
  if (!response.ok) {
    const error: RequestError = new Error(value.error ?? `Local API returned ${response.status}`);
    error.status = response.status;
    error.authRequired = value.authRequired === true;
    if (value.code !== undefined) error.code = value.code;
    throw error;
  }
  return value as T;
}

export async function listWorkflows(): Promise<Workflow[]> {
  const data = await request<{ workflows: Workflow[] }>("/api/workflows");
  return data.workflows;
}

export async function listDocuments(projectId: string): Promise<ProjectDocument[]> {
  const data = await request<{ documents: ProjectDocument[] }>(
    `/api/editor/${projectId}/documents`,
  );
  return data.documents;
}

/** Register or clear Diff-tab interest so the 10s refresh runs full getDiff for this project. */
export async function watchDiff(projectId: string, diff: boolean): Promise<void> {
  await request("/api/events/interest", "POST", { projectId, diff });
}

const diffInterest = createDiffInterestController(watchDiff);

/**
 * Register Diff interest until cleanup runs. Sequences POSTs so a late watch
 * cannot leave interest true after unmount / fast tab churn.
 */
export function beginDiffInterest(projectId: string): () => void {
  return diffInterest.watch(projectId);
}
