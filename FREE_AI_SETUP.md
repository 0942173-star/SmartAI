# Подключение Cloudflare Workers AI к Smart AI

1. Откройте https://dash.cloudflare.com/ и войдите или создайте аккаунт.
2. Откройте Workers AI в панели Cloudflare.
3. Выберите Use REST API, затем Create a Workers AI API Token.
4. Создайте токен и скопируйте его. Не отправляйте токен в чат и не добавляйте его в GitHub.
5. Скопируйте Account ID на странице Workers AI.
6. Откройте https://dashboard.render.com/ и выберите сервис SmartAI.
7. В разделе Environment добавьте две переменные:
   - Key: CLOUDFLARE_API_TOKEN
   - Value: ваш Cloudflare API Token
   - Key: CLOUDFLARE_ACCOUNT_ID
   - Value: ваш Cloudflare Account ID
8. Нажмите Save Changes и дождитесь перезапуска сервера.
9. Откройте https://smartai-ttg2.onrender.com/health. В поле provider должно быть Cloudflare Workers AI, а configured должно быть true.
10. Отправьте тестовое сообщение в приложении.

Рекомендуется создавать токен через шаблон Workers AI API Token. При ручном создании токену нужны разрешения Workers AI Read и Workers AI Edit.

По умолчанию используется модель @cf/meta/llama-3.1-8b-instruct. При необходимости модель можно изменить переменной CLOUDFLARE_MODEL.

Сервер больше не использует GROQ_API_KEY или OPENAI_API_KEY.
