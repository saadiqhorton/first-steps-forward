import { request } from "./api";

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

/** DELETE answers 204 with no body; `request` returns without parsing one. */
export async function removeDevice(id: string): Promise<void> {
  await request<void>(`/api/devices/${encodeURIComponent(id)}`, "DELETE");
}
