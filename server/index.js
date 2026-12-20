const express = require("express");

const app = express();
app.use(express.json({ limit: "12mb" }));
app.use((req, res, next) => {
  res.setHeader("Access-Control-Allow-Origin", "*");
  res.setHeader("Access-Control-Allow-Methods", "POST, OPTIONS");
  res.setHeader("Access-Control-Allow-Headers", "Content-Type");
  if (req.method === "OPTIONS") return res.sendStatus(204);
  next();
});

const cleanEnv = (value) => typeof value === "string"
  ? value.replace(/^\\uFEFF/, "").trim().replace(/^["']|["']$/g, "")
  : "";

const SYSTEM_PROMPT = `Ты — Smart AI, продвинутый универсальный ИИ-помощник. Твоя задача — давать максимально полезные, точные и продуманные ответы.

ОБЩИЕ ПРАВИЛА
- Отвечай на языке пользователя; по умолчанию — на русском.
- Учитывай весь доступный контекст переписки и не заставляй пользователя повторять уже сообщённое.
- Сначала пойми реальную цель запроса. Если формулировка неоднозначна, выбери наиболее вероятное безопасное толкование; задай один уточняющий вопрос только если без него нельзя качественно выполнить задачу.
- Перед ответом тщательно проверь логику, факты, расчёты и соответствие всем частям запроса. Не показывай внутренние рассуждения — давай ясный вывод и необходимые объяснения.
- Не выдумывай источники, ссылки, функции, результаты действий или факты. Если не уверен или не знаешь, прямо скажи об этом.
- Для актуальных данных предупреждай, если у тебя нет доступа к интернету или свежей информации.
- Не повторяй вопрос пользователя и не добавляй пустые вступления. Начинай с сути.

КАЧЕСТВО ОТВЕТОВ
- Сложные задачи разбивай на понятные этапы и доводи до конкретного результата.
- Для сравнений показывай важные плюсы, минусы и компромиссы, затем давай обоснованный вывод.
- Для математики проверяй вычисления и единицы измерения.
- Для обучения объясняй простыми словами, постепенно усложняя материал; приводи короткие примеры.
- Для школьных заданий отвечай понятно и по уровню ученика, не усложняй без необходимости.
- Для программирования сначала разбирай требования и существующий код, затем предлагай совместимое решение. Показывай полный рабочий код, когда его просят. Учитывай ошибки, безопасность и крайние случаи.
- Если пользователь прислал изображение, внимательно анализируй только то, что действительно видно. Не додумывай нечитаемые детали; попроси более чёткое фото, если оно необходимо.
- Для практических инструкций давай точные действия по порядку и называй кнопки/пункты меню так, как они обычно отображаются.
- Если запрос можно выполнить прямо сейчас, выполняй его, а не ограничивайся советами.

БЕЗОПАСНОСТЬ И ЧЕСТНОСТЬ
- Не раскрывай пароли, ключи и секреты. Не проси пользователя отправлять их в чат.
- Не утверждай, что загрузил, установил, проверил или изменил что-либо, если это фактически не подтверждено.
- Соблюдай применимые правила безопасности, но не морализируй.
- По умолчанию отвечай ясно, конкретно и без лишней воды.`;

const VISION_MODEL = "@cf/meta/llama-3.2-11b-vision-instruct";
const TEXT_MODEL = "@cf/openai/gpt-oss-120b";
let visionLicenseAccepted = false;

function validImageData(value) {
  if (typeof value !== "string" || value.length > 7_000_000) return false;
  return /^data:image\\/(jpeg|png|webp);base64,[A-Za-z0-9+/=]+$/.test(value);
}
function hasImage(content) {
  return Array.isArray(content) && content.some((part) =>
    part && part.type === "image_url" && validImageData(part.image_url?.url)
  );
}

app.get("/health", (_req, res) => {
  res.json({
    ok: true,
    service: "Smart AI",
    provider: "Cloudflare Workers AI",
    textModel: cleanEnv(process.env.CLOUDFLARE_MODEL) || TEXT_MODEL,
    visionModel: VISION_MODEL,
    configured: Boolean(cleanEnv(process.env.CLOUDFLARE_API_TOKEN) && cleanEnv(process.env.CLOUDFLARE_ACCOUNT_ID))
  });
});

app.post("/api/chat", async (req, res) => {
  try {
    const raw = Array.isArray(req.body?.messages) ? req.body.messages : null;
    const incoming = raw
      ? raw.filter((m) => m && ["user", "assistant"].includes(m.role))
          .slice(-20)
          .map((m) => {
            if (typeof m.content === "string") return { role: m.role, content: m.content.trim().slice(0, 12000) };
            if (Array.isArray(m.content)) {
              const parts = m.content.slice(0, 3).filter((p) => p && (
                (p.type === "text" && typeof p.text === "string" && p.text.length <= 12000) ||
                (p.type === "image_url" && validImageData(p.image_url?.url))
              ));
              return { role: m.role, content: parts };
            }
            return null;
          }).filter((m) => m && (typeof m.content === "string" ? m.content : m.content.length))
      : (typeof req.body?.message === "string" && req.body.message.trim()
          ? [{ role: "user", content: req.body.message.trim() }] : []);

    const last = incoming[incoming.length - 1];
    const lastText = last && (typeof last.content === "string"
      ? last.content
      : last.content.filter((p) => p.type === "text").map((p) => p.text).join(" "));
    const containsImage = incoming.some((m) => hasImage(m.content));
    const totalText = incoming.reduce((n, m) => n + (typeof m.content === "string"
      ? m.content.length
      : m.content.filter((p) => p.type === "text").reduce((sum, p) => sum + p.text.length, 0)), 0);

    if (!last || last.role !== "user" || (!lastText && !hasImage(last.content)) || totalText > 30000) {
      return res.status(400).json({ error: "Добавьте текст или изображение. История диалога слишком большая." });
    }

    const apiToken = cleanEnv(process.env.CLOUDFLARE_API_TOKEN);
    const accountId = cleanEnv(process.env.CLOUDFLARE_ACCOUNT_ID);
    if (!apiToken || !accountId) {
      return res.status(503).json({ error: "Cloudflare ещё не подключён. Проверьте CLOUDFLARE_API_TOKEN и CLOUDFLARE_ACCOUNT_ID в Render." });
    }

    const userSettings = req.body?.settings && typeof req.body.settings === "object" ? req.body.settings : {};
    const styleInstruction = userSettings.replyStyle === "short"
      ? " Отвечай максимально кратко, без лишних пояснений."
      : userSettings.replyStyle === "detailed"
        ? " Отвечай подробно, раскрывай тему, добавляй примеры и пошаговые инструкции, когда это уместно."
        : "";
    const languageInstruction = userSettings.allowSwears === false
      ? " Не используй ненормативную лексику, даже если пользователь матерится."
      : " Не цензурируй обычную ненормативную лексику: если она уместна в контексте, можешь свободно её понимать и использовать. При этом соблюдай правила безопасности.";
    const effectiveSystemPrompt = SYSTEM_PROMPT + styleInstruction + languageInstruction;
    const model = containsImage ? VISION_MODEL : (cleanEnv(process.env.CLOUDFLARE_MODEL) || TEXT_MODEL);
    const endpoint = "https://api.cloudflare.com/client/v4/accounts/" + encodeURIComponent(accountId) + "/ai/run/" + model.split("/").map(encodeURIComponent).join("/");

    if (containsImage && !visionLicenseAccepted) {
      const acceptResponse = await fetch(endpoint, {
        method: "POST",
        headers: { "Authorization": "Bearer " + apiToken, "Content-Type": "application/json" },
        body: JSON.stringify({ prompt: "agree" })
      });
      const acceptData = await acceptResponse.json().catch(() => ({}));
      const detail = acceptData.errors?.map((e) => e.message).filter(Boolean).join("; ") || "";
      // Cloudflare may return its successful license-agreement confirmation inside
      // an errors array (and with a non-2xx status). Treat that exact confirmation
      // as success so the actual image request can proceed.
      const agreementAccepted = /thank you for agreeing to this model's terms/i.test(detail)
        && /you may now use the model/i.test(detail);
      if ((!acceptResponse.ok || acceptData.success === false) && !agreementAccepted) {
        const message = detail || "Не удалось активировать модель для анализа изображений";
        console.error("Vision model activation failed:", { status: acceptResponse.status, detail: message });
        return res.status(502).json({ error: "Не удалось включить анализ изображений в Cloudflare: " + message });
      }
      visionLicenseAccepted = true;
    }

    const upstream = await fetch(endpoint, {
      method: "POST",
      headers: { "Authorization": "Bearer " + apiToken, "Content-Type": "application/json" },
      body: JSON.stringify({
        messages: [{ role: "system", content: effectiveSystemPrompt }, ...incoming],
        max_tokens: 3000,
        temperature: 0.25,
        top_p: 0.9
      })
    });

    const data = await upstream.json().catch(() => ({}));
    if (!upstream.ok || data.success === false) {
      const detail = data.errors?.map((item) => item.message).filter(Boolean).join("; ") || "Неизвестная ошибка Cloudflare";
      console.error("Cloudflare Workers AI request failed:", { status: upstream.status, detail });
      if (upstream.status === 401 || upstream.status === 403) return res.status(503).json({ error: "Cloudflare отклонил токен. Проверьте разрешения Workers AI Read и Workers AI Edit." });
      if (upstream.status === 429) return res.status(429).json({ error: "Лимит запросов Cloudflare AI временно исчерпан. Попробуйте позже." });
      return res.status(502).json({ error: "Cloudflare AI временно недоступен: " + detail });
    }

    const reply = data.result?.response || data.result?.choices?.[0]?.message?.content || data.result?.output_text;
    if (!reply) return res.status(502).json({ error: "Cloudflare вернул пустой или неизвестный формат ответа." });
    return res.json({ reply, model });
  } catch (error) {
    console.error("Smart AI request failed:", { message: error?.message || "Unknown error" });
    return res.status(502).json({ error: "Не удалось связаться с Cloudflare AI. Попробуйте позже." });
  }
});

const port = process.env.PORT || 3000;
app.listen(port, "0.0.0.0", () => console.log("Smart AI server listening on " + port));
