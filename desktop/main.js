const { app, BrowserWindow, shell, ipcMain } = require("electron");
const path = require("path");
const { autoUpdater } = require("electron-updater");

let mainWindow;
let updateReady = false;

function sendUpdateStatus(status, message) {
  if (mainWindow && !mainWindow.isDestroyed()) {
    mainWindow.webContents.send("smartai:update-status", { status, message });
  }
}

function configureAutoUpdater() {
  if (!app.isPackaged) {
    sendUpdateStatus("error", `Проверка обновлений доступна только в установленной версии. Текущая версия: ${app.getVersion()}.`);
    return;
  }
  autoUpdater.setFeedURL({ provider: "github", owner: "0942173-star", repo: "SmartAI", releaseType: "release" });
  autoUpdater.autoDownload = false;
  autoUpdater.autoInstallOnAppQuit = true;
  autoUpdater.on("checking-for-update", () => sendUpdateStatus("checking", `Проверяем обновления… Текущая версия: ${app.getVersion()}.`));
  autoUpdater.on("update-available", info => sendUpdateStatus("available", `Доступна версия ${info.version}. Нажмите «Скачать обновление».`));
  autoUpdater.on("update-not-available", () => sendUpdateStatus("current", `Установлена последняя версия (${app.getVersion()}).`));
  autoUpdater.on("download-progress", progress => sendUpdateStatus("downloading", `Скачивание: ${Math.round(progress.percent)}%`));
  autoUpdater.on("update-downloaded", info => {
    updateReady = true;
    sendUpdateStatus("downloaded", `Версия ${info.version} скачана. Перезапустите Smart AI для установки.`);
  });
  autoUpdater.on("error", error => sendUpdateStatus("error", `Не удалось обновить приложение: ${error.message}`));
  ipcMain.handle("smartai:check-updates", async () => {
    try { await autoUpdater.checkForUpdates(); return { ok: true }; }
    catch (error) { return { ok: false, message: error.message }; }
  });
  ipcMain.handle("smartai:download-update", async () => {
    try { await autoUpdater.downloadUpdate(); return { ok: true }; }
    catch (error) { return { ok: false, message: error.message }; }
  });
  ipcMain.handle("smartai:install-update", () => {
    if (updateReady) autoUpdater.quitAndInstall();
    return { ok: updateReady };
  });
}

function createWindow() {
  mainWindow = new BrowserWindow({
    width: 1100, height: 760, minWidth: 720, minHeight: 560,
    title: "Smart AI", backgroundColor: "#10131b", autoHideMenuBar: true,
    webPreferences: {
      preload: path.join(__dirname, "preload.js"),
      contextIsolation: true, nodeIntegration: false, sandbox: true
    }
  });
  mainWindow.loadFile(path.join(__dirname, "..", "app", "src", "main", "assets", "index.html"));
  mainWindow.webContents.setWindowOpenHandler(({ url }) => {
    shell.openExternal(url);
    return { action: "deny" };
  });
}

app.whenReady().then(() => {
  configureAutoUpdater();
  createWindow();
  app.on("activate", () => {
    if (BrowserWindow.getAllWindows().length === 0) createWindow();
  });
});
app.on("window-all-closed", () => {
  if (process.platform !== "darwin") app.quit();
});
