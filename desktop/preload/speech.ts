// The ONLY preload a server view gets (sandboxed, CommonJS). It exposes one frozen object,
// `window.fsfDesktop.speech`, so ADE's dictation can use FSF Desktop's on-device speech
// recognizer instead of a browser speech service that Electron doesn't include. No Node, no
// generic IPC: see shared/speech-bridge.ts for the nine calls and the checks on each.
import { contextBridge, ipcRenderer } from "electron";
import { createSpeechBridge, type RendererIpc } from "../shared/speech-bridge.ts";

const speech = createSpeechBridge(ipcRenderer as unknown as RendererIpc, () => (navigator as Navigator & { userActivation?: { isActive: boolean } }).userActivation?.isActive === true);
contextBridge.exposeInMainWorld("fsfDesktop", { speech: Object.freeze({ ...speech }) });
