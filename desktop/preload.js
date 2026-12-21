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
contextBridge.exposeInMainWorld("smartAILocalAI", { chat: messages => ipcRenderer.invoke("vortex:local-ai-chat", messages) });
contextBridge.exposeInMainWorld("smartAIAuth", {
  onAuthDeepLink: callback => {
    const listener = (_event, url) => callback(url);
    ipcRenderer.on("vortex:auth-deep-link", listener);
    return () => ipcRenderer.removeListener("vortex:auth-deep-link", listener);
  },
  openAuthUrl: url => ipcRenderer.invoke("vortex:open-auth-url", url)
});
