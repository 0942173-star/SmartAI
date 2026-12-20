const { app, BrowserWindow, shell, ipcMain } = require("electron");
const path = require("path");
const fs = require("fs");
const os = require("os");
const { execFile } = require("child_process");

let mainWindow;
let availableArtifact = null;
let downloadedInstaller = null;

const REPO = "0942173-star/SmartAI";
const API = "https://api.github.com";
const API_HEADERS = {
  Accept: "application/vnd.github+json",
  "X-GitHub-Api-Version": "2022-11-28",
  "User-Agent": "SmartAI-Desktop-Updater"
};

function sendUpdateStatus(status, message) {
  if (mainWindow && !mainWindow.isDestroyed()) {
    mainWindow.webContents.send("smartai:update-status", { status, message });
  }
}

async function githubJson(url) {
  const response = await fetch(url, { headers: API_HEADERS, signal: AbortSignal.timeout(30000) });
  if (!response.ok) {
    const detail = await response.text().catch(() => "");
    throw new Error(`GitHub API ${response.status}: ${detail.slice(0, 300)}`);
  }
  return response.json();
}

async function checkActionsUpdate() {
  if (!app.isPackaged) {
    sendUpdateStatus("error", "Обновления доступны только в установленной Windows-версии.");
    return { ok: false, message: "Запустите установленную версию Smart AI." };
  }
  try {
    sendUpdateStatus("checking", `Проверяем GitHub Releases… Текущая версия: ${app.getVersion()}.`);
    // Avoid the mutable /releases/latest pointer; overlapping release workflows can leave it stale.
    const releases = await githubJson(`${API}/repos/${REPO}/releases?per_page=30`);
    const candidates = (Array.isArray(releases) ? releases : [])
      .filter(item => !item.draft && !item.prerelease)
      .map(item => ({
        release: item,
        version: String(item.tag_name || "").replace(/^v/i, ""),
        asset: (item.assets || []).find(file =>
          /^Smart[ .]AI[ .]Setup[ .].*\\.exe$/i.test(file.name) && file.browser_download_url
        )
      }))
      .filter(item => item.version && item.asset)
      .sort((left, right) => compareVersions(right.version, left.version));
    const newest = candidates[0];
    if (!newest) throw new Error("Не найден опубликованный Windows-установщик в GitHub Releases.");
    const remoteVersion = newest.version;
    if (compareVersions(remoteVersion, app.getVersion()) <= 0) {
      availableArtifact = null;
      sendUpdateStatus("current", `Установлена последняя версия Smart AI (${app.getVersion()}).`);
      return { ok: true, available: false, version: app.getVersion() };
    }
    availableArtifact = { version: remoteVersion, downloadUrl: newest.asset.browser_download_url, assetName: newest.asset.name };
    sendUpdateStatus("available", `Доступно обновление ${remoteVersion}. Нажмите «Скачать обновление».`);
    return { ok: true, available: true, version: remoteVersion };
  } catch (error) {
    sendUpdateStatus("error", `Не удалось проверить обновления: ${error.message}`);
    return { ok: false, message: error.message };
  }
}

function compareVersions(a, b) {
  const aa = a.split(/[.-]/).map(x => Number(x) || 0);
  const bb = b.split(/[.-]/).map(x => Number(x) || 0);
  for (let i = 0; i < Math.max(aa.length, bb.length); i++) {
    const diff = (aa[i] || 0) - (bb[i] || 0);
    if (diff) return diff;
  }
  return 0;
}

async function downloadActionsUpdate() {
  if (!availableArtifact) return { ok: false, message: "Сначала проверьте наличие обновлений." };
  try {
    sendUpdateStatus("downloading", `Скачиваем Smart AI ${availableArtifact.version}…`);
    const response = await fetch(availableArtifact.downloadUrl, {
      headers: { "User-Agent": "SmartAI-Desktop-Updater" },
      redirect: "follow",
      signal: AbortSignal.timeout(300000)
    });
    if (!response.ok) throw new Error(`GitHub не отдал установщик: HTTP ${response.status}`);
    const bytes = Buffer.from(await response.arrayBuffer());
    if (bytes.length < 1000000 || bytes.subarray(0, 2).toString() !== "MZ") {
      throw new Error("Скачанный файл повреждён или не является Windows EXE.");
    }
    const updateDir = path.join(os.tmpdir(), "SmartAI-Action-Update");
    await fs.promises.mkdir(updateDir, { recursive: true });
    downloadedInstaller = path.join(updateDir, availableArtifact.assetName);
    await fs.promises.writeFile(downloadedInstaller, bytes);
    sendUpdateStatus("downloaded", `Smart AI ${availableArtifact.version} скачан. Нажмите «Перезапустить и установить».`);
    return { ok: true };
  } catch (error) {
    sendUpdateStatus("error", `Ошибка скачивания обновления: ${error.message}`);
    return { ok: false, message: error.message };
  }
}

function configureAutoUpdater() {
  ipcMain.handle("smartai:check-updates", () => checkActionsUpdate());
  ipcMain.handle("smartai:download-update", () => downloadActionsUpdate());
  ipcMain.handle("smartai:install-update", () => {
    if (!downloadedInstaller) return { ok: false, message: "Сначала скачайте обновление." };
    const installer = downloadedInstaller;
    // Install into the exact directory of the currently running app. Without /D,
    // NSIS may offer its default path and leave another older copy untouched.
    const installDir = path.dirname(process.execPath);
    const installedExe = path.join(installDir, "Smart AI.exe");
    sendUpdateStatus("installing", "Закрываем Smart AI и устанавливаем обновление в текущую папку…");
    const psQuote = value => "'" + String(value).replace(/'/g, "''") + "'";
    const script = [
      "$ErrorActionPreference = 'Stop'",
      "$installer = " + psQuote(installer),
      "$installDir = " + psQuote(installDir),
      "$installedExe = " + psQuote(installedExe),
      "Start-Sleep -Seconds 2",
      "$arguments = '/S /D=\"' + $installDir + '\"'",
      "$process = Start-Process -FilePath $installer -ArgumentList $arguments -Wait -PassThru",
      "if ($process.ExitCode -ne 0) { exit $process.ExitCode }",
      "if (-not (Test-Path -LiteralPath $installedExe)) { exit 20 }",
      "Start-Process -FilePath $installedExe -WorkingDirectory $installDir"
    ].join("; ");
    const encodedScript = Buffer.from(script, "utf16le").toString("base64");
    const child = execFile("powershell.exe", [
      "-NoProfile", "-NonInteractive", "-WindowStyle", "Hidden",
      "-ExecutionPolicy", "Bypass", "-EncodedCommand", encodedScript
    ], { detached: true, windowsHide: true, stdio: "ignore" });
    child.unref();
    app.quit();
    return { ok: true };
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
