const { app, BrowserWindow, shell, ipcMain } = require("electron");
const path = require("path");
const fs = require("fs");
const os = require("os");
const { execFile } = require("child_process");
const crypto = require("crypto");

let mainWindow;
let availableArtifact = null;
let downloadedInstaller = null;
let downloadInProgress = false;

let pendingAuthDeepLink = null;
function deliverAuthDeepLink(url) {
  if (typeof url !== "string" || !url.startsWith("vortex://auth-callback")) return;
  if (mainWindow && !mainWindow.isDestroyed()) mainWindow.webContents.send("vortex:auth-deep-link", url);
  else pendingAuthDeepLink = url;
}
const hasSingleInstanceLock = app.requestSingleInstanceLock();
if (!hasSingleInstanceLock) app.quit();
else if (process.defaultApp && process.argv.length >= 2) app.setAsDefaultProtocolClient("vortex", process.execPath, [path.resolve(process.argv[1])]);
else app.setAsDefaultProtocolClient("vortex");
app.on("second-instance", (_event, commandLine) => {
  const authUrl = commandLine.find(argument => argument.startsWith("vortex://auth-callback"));
  if (authUrl) deliverAuthDeepLink(authUrl);
  if (mainWindow && !mainWindow.isDestroyed()) {
    if (mainWindow.isMinimized()) mainWindow.restore();
    mainWindow.focus();
  }
});
app.on("open-url", (event, url) => { event.preventDefault(); deliverAuthDeepLink(url); });

const REPO = "0942173-star/SmartAI";
const API = "https://api.github.com";
const API_HEADERS = {
  Accept: "application/vnd.github+json",
  "X-GitHub-Api-Version": "2022-11-28",
  "User-Agent": "Vortex-Desktop-Updater"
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
    sendUpdateStatus("checking", `Проверяем последние успешные сборки GitHub Actions… Текущая версия: ${app.getVersion()}.`);
    // Actions artifacts need authenticated downloads. The workflow publishes the
    // verified installer as a public Release asset; Actions determines build eligibility.
    const runsData = await githubJson(`${API}/repos/${REPO}/actions/workflows/build-windows.yml/runs?branch=main&per_page=1&smartai_check=${Date.now()}`);
    const latestRun = Array.isArray(runsData.workflow_runs) ? runsData.workflow_runs[0] : null;
    if (!latestRun) throw new Error("GitHub Actions пока не создал сборку Vortex.");
    if (latestRun.status !== "completed" || latestRun.conclusion !== "success") {
      const message = latestRun.status === "completed"
        ? `Последняя сборка GitHub Actions завершилась со статусом ${latestRun.conclusion || "unknown"}. Обновление не устанавливается.`
        : "GitHub Actions ещё собирает Vortex. Проверь обновления чуть позже.";
      sendUpdateStatus("building", message, { version: app.getVersion(), publishedAt: latestRun.updated_at, htmlUrl: latestRun.html_url, notes: "Сборка Windows в GitHub Actions." });
      return { ok: true, building: true, message };
    }
    const releases = await githubJson(`${API}/repos/${REPO}/releases?per_page=100&smartai_check=${Date.now()}`);
    if (!Array.isArray(releases)) throw new Error("GitHub вернул неожиданный список релизов.");

    const candidates = releases
      .filter(release => release && !release.draft && !release.prerelease)
      .map(release => {
        const version = String(release.tag_name || "").replace(/^v/i, "");
        const versionParts = parseVersion(version);
        const assets = Array.isArray(release.assets) ? release.assets : [];
        const publishedAt = release.published_at || release.created_at || null;
        const releaseInfo = { version, publishedAt, name: release.name || `Vortex ${version}`, notes: String(release.body || "").slice(0, 4000), htmlUrl: release.html_url || null, actionsRunUrl: latestRun.html_url || null, actionsRunNumber: latestRun.run_number || null };
        // Supports electron-builder's default names: "Vortex Setup 1.2.3.exe"
        // and "Smart.AI.Setup.1.2.3.exe".
        const installer = assets.find(asset =>
          asset &&
          /^Vortex[ .]Setup[ .]\d+\.\d+\.\d+\.exe$/i.test(asset.name || "") &&
          asset.browser_download_url &&
          asset.size > 1000000
        );
        return { version, versionParts, installer, releaseInfo };
      })
      .filter(item => item.versionParts && item.installer)
      .sort((a, b) => compareVersions(b.version, a.version));

    const newest = candidates[0];
    if (!newest) {
      throw new Error("В GitHub Releases не найден готовый Windows-установщик Vortex.");
    }

    const markerPath = path.join(app.getPath("userData"), "update-completed.json");
    let completedVersion = null;
    try {
      const marker = JSON.parse(await fs.promises.readFile(markerPath, "utf8"));
      if (marker && marker.version && compareVersions(app.getVersion(), marker.version) >= 0) {
        completedVersion = marker.version;
        await fs.promises.unlink(markerPath).catch(() => {});
      }
    } catch (_) {}
    if (compareVersions(newest.version, app.getVersion()) <= 0) {
      availableArtifact = null;
      downloadedInstaller = null;
      const message = completedVersion
        ? `Vortex успешно обновлён до версии ${app.getVersion()} и перезапущен.`
        : `Установлена последняя версия Vortex (${app.getVersion()}).`;
      sendUpdateStatus(completedVersion ? "updated" : "current", message, newest.releaseInfo);
      return { ok: true, available: false, updated: Boolean(completedVersion), version: app.getVersion(), release: newest.releaseInfo };
    }

    availableArtifact = {
      version: newest.version,
      downloadUrl: newest.installer.browser_download_url,
      assetName: newest.installer.name,
      expectedSize: newest.installer.size,
      digest: newest.installer.digest || null
    };
    if (downloadedInstaller && fs.existsSync(downloadedInstaller)) {
      sendUpdateStatus("downloaded", `Vortex ${newest.version} уже скачан. Перезапусти приложение для установки.`, newest.releaseInfo);
      return { ok: true, available: true, downloading: false, downloaded: true, version: newest.version, release: newest.releaseInfo };
    }
    sendUpdateStatus("available", `Найдено обновление ${newest.version}. Начинаем фоновое скачивание — можно продолжать пользоваться Vortex.`, newest.releaseInfo);
    void downloadActionsUpdate();
    return { ok: true, available: true, downloading: true, version: newest.version, release: newest.releaseInfo };
  } catch (error) {
    const message = error && error.message ? error.message : String(error);
    sendUpdateStatus("error", `Не удалось проверить обновления: ${message}`);
    return { ok: false, message };
  }
}

