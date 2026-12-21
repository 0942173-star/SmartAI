"use strict";
const fs = require("node:fs");
const path = require("node:path");

const root = path.join(__dirname, "..");
const html = fs.readFileSync(path.join(root, "app/src/main/assets/index.html"), "utf8");
const downloadPage = fs.readFileSync(path.join(root, "app/src/main/assets/download.html"), "utf8");
const server = fs.readFileSync(path.join(root, "server/index.js"), "utf8");
const serviceWorker = fs.readFileSync(path.join(root, "app/src/main/assets/service-worker.js"), "utf8");
const pkg = JSON.parse(fs.readFileSync(path.join(root, "package.json"), "utf8"));

function fail(message) {
  console.error("Vortex validation failed: " + message);
  process.exitCode = 1;
}

const scriptBlocks = [...html.matchAll(/<script\b[^>]*>([\s\S]*?)<\/script>/gi)];
if (!scriptBlocks.length) fail("No inline JavaScript was found.");
for (let i = 0; i < scriptBlocks.length; i++) {
  try {
    new Function(scriptBlocks[i][1]);
  } catch (error) {
    fail("Inline script " + (i + 1) + " has a syntax error: " + error.message);
  }
}

const authClient = fs.readFileSync(path.join(root, "app/src/main/assets/auth.js"), "utf8");
try { new Function(authClient); } catch (error) { fail("Authentication client has a syntax error: " + error.message); }
const requiredAuthElements = ["authGate", "authStatus", "authForm", "authEmail", "authPhone", "authOtp", "authSendCode", "authVerifyCode", "authGoogle", "accountButton"];
const missingAuthElements = requiredAuthElements.filter(id => !html.includes('id="' + id + '"'));
if (missingAuthElements.length) fail("Authentication UI elements missing: " + missingAuthElements.join(", "));
if (!html.includes('src="/auth.js"') || !html.includes('src="https://cdn.jsdelivr.net/npm/@supabase/supabase-js@2"')) fail("Authentication client libraries are not loaded.");
for (const [label, marker] of [
  ["email one-time password flow", "signInWithOtp"],
  ["phone SMS one-time password flow", 'type: "sms"'],
  ["Google OAuth flow", 'provider: "google"'],
  ["verified session persistence", "persistSession: true"],
  ["session token forwarding", 'headers.set("Authorization"'],
  ["logout action", "client.auth.signOut"]
]) if (!authClient.includes(marker)) fail("Missing authentication feature: " + label);
if (!server.includes('app.get("/api/auth/config"') || !server.includes("createRemoteJWKSet") || !server.includes("jwtVerify") || !server.includes('app.use("/api", async')) fail("Server-side Supabase session verification is missing.");

const markupEnd = html.indexOf("<script");
const markup = markupEnd >= 0 ? html.slice(0, markupEnd) : html;
const ids = [...markup.matchAll(/\bid=["']([^"']+)["']/g)].map(match => match[1]);
const duplicates = [...new Set(ids.filter((id, index) => ids.indexOf(id) !== index))];
if (duplicates.length) fail("Duplicate HTML ids: " + duplicates.join(", "));

const references = [...new Set([...html.matchAll(/getElementById\(['"]([^'"]+)['"]\)/g)].map(match => match[1]))];
const missing = references.filter(id => !ids.includes(id));
if (missing.length) fail("getElementById references missing elements: " + missing.join(", "));

const navTargets = [...html.matchAll(/data-settings-target=["']([^"']+)["']/g)].map(match => match[1]);
const missingTargets = navTargets.filter(id => !ids.includes(id));
if (missingTargets.length) fail("Settings navigation targets missing sections: " + missingTargets.join(", "));

const requiredControls = [
  "theme", "fontSize", "chatWidth", "compactMode", "animations",
  "replyStyle", "personality", "reasoningEffort", "webSearch", "allowSwears", "agentMode",
  "enterToSend", "speakReplies", "voiceLanguage", "speechRate",
  "memoryEnabled", "memoryNotes", "clearMemory", "exportAllChats",
  "clearAllHistory", "testConnection", "resetSettings", "resetAppearance"
];
const missingControls = requiredControls.filter(id => !ids.includes(id));
if (missingControls.length) fail("Required settings controls missing: " + missingControls.join(", "));

