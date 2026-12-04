import { contextBridge, ipcRenderer } from 'electron';

// The first-run setup page: a few read-only facts and buttons, nothing else.
contextBridge.exposeInMainWorld('ingleSetup', {
  status: () => ipcRenderer.invoke('setup:status'),
  copyExtensionPath: () => ipcRenderer.invoke('setup:copy-extension-path'),
  showExtensionFolder: () => ipcRenderer.invoke('setup:show-extension-folder'),
  openModelsFolder: () => ipcRenderer.invoke('setup:open-models-folder'),
  getOllama: () => ipcRenderer.invoke('setup:get-ollama'),
  openApp: () => ipcRenderer.invoke('setup:open-app'),
});
