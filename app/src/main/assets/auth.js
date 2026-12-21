(() => {
  "use strict";
  const API_ORIGIN = "https://smartai-ttg2.onrender.com";
  const gate = document.getElementById("authGate");
  const status = document.getElementById("authStatus");
  const form = document.getElementById("authForm");
  const emailField = document.getElementById("authEmailField");
  const phoneField = document.getElementById("authPhoneField");
  const emailInput = document.getElementById("authEmail");
  const phoneInput = document.getElementById("authPhone");
  const codeStep = document.getElementById("authCodeStep");
  const otp = document.getElementById("authOtp");
  const sendButton = document.getElementById("authSendCode");
  const verifyButton = document.getElementById("authVerifyCode");
  const googleButton = document.getElementById("authGoogle");
  const accountButton = document.getElementById("accountButton");
  const finePrint = document.getElementById("authFine");
  const originalFetch = window.fetch.bind(window);
  let client = null;
  let method = "email";
  let codeSent = false;
  let phoneWidget = null;
  let resendTimer = null;
  let resendUntil = 0;

  function say(message, error = false) {
    status.textContent = message;
    status.style.color = error ? "#ff9ba9" : "#c7b6ec";
  }

  function setBusy(button, busy, busyText, normalText) {
    button.disabled = busy;
    button.textContent = busy ? busyText : normalText;
  }

  function clearResendTimer() {
    if (resendTimer) window.clearInterval(resendTimer);
    resendTimer = null;
    resendUntil = 0;
  }

  function startResendCooldown(seconds = 30) {
    clearResendTimer();
    resendUntil = Date.now() + seconds * 1000;
    const tick = () => {
      const left = Math.max(0, Math.ceil((resendUntil - Date.now()) / 1000));
      if (left > 0) {
        sendButton.disabled = true;
        sendButton.textContent = "Повторить через " + left + " с";
      } else {
        clearResendTimer();
        sendButton.disabled = false;
        sendButton.textContent = "Отправить код повторно";
      }
    };
    tick();
    resendTimer = window.setInterval(tick, 1000);
  }

  function initializePhonePicker() {
    if (phoneWidget) return true;
    if (typeof window.intlTelInput !== "function") {
      say("Не загрузился список стран. Проверьте соединение и обновите страницу.", true);
      return false;
    }
    phoneWidget = window.intlTelInput(phoneInput, {
      initialCountry: "gb",
      preferredCountries: ["gb", "us", "de", "fr", "ua", "ru", "pl", "in"],
      countrySearch: true,
      separateDialCode: true,
      nationalMode: true,
      autoPlaceholder: "aggressive",
      formatAsYouType: true,
      formatOnDisplay: true,
      strictMode: true,
      loadUtils: () => import("https://cdn.jsdelivr.net/npm/intl-tel-input@25.3.1/build/js/utils.js")
    });
    phoneInput.addEventListener("countrychange", () => {
      phoneInput.setCustomValidity("");
    });
    phoneInput.addEventListener("input", () => phoneInput.setCustomValidity(""));
    return true;
  }

  function setMethod(next) {
    method = next === "phone" ? "phone" : "email";
    codeSent = false;
    clearResendTimer();
    codeStep.hidden = true;
    otp.value = "";
    emailField.hidden = method !== "email";
    phoneField.hidden = method !== "phone";
    emailInput.required = method === "email";
    phoneInput.required = method === "phone";
    document.querySelectorAll("[data-auth-method]").forEach(button => {
      button.classList.toggle("active", button.dataset.authMethod === method);
      button.setAttribute("aria-pressed", String(button.dataset.authMethod === method));
    });
    sendButton.disabled = false;
    sendButton.textContent = "Получить код";
    finePrint.textContent = method === "email"
      ? "На почту придёт одноразовый код. Если письма нет, проверьте папку «Спам»."
      : "Выберите страну в списке или найдите её по названию. Номер будет отправлен в международном формате.";
    if (method === "phone") {
      initializePhonePicker();
      window.setTimeout(() => phoneWidget && phoneWidget.promise && phoneWidget.promise.catch(() => {
        say("Не удалось загрузить проверку номера. Проверьте интернет и попробуйте снова.", true);
      }), 0);
    }
    say("");
  }

  function updateSession(session) {
    const signedIn = Boolean(session && session.access_token);
    document.body.classList.toggle("authenticated", signedIn);
    gate.hidden = signedIn;
    if (signedIn) {
      const user = session.user || {};
      const identity = user.email || user.phone || "Аккаунт";
      accountButton.textContent = "Выйти";
      accountButton.title = "Выйти из аккаунта " + identity;
      accountButton.setAttribute("aria-label", "Выйти из аккаунта " + identity);
    } else {
      accountButton.textContent = "Выйти";
    }
  }

  async function getPhoneNumber() {
    if (!phoneWidget) throw new Error("Сначала выберите страну для номера.");
    try {
      if (phoneWidget.promise) await phoneWidget.promise;
    } catch (_) {
      throw new Error("Не удалось загрузить проверку номера. Обновите страницу.");
    }
    const raw = phoneInput.value.trim();
    if (!raw) throw new Error("Введите номер телефона.");
    if (!phoneWidget.isValidNumber()) {
      phoneInput.focus();
      throw new Error("Проверьте номер: выбрана ли правильная страна и верно ли введены цифры.");
    }
    const e164 = phoneWidget.getNumber();
    if (!/^\+[1-9]\d{7,14}$/.test(e164)) throw new Error("Номер не соответствует международному формату.");
    return e164;
  }

  async function initialize() {
    try {
      const response = await originalFetch(API_ORIGIN + "/api/auth/config", {
        cache: "no-store",
        headers: { Accept: "application/json" }
      });
      if (!response.ok) throw new Error("Сервер авторизации временно недоступен (" + response.status + ").");
      const config = await response.json();
      if (!config.configured || !config.supabaseUrl || !config.supabaseAnonKey) {
        throw new Error("Авторизация ещё не подключена на сервере. Добавьте настройки Supabase в Render.");
      }
      if (!window.supabase || typeof window.supabase.createClient !== "function") {
        throw new Error("Не загрузился модуль входа. Обновите страницу или проверьте соединение.");
      }

      client = window.supabase.createClient(config.supabaseUrl, config.supabaseAnonKey, {
        auth: {
          persistSession: true,
          autoRefreshToken: true,
          detectSessionInUrl: true,
          flowType: "pkce"
        }
      });

      if (window.smartAIAuth && typeof window.smartAIAuth.onAuthDeepLink === "function") {
        window.smartAIAuth.onAuthDeepLink(async rawUrl => {
          try {
            const callbackUrl = new URL(rawUrl);
            const code = callbackUrl.searchParams.get("code");
            if (!code) throw new Error("Google не вернул код авторизации.");
            const exchange = await client.auth.exchangeCodeForSession(code);
            if (exchange.error) throw exchange.error;
            updateSession(exchange.data.session);
            say("Вход через Google выполнен.");
          } catch (error) {
            say(error.message || "Не удалось завершить вход через Google.", true);
          }
        });
      }

      window.fetch = async (input, init = {}) => {
        const url = typeof input === "string" ? input : (input && input.url) || "";
        if (url.startsWith(API_ORIGIN + "/api/") && !url.startsWith(API_ORIGIN + "/api/auth/config")) {
          const result = await client.auth.getSession();
          const headers = new Headers(init.headers || (input instanceof Request ? input.headers : undefined));
          if (result.data.session && result.data.session.access_token) {
            headers.set("Authorization", "Bearer " + result.data.session.access_token);
          }
          init = { ...init, headers };
        }
        return originalFetch(input, init);
      };

      client.auth.onAuthStateChange((_event, session) => updateSession(session));
      const result = await client.auth.getSession();
      if (result.error) throw result.error;
      updateSession(result.data.session);
      if (!result.data.session) say("Выберите способ входа и получите одноразовый код.");
    } catch (error) {
      say(error.message || "Не удалось подключить авторизацию.", true);
    }
  }

  document.querySelectorAll("[data-auth-method]").forEach(button => {
    button.addEventListener("click", () => setMethod(button.dataset.authMethod));
  });

  form.addEventListener("submit", async event => {
    event.preventDefault();
    if (!client) {
      say("Сервис входа пока не настроен. Администратору нужно подключить Supabase в Render.", true);
      return;
    }
    sendButton.disabled = true;
    const originalText = codeSent ? "Отправить код повторно" : "Получить код";
    sendButton.textContent = "Отправляем…";
    say("Отправляем код подтверждения…");
    try {
      let result;
      if (method === "email") {
        const email = emailInput.value.trim().toLowerCase();
        if (!/^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/.test(email)) throw new Error("Введите корректный адрес электронной почты.");
        result = await client.auth.signInWithOtp({
          email,
          options: { shouldCreateUser: true, emailRedirectTo: API_ORIGIN + "/" }
        });
      } else {
        const phone = await getPhoneNumber();
        result = await client.auth.signInWithOtp({
          phone,
          options: { shouldCreateUser: true }
        });
      }
      if (result.error) throw result.error;
      codeSent = true;
      codeStep.hidden = false;
      say(method === "email" ? "Код отправлен на " + emailInput.value.trim() + "." : "SMS отправлено на " + phoneWidget.getNumber() + ".");
      otp.focus();
      startResendCooldown(30);
    } catch (error) {
      say(error.message || "Не удалось отправить код. Попробуйте ещё раз.", true);
      sendButton.disabled = false;
      sendButton.textContent = originalText;
    }
  });

  async function verifyCode() {
    if (!client || !codeSent) return;
    const token = otp.value.replace(/\s/g, "");
    if (!/^\d{4,8}$/.test(token)) {
      say("Введите код из письма или SMS (4–8 цифр).", true);
      otp.focus();
      return;
    }
    verifyButton.disabled = true;
    verifyButton.textContent = "Проверяем…";
    say("Проверяем код…");
    try {
      const payload = method === "email"
        ? { email: emailInput.value.trim().toLowerCase(), token, type: "email" }
        : { phone: phoneWidget.getNumber(), token, type: "sms" };
      const result = await client.auth.verifyOtp(payload);
      if (result.error) throw result.error;
      if (!result.data.session) throw new Error("Код принят, но сессия не создана. Попробуйте войти ещё раз.");
      updateSession(result.data.session);
      codeSent = false;
      clearResendTimer();
      codeStep.hidden = true;
      say("Вы успешно вошли в Vortex.");
    } catch (error) {
      say(error.message || "Код неверный или срок его действия истёк.", true);
    } finally {
      verifyButton.disabled = false;
      verifyButton.textContent = "Подтвердить и войти";
    }
  }

  verifyButton.addEventListener("click", verifyCode);
  otp.addEventListener("keydown", event => {
    if (event.key === "Enter") {
      event.preventDefault();
      verifyCode();
    }
  });

  googleButton.addEventListener("click", async () => {
    if (!client) {
      say("Вход через Google пока не настроен. Администратору нужно включить Google OAuth в Supabase.", true);
      return;
    }
    googleButton.disabled = true;
    googleButton.textContent = "Открываем Google…";
    say("Подключаем безопасный вход через Google…");
    try {
      const desktop = Boolean(window.smartAIAuth);
      const result = await client.auth.signInWithOAuth({
        provider: "google",
        options: {
          redirectTo: desktop ? "vortex://auth-callback" : API_ORIGIN + "/",
          skipBrowserRedirect: desktop
        }
      });
      if (result.error) throw result.error;
      if (desktop) {
        if (!result.data || !result.data.url) throw new Error("Google не вернул ссылку входа.");
        const opened = await window.smartAIAuth.openAuthUrl(result.data.url);
        if (!opened || !opened.ok) throw new Error(opened && opened.message || "Не удалось открыть окно Google.");
      } else if (result.data && result.data.url) {
        window.location.assign(result.data.url);
      } else {
        throw new Error("Не удалось получить ссылку Google.");
      }
    } catch (error) {
      say(error.message || "Не удалось начать вход через Google.", true);
      googleButton.disabled = false;
      googleButton.textContent = "Продолжить с Google";
    }
  });

  accountButton.addEventListener("click", async () => {
    if (!client) return;
    accountButton.disabled = true;
    try {
      const result = await client.auth.signOut();
      if (result.error) throw result.error;
      updateSession(null);
      setMethod("email");
      say("Вы вышли из аккаунта.");
    } catch (error) {
      say(error.message || "Не удалось выйти из аккаунта.", true);
    } finally {
      accountButton.disabled = false;
    }
  });

  setMethod("email");
  initialize();
})();