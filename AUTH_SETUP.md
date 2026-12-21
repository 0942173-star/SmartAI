# Настройка регистрации и входа Vortex 1.7.0

Код авторизации использует Supabase Auth. Пароли приложение не хранит: Supabase выдаёт одноразовые коды и подписанные сессии. Сервер Vortex проверяет подпись сессии перед доступом к чату и генерации изображений.

## 1. Подключить Supabase

1. Создайте проект на https://supabase.com/dashboard.
2. В разделе Project Settings → API скопируйте Project URL и публичный anon/publishable key.
3. В Render откройте сервис Vortex → Environment и добавьте:
   - `SUPABASE_URL` — Project URL.
   - `SUPABASE_ANON_KEY` — публичный anon/publishable key.
   - `SUPABASE_JWT_SECRET` — JWT Secret из Supabase Project Settings → API, нужен для проектов с алгоритмом HS256. Храните только в Render; не публикуйте и не вставляйте в клиент.
4. Сохраните переменные и дождитесь перезапуска сервиса.

Не используйте service_role key в браузере и не добавляйте его в приложение.

## 2. Настроить адреса возврата

В Supabase → Authentication → URL Configuration:
- Site URL: `https://smartai-ttg2.onrender.com`
- Redirect URLs: `https://smartai-ttg2.onrender.com/` и `vortex://auth-callback` (для Windows-приложения).

## 3. Включить Google

1. Создайте OAuth Client ID типа Web application в Google Cloud Console.
2. В Supabase → Authentication → Providers → Google включите провайдера и вставьте Google Client ID и Client Secret.
3. В Google Cloud добавьте Authorized redirect URI, который Supabase показывает на странице настроек Google-провайдера. Обычно он имеет вид `https://<project-ref>.supabase.co/auth/v1/callback`.
4. Сохраните настройки.

## 4. Включить коды по SMS

1. В Supabase → Authentication → Providers → Phone включите Phone sign-in.
2. Подключите SMS-провайдера Twilio и укажите Account SID, Auth Token и Messaging Service SID в панели Supabase.
3. Настройте разрешённые страны и лимиты отправки SMS в Supabase/Twilio.
4. Для проверки вводите номер в международном формате, например `+447700900000`.

SMS-провайдер оплачивается отдельно. Не вставляйте Twilio-секреты в GitHub или исходный код.

## 5. Настроить коды по электронной почте

1. В Supabase → Authentication → Providers → Email включите Email OTP.
2. Для надёжной доставки подключите собственный SMTP-провайдер.
3. В шаблоне Email OTP используйте одноразовый код `{{ .Token }}`, чтобы пользователь мог ввести его в Vortex, а не только открыть magic link.

## 6. Проверка

После настройки переменных Render и провайдеров:
- регистрация/вход по email — отправка и проверка одноразового кода;
- регистрация/вход по телефону — SMS и проверка кода;
- Google — OAuth-переход и возврат в веб/PWA;
- API Vortex отклоняет запросы без действующей пользовательской сессии.

Если хотя бы один провайдер не настроен в Supabase, соответствующий способ входа работать не будет. Для реальной проверки отправки SMS/почты нужны активные учётные данные провайдера и тестовый номер/адрес.
