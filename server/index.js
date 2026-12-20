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

app.get("/health", (_req, res) => res.json({ ok: true, service: "Smart AI" }));

app.post("/api/chat", async (req, res) => {
  try {
    const message = typeof req.body?.message === "string" ? req.body.message.trim() : "";
    if (!message || message.length > 12000) {
      return res.status(400).json({ error: "Сообщение пустое или слишком длинное." });
    }
    if (!process.env.OPENAI_API_KEY) {
      return res.status(503).json({ error: "Сервер ещё не настроен: отсутствует API-ключ." });
    }
    const client = new OpenAI({ apiKey: process.env.OPENAI_API_KEY });
    const response = await client.responses.create({
      model: process.env.OPENAI_MODEL || "gpt-4.1-mini",
      instructions: "Ты Smart AI — полезный, точный и дружелюбный ИИ-помощник. Отвечай на языке пользователя.",
      input: message,
      max_output_tokens: 1200
    });
    res.json({ reply: response.output_text || "Не удалось получить текстовый ответ." });
  } catch (error) {
    console.error("Smart AI request failed:", error?.message || error);
    res.status(500).json({ error: "Не удалось получить ответ ИИ. Попробуйте ещё раз." });
  }
});

const port = process.env.PORT || 3000;
app.listen(port, "0.0.0.0", () => console.log(`Smart AI server listening on ${port}`));