const requiredActions = [
  "resetAppearance", "resetSettings", "clearMemory", "testVoice",
  "testConnection", "exportAllChats", "clearAllHistory"
];
const missingActions = requiredActions.filter(id => !html.includes("getElementById('" + id + "').addEventListener"));
if (missingActions.length) fail("Settings actions without click handlers: " + missingActions.join(", "));

for (const setting of ["replyStyle", "personality", "reasoningEffort", "webSearch", "agentMode", "memoryContext", "knowledgeContext", "feedbackContext"]) {
  if (!server.includes("userSettings." + setting)) fail("Server does not process setting: " + setting);
}

const serverQualityChecks = [
  ["OpenAI Responses API primary provider", "api.openai.com/v1/responses"],
  ["OpenAI API key configuration", "OPENAI_API_KEY"],
  ["OpenAI image input conversion", "input_image"],
  ["Cloudflare fallback provider", "falling back to Cloudflare"],
  ["adaptive reasoning implementation", "function estimateReasoningEffort"],
  ["strong-model task completion rubric", "СТАНДАРТ РАБОТЫ СИЛЬНОЙ МОДЕЛИ"],
  ["adaptive output token budget", "outputTokenBudget"],
  ["adaptive OpenAI answer verification pass", "Adaptive second-pass review"],
  ["assistant correction behavior", "прямо признай её и исправь ответ"],
  ["user feedback obedience rules", "ПРЯМЫЕ ЗАМЕЧАНИЯ И КОРРЕКЦИЯ ПОВЕДЕНИЯ ПОЛЬЗОВАТЕЛЕМ"],
  ["carry user correction through current chat", "Считай конкретное исправление активной инструкцией"],
  ["persistent conversation summaries", "conversationSummary"],

  ["saved summary context injection", "summaryInstruction"],
  ["OpenAI network-error fallback", "OpenAI network request failed; falling back to Cloudflare"],
  ["OpenAI vision bypasses Cloudflare license gate", "containsImage && !openaiApiKey && !visionLicenseAccepted"],
  ["complexity-based reasoning escalation", "const veryComplex"],
  ["evidence and uncertainty quality guidance", "Разделяй факты, выводы и предположения"],
  ["DuckDuckGo and Bing search fallback", "www.bing.com/search?format=rss"],
  ["automatic search intent detection", "needsFreshSearch(lastText"],
  ["model response format extraction", "function extractModelText"],
  ["internal prompt leak detection", "function hasInternalLeak"],
  ["multi-step agent research", "runAgentResearch"],
  ["automatic malformed reply repair", "Reply formatting repair failed"],
  ["image prompt instruction preservation", "treat it as the visual source of truth"],
  ["image prompt optimizer fallback", "using original prompt"],
  ["keyless Pollinations image fallback", "image.pollinations.ai/prompt/"],
  ["Pollinations image response validation", "Pollinations вернул пустое или слишком большое изображение"],
  ["OpenAI live response streaming", "response.output_text.delta"],
  ["SSE stream response mode", "text/event-stream; charset=utf-8"],


  ["conversational assistant personality", "ХАРАКТЕР И МАНЕРА ОБЩЕНИЯ"],
  ["no internal search/tool command leakage", "search web|search the web|browser search"],
  ["internal search JSON leak detection", "top_n|source"]
];
for (const [label, marker] of serverQualityChecks) {
  if (!server.includes(marker)) fail("Missing server quality feature: " + label);
}

