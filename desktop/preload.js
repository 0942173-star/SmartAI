const { contextBridge, ipcRenderer } = require("electron");
contextBridge.exposeInMainWorld("smartAIUpdater", {
  check: () => ipcRenderer.invoke("smartai:check-updates"),
  download: () => ipcRenderer.invoke("smartai:download-update"),
  install: () => ipcRenderer.invoke("smartai:install-update"),
  onStatus: callback => {
    const listener = (_event, data) => callback(data);
    ipcRenderer.on("smartai:update-status", listener);
    return () => ipcRenderer.removeListener("smartai:update-status", listener);
  }
});
