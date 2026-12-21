// Shell renderer preload (sandboxed, CommonJS). Exposes one small typed API; server views
// get no preload at all. The main process re-validates the sender and every payload.
import { contextBridge, ipcRenderer, type IpcRendererEvent } from "electron";
import { CH } from "../shared/ipc.ts";
import type { ShellApi, ShellState } from "../shared/types.ts";

const api: ShellApi = {
  getState: () => ipcRenderer.invoke(CH.getState),
  onState(listener) {
    const wrapped = (_event: IpcRendererEvent, state: ShellState) => listener(state);
    ipcRenderer.on(CH.state, wrapped);
    return () => {
      ipcRenderer.removeListener(CH.state, wrapped);
    };
  },
  connectAddress: (address) => ipcRenderer.invoke(CH.connectAddress, String(address)),
  open: (id) => ipcRenderer.invoke(CH.open, String(id)),
  home: () => ipcRenderer.invoke(CH.home),
  retry: (id) => ipcRenderer.invoke(CH.retry, String(id)),
  disconnect: (id) => ipcRenderer.invoke(CH.disconnect, String(id)),
  forget: (id) => ipcRenderer.invoke(CH.forget, String(id)),
  pair: (promptId, password, remember) => ipcRenderer.invoke(CH.pair, String(promptId), String(password), remember === true),
  cancelPair: (promptId) => ipcRenderer.invoke(CH.cancelPair, String(promptId)),
  forgetAndPair: (id) => ipcRenderer.invoke(CH.forgetAndPair, String(id)),
  removeFromRail: (id) => ipcRenderer.invoke(CH.removeFromRail, String(id)),
  removeSaved: (id) => ipcRenderer.invoke(CH.removeSaved, String(id)),
  sshAnswer: (id, install) => ipcRenderer.invoke(CH.sshAnswer, String(id), install === true),
  sshAskAnswer: (promptId, answer, remember) =>
    ipcRenderer.invoke(CH.sshAsk, String(promptId), answer === null ? null : String(answer), remember === true),
  sshKeySetup: (id) => ipcRenderer.invoke(CH.sshKeySetup, String(id)),
  startLocal: (useNpx) => ipcRenderer.invoke(CH.startLocal, useNpx === true),
  stopLocal: (force) => ipcRenderer.invoke(CH.stopLocal, force === true),
  setViewport: (rect) =>
    ipcRenderer.send(CH.setViewport, { x: rect.x, y: rect.y, width: rect.width, height: rect.height }),
  snapshot: () => ipcRenderer.invoke(CH.snapshot),
  setViewHidden: (hidden) => ipcRenderer.send(CH.setViewHidden, hidden === true),
  setAutoUpdate: (enabled) => ipcRenderer.invoke(CH.setAutoUpdate, enabled === true),
  checkUpdate: () => ipcRenderer.invoke(CH.checkUpdate),
  confirmUpdateSource: (host) => ipcRenderer.invoke(CH.confirmUpdateSource, String(host)),
  downloadUpdate: () => ipcRenderer.invoke(CH.downloadUpdate),
  installUpdate: () => ipcRenderer.invoke(CH.installUpdate),
  checkServerUpdates: () => ipcRenderer.invoke(CH.checkServerUpdates),
  updateServer: (id, force) => ipcRenderer.invoke(CH.updateServer, String(id), force === true),
  updateChoice: (id, choice) => ipcRenderer.invoke(CH.updateChoice, String(id), choice),
  serverAgents: (id) => ipcRenderer.invoke(CH.serverAgents, String(id)),
  serverModels: (id, agentId) => ipcRenderer.invoke(CH.serverModels, String(id), String(agentId)),
  setTitleBarColors: (colors) =>
    ipcRenderer.send(CH.titleBarColors, { color: String(colors.color), symbolColor: String(colors.symbolColor) }),
};

contextBridge.exposeInMainWorld("fsfDesktop", api);
