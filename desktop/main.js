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
    sendUpdateStatus("error", "Обновления Actions доступны только в установленной Windows-версии.");
    return { ok: false, message: "Запустите установленную версию Smart AI." };
  }
  try {
    sendUpdateStatus("checking", `Ищем последнюю успешную сборку GitHub Actions… Текущая версия: ${app.getVersion()}.`);
    const runsData = await githubJson(`${API}/repos/${REPO}/actions/runs?branch=main&status=completed&per_page=50`);
    const runs = (runsData.workflow_runs || []).filter(run =>
      run.name === "Build Smart AI for Windows" &&
      run.conclusion === "success" &&
      run.head_branch === "main"
    );
    if (!runs.length) throw new Error("Не найдена успешная Windows-сборка в Actions.");
    const run = runs[0];

    const versionResponse = await fetch(`https://raw.githubusercontent.com/${REPO}/${run.head_sha}/package.json`, {
      headers: { "User-Agent": "SmartAI-Desktop-Updater" },
      signal: AbortSignal.timeout(20000)
    });
    if (!versionResponse.ok) throw new Error("Не удалось прочитать версию из выбранной сборки.");
    const buildPackage = await versionResponse.json();
    const remoteVersion = String(buildPackage.version || "");
    if (!remoteVersion) throw new Error("В сборке Actions не указана версия.");

    if (remoteVersion === app.getVersion()) {
      availableArtifact = null;
      sendUpdateStatus("current", `Установлена последняя версия из GitHub Actions (${app.getVersion()}).`);
      return { ok: true, available: false, version: app.getVersion() };
    }
    if (compareVersions(remoteVersion, app.getVersion()) <= 0) {
      availableArtifact = null;
      sendUpdateStatus("current", `В Actions найдена сборка ${remoteVersion}, но она не новее установленной ${app.getVersion()}.`);
      return { ok: true, available: false, version: app.getVersion() };
    }

    const artifactsData = await githubJson(`${API}/repos/${REPO}/actions/runs/${run.id}/artifacts`);
    const artifact = (artifactsData.artifacts || []).find(item =>
      item.name === "SmartAI-Windows" && !item.expired
    );
    if (!artifact) throw new Error("Успешная сборка найдена, но её артефакт SmartAI-Windows отсутствует или истёк.");
    availableArtifact = { id: artifact.id, version: remoteVersion, runId: run.id };
    sendUpdateStatus("available", `В GitHub Actions найдена новая версия ${remoteVersion}. Нажмите «Скачать обновление».`);
    return { ok: true, available: true, version: remoteVersion };
  } catch (error) {
    sendUpdateStatus("error", `Не удалось проверить GitHub Actions: ${error.message}`);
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
    sendUpdateStatus("downloading", "Скачиваем артефакт Windows из GitHub Actions…");
    const url = `${API}/repos/${REPO}/actions/artifacts/${availableArtifact.id}/zip`;
    const response = await fetch(url, {
      headers: { ...API_HEADERS, Accept: "application/vnd.github+json" },
      redirect: "follow",
      signal: AbortSignal.timeout(180000)
    });
    if (!response.ok) throw new Error(`GitHub не отдал артефакт: HTTP ${response.status}`);
    const bytes = Buffer.from(await response.arrayBuffer());
    if (bytes.length < 1000) throw new Error("Скачанный артефакт пустой или повреждён.");
    const updateDir = path.join(os.tmpdir(), "SmartAI-Action-Update");
    await fs.promises.rm(updateDir, { recursive: true, force: true });
    await fs.promises.mkdir(updateDir, { recursive: true });
    const zipPath = path.join(updateDir, "SmartAI-Windows.zip");
    await fs.promises.writeFile(zipPath, bytes);
    sendUpdateStatus("downloading", "Распаковываем установщик…");
    await new Promise((resolve, reject) => {
      execFile("powershell.exe", ["-NoProfile", "-NonInteractive", "-Command",
        "Expand-Archive -LiteralPath $args[0] -DestinationPath $args[1] -Force",
        zipPath, updateDir
      ], { windowsHide: true }, error => error ? reject(error) : resolve());
    });
    const files = await fs.promises.readdir(updateDir, { recursive: true });
    const installerName = files.find(name => /^Smart-AI-Setup-.*\.exe$/i.test(String(name)));
    if (!installerName) throw new Error("В артефакте Actions не найден Smart-AI-Setup-*.exe.");
    downloadedInstaller = path.join(updateDir, installerName);
    await fs.promises.access(downloadedInstaller, fs.constants.R_OK);
    sendUpdateStatus("downloaded", `Установщик версии ${availableArtifact.version} скачан из GitHub Actions. Нажмите «Перезапустить и установить».`);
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
    sendUpdateStatus("installing", "Закрываем Smart AI и запускаем установщик…");
    app.quit();
    setTimeout(() => {
      execFile(installer, [], { windowsHide: false }, error => {
        if (error) sendUpdateStatus("error", `Не удалось запустить установщик: ${error.message}`);
      });
    }, 1500);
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
