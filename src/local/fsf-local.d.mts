import type { Plugin } from "vite";
export function fsfLocalApi(): Plugin;
export function handleLocalApi(request: Request): Promise<Response | undefined>;
