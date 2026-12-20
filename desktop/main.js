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

function sendUpdateStatus(status, message, release = null) {
  if (mainWindow && !mainWindow.isDestroyed()) {
    mainWindow.webContents.send("smartai:update-status", { status, message, release });
  }
}

async function githubJson(url) {
  const response = await fetch(url, {
    headers: { ...API_HEADERS, "Cache-Control": "no-cache", Pragma: "no-cache" },
    cache: "no-store",
    redirect: "follow",
    signal: AbortSignal.timeout(30000)
  });
  if (!response.ok) {
    const detail = await response.text().catch(() => "");
    throw new Error(`GitHub API ${response.status}: ${detail.slice(0, 250)}`);
  }
  return response.json();
}

function parseVersion(value) {
  const match = String(value || "").replace(/^v/i, "").match(/^(\d+)\.(\d+)\.(\d+)(?:[-+].*)?$/);
  return match ? match.slice(1, 4).map(Number) : null;
}

function compareVersions(left, right) {
  const a = parseVersion(left);
  const b = parseVersion(right);
  if (!a || !b) return 0;
  for (let i = 0; i < 3; i++) {
    if (a[i] !== b[i]) return a[i] > b[i] ? 1 : -1;
  }
  return 0;
}

async function checkActionsUpdate() {
  if (!app.isPackaged) {
    const message = "Проверка обновлений доступна только в установленной Windows-версии.";
    sendUpdateStatus("error", message);
    return { ok: false, message };
  }

  try {
    sendUpdateStatus("checking", `Проверяем GitHub Releases… Текущая версия: ${app.getVersion()}.`);
    const releases = await githubJson(`${API}/repos/${REPO}/releases?per_page=100&smartai_check=${Date.now()}`);
    if (!Array.isArray(releases)) throw new Error("GitHub вернул неожиданный список релизов.");

    const candidates = releases
      .filter(release => release && !release.draft && !release.prerelease)
      .map(release => {
        const version = String(release.tag_name || "").replace(/^v/i, "");
        const versionParts = parseVersion(version);
        const assets = Array.isArray(release.assets) ? release.assets : [];
        const publishedAt = release.published_at || release.created_at || null;
        const releaseInfo = { version, publishedAt, name: release.name || `Smart AI ${version}`, notes: String(release.body || "").slice(0, 4000), htmlUrl: release.html_url || null };
        // Supports electron-builder's default names: "Smart AI Setup 1.2.3.exe"
        // and "Smart.AI.Setup.1.2.3.exe".
        const installer = assets.find(asset =>
          asset &&
          /^Smart[ .]AI[ .]Setup[ .]\d+\.\d+\.\d+\.exe$/i.test(asset.name || "") &&
          asset.browser_download_url &&
          asset.size > 1000000
        );
        return { version, versionParts, installer, releaseInfo };
      })
      .filter(item => item.versionParts && item.installer)
      .sort((a, b) => compareVersions(b.version, a.version));

    const newest = candidates[0];
    if (!newest) {
      throw new Error("В GitHub Releases не найден готовый Windows-установщик Smart AI.");
    }

    if (compareVersions(newest.version, app.getVersion()) <= 0) {
      availableArtifact = null;
      downloadedInstaller = null;
      const message = `Установлена последняя версия Smart AI (${app.getVersion()}).`;
      sendUpdateStatus("current", message, newest.releaseInfo);
      return { ok: true, available: false, version: app.getVersion(), release: newest.releaseInfo };
    }

    availableArtifact = {
      version: newest.version,
      downloadUrl: newest.installer.browser_download_url,
      assetName: newest.installer.name,
      expectedSize: newest.installer.size
    };
    downloadedInstaller = null;
    sendUpdateStatus("available", `Доступно обновление ${newest.version}. Нажмите «Скачать обновление».`, newest.releaseInfo);
    return { ok: true, available: true, version: newest.version, release: newest.releaseInfo };
  } catch (error) {
    const message = error && error.message ? error.message : String(error);
    sendUpdateStatus("error", `Не удалось проверить обновления: ${message}`);
    return { ok: false, message };
  }
}

