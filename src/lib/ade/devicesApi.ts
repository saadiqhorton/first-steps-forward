import { request, type RequestError } from "./api";

export type PairedDevice = {
  id: string;
  name: string;
  createdAt: string;
  lastSeenAt: string;
  current: boolean;
};

export type Hello = {
  ade: boolean | string;
  name: string;
  version: string;
  pairing: boolean;
  tls: boolean;
  fingerprint?: string;
};

export const DEVICES_QUERY_KEY = ["paired-devices"] as const;
export const HELLO_QUERY_KEY = ["ade-hello"] as const;

export function getHello() {
  return request<Hello>("/api/hello");
}

export async function getDevices(): Promise<PairedDevice[]> {
  const data = await request<{ devices: PairedDevice[] }>("/api/devices");
  return data.devices;
}

/** DELETE answers 204 with no body, so it cannot go through `request`, which always parses JSON. */
export async function removeDevice(id: string): Promise<void> {
  const response = await fetch(`/api/devices/${encodeURIComponent(id)}`, { method: "DELETE" });
  if (response.ok) return;
  let message = `Local API returned ${response.status}`;
  try {
    const value = (await response.json()) as { error?: string };
    if (value.error) message = value.error;
  } catch {
    // Keep the status message.
  }
  const error: RequestError = new Error(message);
  error.status = response.status;
  throw error;
}