async function downloadActionsUpdate() {
  if (downloadInProgress) return { ok: true, downloading: true, version: availableArtifact?.version };
  if (downloadedInstaller && fs.existsSync(downloadedInstaller)) return { ok: true, downloaded: true, version: availableArtifact?.version };
  if (!availableArtifact) {
    return { ok: false, message: "Сначала проверьте наличие обновлений." };
  }

  downloadInProgress = true;
  try {
    sendUpdateStatus("downloading", `Скачиваем Vortex ${availableArtifact.version} в фоне. Приложением можно пользоваться.`);
    const response = await fetch(availableArtifact.downloadUrl, {
      headers: { "User-Agent": "Vortex-Desktop-Updater" },
      redirect: "follow",
      signal: AbortSignal.timeout(300000)
    });
    if (!response.ok) throw new Error(`GitHub не отдал установщик: HTTP ${response.status}.`);

    const bytes = Buffer.from(await response.arrayBuffer());
    if (bytes.length < 1000000 || bytes.subarray(0, 2).toString("ascii") !== "MZ") {
      throw new Error("Скачанный файл повреждён или не является Windows EXE.");
    }
    const peOffset = bytes.readUInt32LE(0x3c);
    if (peOffset < 64 || peOffset + 4 > bytes.length || bytes.subarray(peOffset, peOffset + 4).toString("ascii") !== "PE\0\0") {
      throw new Error("Установщик не прошёл проверку структуры Windows EXE.");
    }
    if (availableArtifact.digest && /^sha256:[a-f0-9]{64}$/i.test(availableArtifact.digest)) {
      const actualDigest = "sha256:" + crypto.createHash("sha256").update(bytes).digest("hex");
      if (actualDigest.toLowerCase() !== availableArtifact.digest.toLowerCase()) {
        throw new Error("Контрольная сумма установщика не совпадает. Повтори скачивание.");
      }
    }

    const updateDir = path.join(os.tmpdir(), "SmartAI-Action-Update");
    await fs.promises.mkdir(updateDir, { recursive: true });
    const target = path.join(updateDir, availableArtifact.assetName);
    const temporary = target + ".part";
    await fs.promises.writeFile(temporary, bytes);
    await fs.promises.rename(temporary, target);
    downloadedInstaller = target;

    const message = `Vortex ${availableArtifact.version} скачан и проверен. Нажмите «Перезапустить и установить».`;
    sendUpdateStatus("downloaded", message);
    return { ok: true, version: availableArtifact.version };
  } catch (error) {
    const message = error && error.message ? error.message : String(error);
    downloadedInstaller = null;
    sendUpdateStatus("error", `Ошибка скачивания обновления: ${message}`);
    return { ok: false, message };
  } finally {
    downloadInProgress = false;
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
  const markerFile = path.join(app.getPath("userData"), "update-completed.json");
  const scriptFile = path.join(os.tmpdir(), "SmartAI-install-update.ps1");
  const psQuote = value => "'" + String(value).replace(/'/g, "''") + "'";

  // Wait for the current Electron process to exit before replacing files in its install folder.
  // NSIS requires /D=... to be the LAST installer argument.
  const script = [
    "$ErrorActionPreference = 'Stop'",
    "$installer = " + psQuote(installer),
    "$installDir = " + psQuote(installDir),
    "$installedExe = " + psQuote(installedExe),
    "$logFile = " + psQuote(logFile),
    "$markerFile = " + psQuote(markerFile),
    "$targetVersion = " + psQuote(availableArtifact?.version || ""),
    "$parentPid = " + process.pid,
    "try {",
    "  $deadline = (Get-Date).AddSeconds(120)",
    "  while ((Get-Process -Id $parentPid -ErrorAction SilentlyContinue) -and (Get-Date) -lt $deadline) { Start-Sleep -Milliseconds 500 }",
    "  if (Get-Process -Id $parentPid -ErrorAction SilentlyContinue) { throw 'Vortex did not close in time; installer was not started.' }",
    "  $arguments = '/S /D=' + [char]34 + $installDir + [char]34",
    "  $process = Start-Process -FilePath $installer -ArgumentList $arguments -Wait -PassThru",
    "  if ($process.ExitCode -ne 0) { throw ('Installer exit code: ' + $process.ExitCode) }",
    "  if (-not (Test-Path -LiteralPath $installedExe)) { throw 'Installed application executable was not found.' }",
    "  @{ version = $targetVersion; installedAt = (Get-Date).ToUniversalTime().ToString('o') } | ConvertTo-Json | Set-Content -LiteralPath $markerFile -Encoding utf8",
    "  Start-Process -FilePath $installedExe -WorkingDirectory $installDir",
    "} catch {",
    "  $_ | Out-File -FilePath $logFile -Encoding utf8 -Append",
    "  exit 1",
    "}"
  ].join("\r\n");

  fs.writeFileSync(scriptFile, script, "utf8");
  sendUpdateStatus("installing", "Закрываем Vortex. После завершения установки приложение запустится автоматически.");

  const child = execFile("powershell.exe", [
    "-NoProfile",
    "-NonInteractive",
    "-WindowStyle", "Hidden",
    "-ExecutionPolicy", "Bypass",
    "-File", scriptFile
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

ipcMain.handle("vortex:local-ai-chat", async (_event, messages) => {
  if (!Array.isArray(messages) || messages.length === 0 || messages.length > 40) throw new Error("Некорректная история диалога для локального ИИ.");
  const safeMessages = messages.filter(message => message && ["system", "user", "assistant"].includes(message.role))
    .map(message => ({ role: message.role, content: typeof message.content === "string" ? message.content.slice(0, 30000) : "" }))
    .filter(message => message.content.trim());
  if (!safeMessages.length || safeMessages[safeMessages.length - 1].role !== "user") throw new Error("Добавьте текстовый вопрос для локального ИИ.");
  const model = "qwen2.5:3b";
  let response;
  try {
    response = await fetch("http://127.0.0.1:11434/api/chat", {
      method: "POST", headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ model, messages: safeMessages, stream: false }),
      signal: AbortSignal.timeout(180000)
    });
  } catch (_) {
    throw new Error("Локальный ИИ не запущен. Установите Ollama и загрузите модель qwen2.5:3b.");
  }
  const result = await response.json().catch(() => ({}));
  if (!response.ok) throw new Error(String(result.error || "Локальная модель не ответила.").slice(0, 240));
  const reply = result.message && typeof result.message.content === "string" ? result.message.content.trim() : "";
  if (!reply) throw new Error("Локальная модель вернула пустой ответ.");
  return { reply, model, provider: "Локальный ИИ (Ollama)", local: true };
});

function configureAutoUpdater() {
  ipcMain.handle("smartai:check-updates", () => checkActionsUpdate());
  ipcMain.handle("smartai:download-update", () => downloadActionsUpdate());
  ipcMain.handle("smartai:install-update", () => installDownloadedUpdate());
  ipcMain.handle("vortex:open-auth-url", async (_event, value) => {
    try { const target = new URL(String(value || "")); if (target.protocol !== "https:") return { ok: false }; await shell.openExternal(target.toString()); return { ok: true }; }
    catch (_) { return { ok: false, message: "Некорректная ссылка авторизации." }; }
  });
}

function createWindow() {
  mainWindow = new BrowserWindow({
    width: 1100,
    height: 760,
    minWidth: 720,
    minHeight: 560,
    title: "Vortex",
    icon: path.join(__dirname, "..", "app", "src", "main", "assets", "smartai-icon.ico"),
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
  mainWindow.webContents.on("did-finish-load", () => {
    if (pendingAuthDeepLink) { mainWindow.webContents.send("vortex:auth-deep-link", pendingAuthDeepLink); pendingAuthDeepLink = null; }
  });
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