async function downloadActionsUpdate() {
  if (!availableArtifact) {
    return { ok: false, message: "Сначала проверьте наличие обновлений." };
  }

  try {
    sendUpdateStatus("downloading", `Скачиваем Smart AI ${availableArtifact.version}…`);
    const response = await fetch(availableArtifact.downloadUrl, {
      headers: { "User-Agent": "SmartAI-Desktop-Updater" },
      redirect: "follow",
      signal: AbortSignal.timeout(300000)
    });
    if (!response.ok) throw new Error(`GitHub не отдал установщик: HTTP ${response.status}.`);

    const bytes = Buffer.from(await response.arrayBuffer());
    if (bytes.length < 1000000 || bytes.subarray(0, 2).toString("ascii") !== "MZ") {
      throw new Error("Скачанный файл повреждён или не является Windows EXE.");
    }
    if (availableArtifact.expectedSize && bytes.length !== availableArtifact.expectedSize) {
      throw new Error(`Размер установщика не совпадает: получено ${bytes.length} из ${availableArtifact.expectedSize} байт.`);
    }

    const updateDir = path.join(os.tmpdir(), "SmartAI-Action-Update");
    await fs.promises.mkdir(updateDir, { recursive: true });
    const target = path.join(updateDir, availableArtifact.assetName);
    const temporary = target + ".part";
    await fs.promises.writeFile(temporary, bytes);
    await fs.promises.rename(temporary, target);
    downloadedInstaller = target;

    const message = `Smart AI ${availableArtifact.version} скачан и проверен. Нажмите «Перезапустить и установить».`;
    sendUpdateStatus("downloaded", message);
    return { ok: true, version: availableArtifact.version };
  } catch (error) {
    const message = error && error.message ? error.message : String(error);
    downloadedInstaller = null;
    sendUpdateStatus("error", `Ошибка скачивания обновления: ${message}`);
    return { ok: false, message };
  }
}

function installDownloadedUpdate() {
  if (!downloadedInstaller || !fs.existsSync(downloadedInstaller)) {
    return { ok: false, message: "Установщик не найден. Скачайте обновление ещё раз." };
  }

  const installer = downloadedInstaller;
  const installDir = path.dirname(process.execPath);
  const installedExe = process.execPath;
  const logFile = path.join(os.tmpdir(), "SmartAI-update.log");
  const psQuote = value => "'" + String(value).replace(/'/g, "''") + "'";

  // NSIS requires /D=... to be the LAST installer argument.
  // Keep the directory quoted so paths containing spaces are handled correctly.
  const script = [
    "$ErrorActionPreference = 'Stop'",
    "$installer = " + psQuote(installer),
    "$installDir = " + psQuote(installDir),
    "$installedExe = " + psQuote(installedExe),
    "$logFile = " + psQuote(logFile),
    "try {",
    "  Start-Sleep -Seconds 2",
    `  $arguments = '/S /D="' + $installDir + '"'`,
    "  $process = Start-Process -FilePath $installer -ArgumentList $arguments -Wait -PassThru",
    "  if ($process.ExitCode -ne 0) { throw ('Installer exit code: ' + $process.ExitCode) }",
    "  if (-not (Test-Path -LiteralPath $installedExe)) { throw 'Installed application executable was not found.' }",
    "  Start-Process -FilePath $installedExe -WorkingDirectory $installDir",
    "} catch {",
    "  $_ | Out-File -FilePath $logFile -Encoding utf8 -Append",
    "  exit 1",
    "}"
  ].join("\r\n");

  const encodedScript = Buffer.from(script, "utf16le").toString("base64");
  sendUpdateStatus("installing", "Закрываем Smart AI, устанавливаем обновление и запускаем новую версию…");

  const child = execFile("powershell.exe", [
    "-NoProfile",
    "-NonInteractive",
    "-WindowStyle", "Hidden",
    "-ExecutionPolicy", "Bypass",
    "-EncodedCommand", encodedScript
  ], { detached: true, windowsHide: true, stdio: "ignore" });

  child.on("error", error => {
    try {
      fs.appendFileSync(logFile, String(error) + os.EOL);
    } catch (_) {}
  });
  child.unref();
  app.quit();
  return { ok: true };
}

function configureAutoUpdater() {
  ipcMain.handle("smartai:check-updates", () => checkActionsUpdate());
  ipcMain.handle("smartai:download-update", () => downloadActionsUpdate());
  ipcMain.handle("smartai:install-update", () => installDownloadedUpdate());
}

function createWindow() {
  mainWindow = new BrowserWindow({
    width: 1100,
    height: 760,
    minWidth: 720,
    minHeight: 560,
    title: "Smart AI",
    backgroundColor: "#10131b",
    autoHideMenuBar: true,
    webPreferences: {
      preload: path.join(__dirname, "preload.js"),
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: true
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
