const express = require("express");

const app = express();
app.use(express.json({ limit: "1mb" }));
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

app.get("/health", (_req, res) => {
  res.json({
    ok: true,
    service: "Smart AI",
    provider: "Cloudflare Workers AI",
    configured: Boolean(cleanEnv(process.env.CLOUDFLARE_API_TOKEN) && cleanEnv(process.env.CLOUDFLARE_ACCOUNT_ID))
  });
});

app.post("/api/chat", async (req, res) => {
  try {
    const incoming = Array.isArray(req.body?.messages) ? req.body.messages.filter((m) => m && ["user", "assistant"].includes(m.role) && typeof m.content === "string").slice(-20).map((m) => ({ role: m.role, content: m.content.trim().slice(0, 12000) })).filter((m) => m.content) : (typeof req.body?.message === "string" && req.body.message.trim() ? [{ role: "user", content: req.body.message.trim() }] : []);
    const message = incoming.length ? incoming[incoming.length - 1].content : "";
    if (!message || message.length > 12000 || incoming[incoming.length - 1].role !== "user" || incoming.reduce((n, m) => n + m.content.length, 0) > 30000) {
      return res.status(400).json({ error: "Сообщение пустое или слишком длинное." });
    }

    const apiToken = cleanEnv(process.env.CLOUDFLARE_API_TOKEN);
    const accountId = cleanEnv(process.env.CLOUDFLARE_ACCOUNT_ID);
    if (!apiToken || !accountId) {
      return res.status(503).json({
        error: "Cloudflare ещё не подключён. Добавьте CLOUDFLARE_API_TOKEN и CLOUDFLARE_ACCOUNT_ID в переменные Render."
      });
    }

    const model = cleanEnv(process.env.CLOUDFLARE_MODEL) || "@cf/meta/llama-3.3-70b-instruct-fp8-fast";
    const endpoint = `https://api.cloudflare.com/client/v4/accounts/${encodeURIComponent(accountId)}/ai/run/${model.split("/").map(encodeURIComponent).join("/")}`;

    const upstream = await fetch(endpoint, {
      method: "POST",
      headers: {
        "Authorization": `Bearer ${apiToken}`,
        "Content-Type": "application/json"
      },
      body: JSON.stringify({
        messages: [
          {
            role: "system",
            content: "Ты — Smart AI, сильный универсальный ИИ-помощник. Отвечай на языке пользователя, по умолчанию на русском. Учитывай всю историю переписки и не проси повторять уже сказанное. Давай конкретные, точные и полезные ответы. Если пользователь новичок — объясняй простыми словами и маленькими шагами. Для сложных задач тщательно проверяй факты, вычисления и код про себя; не показывай скрытые внутренние рассуждения, но давай понятное краткое объяснение. Не выдумывай факты, ссылки, источники или результаты действий. Если не уверен — прямо скажи. Если данных достаточно, сразу помогай; если без уточнения нельзя — задай один короткий вопрос. В программировании учитывай безопасность и совместимость, давай полный рабочий пример и объясняй, как проверить. По умолчанию отвечай ясно и достаточно кратко, но раскрывай сложные темы подробно по просьбе. Никогда не утверждай, что выполнил внешнее действие без подтверждения."
          },
          ...incoming
        ],
        max_tokens: 2200,
        temperature: 0.35,
        top_p: 0.9
      })
    });

    const data = await upstream.json().catch(() => ({}));
    if (!upstream.ok || data.success === false) {
      const detail = data.errors?.map((item) => item.message).filter(Boolean).join("; ") || "Неизвестная ошибка Cloudflare";
      console.error("Cloudflare Workers AI request failed:", { status: upstream.status, detail });
      if (upstream.status === 401 || upstream.status === 403) {
        return res.status(503).json({
          error: "Cloudflare отклонил токен. Проверьте CLOUDFLARE_API_TOKEN и разрешения Workers AI Read и Workers AI Edit."
        });
      }
      if (upstream.status === 429) {
        return res.status(429).json({ error: "Лимит запросов Cloudflare AI временно исчерпан. Попробуйте позже." });
      }
      return res.status(502).json({ error: `Cloudflare AI временно недоступен: ${detail}` });
    }

    const reply = data.result?.response
      || data.result?.choices?.[0]?.message?.content
      || data.result?.output_text;
    if (!reply) {
      console.error("Cloudflare returned an unexpected response format.");
      return res.status(502).json({ error: "Cloudflare вернул пустой или неизвестный формат ответа." });
    }

    return res.json({ reply });
  } catch (error) {
    console.error("Smart AI request failed:", {
      message: error?.message || "Unknown error"
    });
    return res.status(502).json({ error: "Не удалось связаться с Cloudflare AI. Попробуйте позже." });
  }
});

const port = process.env.PORT || 3000;
app.listen(port, "0.0.0.0", () => console.log(`Smart AI server listening on ${port}`));
