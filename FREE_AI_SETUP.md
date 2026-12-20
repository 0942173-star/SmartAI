# Подключение бесплатного ИИ Groq к Smart AI

1. Откройте https://console.groq.com/keys и войдите или создайте бесплатный аккаунт.
2. Создайте API key. Не отправляйте его в чат и не добавляйте в GitHub.
3. Откройте https://dashboard.render.com/ и выберите сервис SmartAI.
4. Откройте Environment и добавьте переменную:
   - Key: GROQ_API_KEY
   - Value: ваш новый ключ Groq
5. Нажмите Save Changes. Render перезапустит сервер.
6. Проверьте https://smartai-ttg2.onrender.com/health — в ответе provider должен быть Groq.
7. Отправьте тестовое сообщение в приложение.

Сервер использует модель openai/gpt-oss-120b через OpenAI-compatible endpoint Groq.
Бесплатный тариф имеет ограничения по запросам и токенам; при достижении лимита нужно дождаться сброса квоты.
Удалять OPENAI_API_KEY из Render необязательно, но новый сервер его больше не использует.
