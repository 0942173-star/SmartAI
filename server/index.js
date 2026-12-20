const express = require("express");
const OpenAI = require("openai");

const app = express();
app.use(express.json({ limit: "1mb" }));
app.use((req, res, next) => {
  res.setHeader("Access-Control-Allow-Origin", "*");
  res.setHeader("Access-Control-Allow-Methods", "POST, OPTIONS");
  res.setHeader("Access-Control-Allow-Headers", "Content-Type");
  if (req.method === "OPTIONS") return res.sendStatus(204);
  next();
});

app.get("/health", (_req, res) =>
  res.json({ ok: true, service: "Smart AI", provider: "Groq" })
);

app.post("/api/chat", async (req, res) => {
  try {
    const message = typeof req.body?.message === "string" ? req.body.message.trim() : "";
    if (!message || message.length > 12000) {
      return res.status(400).json({ error: "Сообщение пустое или слишком длинное." });
    }

    // Trim accidental spaces/newlines copied along with the secret.
    const groqApiKey = process.env.GROQ_API_KEY?.replace(/^\uFEFF/, "").trim().replace(/^["\']|["\']$/g, "").replace(/\s+/g, "");
    if (!groqApiKey) {
      return res.status(503).json({
        error: "Бесплатный ИИ ещё не подключён. Добавьте GROQ_API_KEY в переменные окружения Render."
      });
    }

    const client = new OpenAI({
      apiKey: groqApiKey,
      baseURL: "https://api.groq.com/openai/v1"
    });

    const response = await client.chat.completions.create({
      model: process.env.GROQ_MODEL?.trim() || "openai/gpt-oss-120b",
      messages: [
        {
          role: "system",
          content: "Ты Smart AI — полезный, точный и дружелюбный ИИ-помощник. Отвечай на языке пользователя."
        },
        { role: "user", content: message }
      ],
      max_tokens: 1200
    });

    const reply = response.choices?.[0]?.message?.content;
    res.json({ reply: reply || "Не удалось получить текстовый ответ." });
  } catch (error) {
    // Never log the API key or request headers.
    console.error("Smart AI request failed:", {
      status: error?.status || null,
      code: error?.code || null,
      message: error?.message || "Unknown error"
    });

    if (error?.status === 401) {
      return res.status(503).json({
        error: "Groq вернул 401: ключ недействителен или отозван. Создайте новый API-ключ в Groq Console и замените значение GROQ_API_KEY в Render. Не используйте ключ OpenAI."
      });
    }
    if (error?.status === 429) {
      return res.status(429).json({
        error: "Бесплатный лимит запросов ИИ временно исчерпан. Попробуйте позже."
      });
    }
    res.status(502).json({ error: "Бесплатный ИИ-сервис временно недоступен. Попробуйте позже." });
  }
});

const port = process.env.PORT || 3000;
app.listen(port, "0.0.0.0", () => console.log(`Smart AI server listening on ${port}`));