const downloadPageChecks = [
  ["download page title", "Vortex — Скачать приложение"],
  ["Windows 1.5.0 installer link", "Vortex.Setup.1.5.0.exe"],
  ["iPhone web app instructions", "На экран Домой"],
  ["Android PWA installation instructions", "Google Chrome на Android"],
  ["Android install is explicitly a PWA, not an APK", "без отдельного APK"],
  ["Vortex release version matches installer", "Vortex.Setup.1.5.0.exe"],
  ["search engine canonical URL", "rel=\"canonical\""],
  ["Vortex software structured data", "\"@type\":\"SoftwareApplication\""],
  ["download page feature section", "Всё важное — в одном помощнике"]
];
for (const [label, marker] of downloadPageChecks) {
  if (!downloadPage.includes(marker)) fail("Missing download page feature: " + label);
}

const imageGenerationChecks = [
  ["FLUX 3.1 quality image model", server.includes("black-forest-labs/flux-3.1-image")],
  ["FLUX 3.1 quality mode and resolution", server.includes('mode: "quality"') && server.includes("resolution")],
  ["reference image editing endpoint", server.includes("referenceImage") && server.includes("premiumInput.images = [referenceImage]")],
  ["image aspect ratio validation", server.includes("allowedRatios")],
  ["image quality selector", html.includes('id="imageResolution"') && html.includes('value="4k"')],
  ["image aspect selector", html.includes('id="imageAspect"') && html.includes('value="9:16"')],
  ["reference image passed from UI", html.includes("generateImage(v,selectedImage)")],
  ["reference photo is preserved when premium model unavailable", server.includes("Фото не было проигнорировано")]
];
for (const [label, ok] of imageGenerationChecks) {
  if (!ok) fail("Missing image generation feature: " + label);
}

const clientQualityChecks = [
  ["manual summarize command", "/summarize"],
  ["local RAG retrieval", "retrieveKnowledgeContext(query)"],
  ["PDF extraction endpoint", "/api/extract-document"],
  ["answer feedback controls", "addFeedback(element,text)"],
  ["email draft integration", "openMailDraft"],
  ["calendar export integration", "exportCalendarEvent"],
  ["streaming enabled in chat client", "stream:true"],
  ["friendly network error handling", "Похоже, пропало соединение"],
  ["clickable word correction UI", "function renderClickableWords"],
  ["AI word correction request", "requestWordCorrection"],
  ["word correction apply action", "Заменить на"],
  ["polished clickable source cards", "sourcesPanel"],
  ["safe source URL rendering", "parsedUrl.protocol"]
];
for (const [label, marker] of clientQualityChecks) {
  if (!html.includes(marker)) fail("Missing client quality feature: " + label);
}

if (!pkg.build || !pkg.build.win || !pkg.build.win.target) fail("Windows build target is missing.");
if (pkg.build && pkg.build.android) fail("Android APK build configuration must not be added; Android uses the installable PWA.");
if (!server.includes("X-Content-Type-Options") || !server.includes("Strict-Transport-Security") || !server.includes("Content-Security-Policy") || !server.includes("frame-ancestors 'none'")) fail("Security response headers are missing.");
if (!server.includes("Origin is not allowed.") || !server.includes("apiRateBuckets.keys().next().value")) fail("API origin enforcement or bounded rate-limit storage is missing.");
if (!server.includes("Per-IP API throttling")) fail("API rate limiting is missing.");
if (!html.includes("<title>Vortex") || html.includes("SMART AI · DESKTOP")) fail("Web app title or visible brand is not fully rebranded to Vortex.");

if (!process.exitCode) {
  console.log("Vortex UI validation passed: scripts, element ids, settings navigation, settings actions, server settings, and Windows build configuration.");
}

const mobileUpdateChecks = [
  ["Mobile PWA update notice", html.includes("vortex-update-notice")],
  ["Manual service worker activation", html.includes("VORTEX_SKIP_WAITING") && serviceWorker.includes("VORTEX_SKIP_WAITING")],
  ["PWA cache version matches package version", serviceWorker.includes("vortex-shell-v" + pkg.version)],
  ["Update checks bypass HTTP cache", html.includes('updateViaCache:"none"')],
  ["Periodic PWA update check", html.includes("60*60*1000")]
];
for (const [name, ok] of mobileUpdateChecks) {
  if (!ok) { console.error("Vortex validation failed: " + name); process.exitCode = 1; }
}
