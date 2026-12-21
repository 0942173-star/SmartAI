(() => {
  const API_ORIGIN = "https://smartai-ttg2.onrender.com";
  const gate = document.getElementById("authGate");
  const status = document.getElementById("authStatus");
  const form = document.getElementById("authForm");
  const identity = document.getElementById("authIdentity");
  const label = document.getElementById("authIdentityLabel");
  const codeStep = document.getElementById("authCodeStep");
  const otp = document.getElementById("authOtp");
  const sendButton = document.getElementById("authSendCode");
  const verifyButton = document.getElementById("authVerifyCode");
  const googleButton = document.getElementById("authGoogle");
  const accountButton = document.getElementById("accountButton");
  const originalFetch = window.fetch.bind(window);
  let client = null;
  let method = "email";
  let codeSent = false;

  function say(message, error = false) {
    status.textContent = message;
    status.style.color = error ? "#ff9ba9" : "#c7b6ec";
  }

  function setMethod(next) {
    method = next;
    codeSent = false;
    codeStep.hidden = true;
    otp.value = "";
    identity.value = "";
    identity.type = method === "email" ? "email" : "tel";
    identity.autocomplete = method === "email" ? "email" : "tel";
    identity.placeholder = method === "email" ? "name@example.com" : "+44 7700 900000";
    label.textContent = method === "email" ? "Электронная почта" : "Номер телефона в международном формате";
    document.querySelectorAll("[data-auth-method]").forEach(button => {
      button.classList.toggle("active", button.dataset.authMethod === method);
    });
    document.getElementById("authFine").textContent = method === "email"
      ? "Проверьте папку «Спам», если письмо с кодом не пришло."
      : "Введите номер с кодом страны, например +44 или +7.";
    sendButton.textContent = "Получить код";
    say("");
  }

  function updateSession(session) {
    document.body.classList.toggle("authenticated", Boolean(session));
    gate.hidden = Boolean(session);
    if (session) {
      const user = session.user || {};
      accountButton.textContent = "Выйти · " + (user.email || user.phone || "Аккаунт");
      accountButton.title = user.email || user.phone || "Выйти из аккаунта";
    }
  }

  async function initialize() {
    try {
      const response = await originalFetch(API_ORIGIN + "/api/auth/config", { cache: "no-store" });
      const config = await response.json();
      if (!response.ok || !config.configured) {
        throw new Error("Авторизация ещё не настроена. Добавьте SUPABASE_URL и SUPABASE_ANON_KEY в Render.");
      }
      if (!window.supabase || !window.supabase.createClient) {
        throw new Error("Не загрузился модуль авторизации. Обновите страницу.");
      }
      client = window.supabase.createClient(config.supabaseUrl, config.supabaseAnonKey, {
        auth: { persistSession: true, autoRefreshToken: true, detectSessionInUrl: true }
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
      if (!result.data.session) say("Выберите почту или телефон, чтобы получить одноразовый код.");
    } catch (error) {
      say(error.message || "Не удалось подключить авторизацию.", true);
      sendButton.disabled = true;
      googleButton.disabled = true;
    }
  }

  document.querySelectorAll("[data-auth-method]").forEach(button => {
    button.addEventListener("click", () => setMethod(button.dataset.authMethod));
  });

  form.addEventListener("submit", async event => {
    event.preventDefault();
    if (!client) return;
    const value = identity.value.trim();
    if (!value) return say("Укажите почту или номер телефона.", true);
    sendButton.disabled = true;
    say("Отправляем код…");
    try {
      const result = method === "email"
        ? await client.auth.signInWithOtp({ email: value, options: { shouldCreateUser: true } })
        : await client.auth.signInWithOtp({ phone: value, options: { shouldCreateUser: true } });
      if (result.error) throw result.error;
      codeSent = true;
      codeStep.hidden = false;
      sendButton.textContent = "Отправить код повторно";
      say(method === "email" ? "Код отправлен на почту." : "SMS с кодом отправлено.");
      otp.focus();
    } catch (error) {
      say(error.message || "Не удалось отправить код.", true);
    } finally {
      sendButton.disabled = false;
    }
  });

  verifyButton.addEventListener("click", async () => {
    if (!client || !codeSent) return;
    const token = otp.value.trim();
    if (!/^[0-9]{4,8}$/.test(token)) return say("Введите код из 4–8 цифр.", true);
    verifyButton.disabled = true;
    say("Проверяем код…");
    try {
      const payload = method === "email"
        ? { email: identity.value.trim(), token, type: "email" }
        : { phone: identity.value.trim(), token, type: "sms" };
      const result = await client.auth.verifyOtp(payload);
      if (result.error) throw result.error;
      updateSession(result.data.session);
      say("Вход выполнен.");
    } catch (error) {
      say(error.message || "Код неверный или срок его действия истёк.", true);
    } finally {
      verifyButton.disabled = false;
    }
  });

  googleButton.addEventListener("click", async () => {
    if (!client) return;
    googleButton.disabled = true;
    say("Переходим к Google…");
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
      if (desktop && result.data && result.data.url) {
        const opened = await window.smartAIAuth.openAuthUrl(result.data.url);
        if (!opened || !opened.ok) throw new Error(opened && opened.message || "Не удалось открыть окно Google.");
      }
    } catch (error) {
      say(error.message || "Не удалось начать вход через Google.", true);
      googleButton.disabled = false;
    }
  });

  accountButton.addEventListener("click", async () => {
    if (client) await client.auth.signOut();
  });

  setMethod("email");
  initialize();
})();