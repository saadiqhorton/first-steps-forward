import type { ShellApi } from "../../shared/types.ts";

declare global {
  interface Window {
    fsfDesktop: ShellApi;
  }
}

export const api: ShellApi = window.fsfDesktop;
