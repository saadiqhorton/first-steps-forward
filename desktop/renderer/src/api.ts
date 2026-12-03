import type { ShellApi } from "../../shared/types.ts";

declare global {
  interface Window {
    adeDesktop: ShellApi;
  }
}

export const api: ShellApi = window.adeDesktop;
