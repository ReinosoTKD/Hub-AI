
import { createClient } from
  "https://esm.sh/@supabase/supabase-js@2";

// ==========================================
// CONFIGURACIÓN
// ==========================================

const DEFAULT_SUPABASE_URL =
  "https://qeanytjjqqzsmlhabonk.supabase.co";

const CONFIG_KEY = "ai_hub_public_config";

let supabase = null;
let currentSession = null;
let requestCount = 0;

function getConfig() {
  try {
    const saved = JSON.parse(
      localStorage.getItem(CONFIG_KEY) || "{}"
    );

    return {
      url: saved.url || DEFAULT_SUPABASE_URL,
      key: saved.key || ""
    };
  } catch {
    return {
      url: DEFAULT_SUPABASE_URL,
      key: ""
    };
  }
}

function getEdgeFunctionUrl() {
  return getConfig().url + "/functions/v1/ai-hub";
}

function initializeSupabase() {
  const config = getConfig();

  if (!config.key) {
    supabase = null;
    return false;
  }

  supabase = createClient(config.url, config.key);
  return true;
}

// ==========================================
// NAVEGACIÓN
// ==========================================

const pageTitles = {
  dashboard: "Dashboard",
  playground: "AI Playground",
  providers: "AI Providers",
  logs: "Usage & Logs",
  settings: "Settings"
};

function navigate(page) {
  document.querySelectorAll(".page").forEach(section => {
    section.classList.add("hidden");
  });

  const target = document.getElementById(page);

  if (!target) return;

  target.classList.remove("hidden");

  document.querySelectorAll(".nav-item").forEach(button => {
    button.classList.toggle(
      "active",
      button.dataset.page === page
    );
  });

  document.getElementById("pageTitle").textContent =
    pageTitles[page];

  document.getElementById("breadcrumb").textContent =
    pageTitles[page];
}

document.querySelectorAll(".nav-item").forEach(button => {
  button.addEventListener("click", () => {
    navigate(button.dataset.page);
  });
});

document.querySelectorAll("[data-go]").forEach(button => {
  button.addEventListener("click", () => {
    navigate(button.dataset.go);
  });
});

// ==========================================
// AUTENTICACIÓN
// ==========================================

function showAuth(message = "") {
  document.getElementById("authPanel").classList.remove("hidden");

  const hasConfig = Boolean(getConfig().key);

  document.getElementById("initialConfigForm")
    .classList.toggle("hidden", hasConfig);

  document.getElementById("loginSection")
    .classList.toggle("hidden", !hasConfig);

  document.getElementById("authMessage").textContent = message;
}

function hideAuth() {
  document.getElementById("authPanel").classList.add("hidden");
}

let authListenerRegistered = false;

async function checkSession() {
  if (!initializeSupabase()) {
    showAuth("Primero configura la conexión pública de Supabase.");
    return;
  }

  try {
    const {
      data: { session },
      error
    } = await supabase.auth.getSession();

    if (error) throw error;

    currentSession = session;

    if (session) {
      hideAuth();
      updateUser(session);
    } else {
      showAuth("Configuración guardada. Inicia sesión para continuar.");
    }

    if (!authListenerRegistered) {
      authListenerRegistered = true;

      supabase.auth.onAuthStateChange((_event, nextSession) => {
        currentSession = nextSession;

        if (nextSession) {
          hideAuth();
          updateUser(nextSession);
        } else {
          showAuth("Tu sesión está cerrada.");
        }
      });
    }

  } catch (error) {
    showAuth("No se pudo conectar con Supabase: " + error.message);
  }
}

function updateUser(session) {
  const email = session.user.email || "AI HUB User";

  document.getElementById("userAvatar").textContent =
    email.charAt(0).toUpperCase();
}

// LOGIN

document.getElementById("loginForm").addEventListener(
  "submit",
  async event => {
    event.preventDefault();

    if (!supabase) {
      showAuth("Configura Supabase antes de iniciar sesión.");
      return;
    }

    const email = document.getElementById("email").value.trim();
    const password = document.getElementById("password").value;

    const button = event.submitter ||
      event.currentTarget.querySelector('button[type="submit"]');

    button.disabled = true;
    button.textContent = "Verificando...";

    try {
      const { data, error } =
        await supabase.auth.signInWithPassword({
          email,
          password
        });

      if (error) throw error;

      currentSession = data.session;
      updateUser(data.session);
      hideAuth();

    } catch (error) {
      showAuth(
        error.message ||
        "No se pudo iniciar sesión. Inténtalo nuevamente."
      );

    } finally {
      button.disabled = false;
      button.textContent = "Iniciar sesión";
    }
  }
);

// LOGOUT

document.getElementById("logoutBtn").addEventListener(
  "click",
  async () => {
    if (!supabase) return;

    await supabase.auth.signOut();

    currentSession = null;
    showAuth("Sesión cerrada.");
  }
);

// ==========================================
// PLAYGROUND
// ==========================================

const chatForm = document.getElementById("chatForm");
const promptInput = document.getElementById("prompt");
const chatMessages = document.getElementById("chatMessages");
const sendButton = document.getElementById("sendBtn");

function addMessage(role, content) {
  const welcome =
    chatMessages.querySelector(".welcome-message");

  if (welcome) welcome.remove();

  const element = document.createElement("div");
  element.className = `chat-message ${role}`;

  const label = document.createElement("span");
  label.className = "message-label";
  label.textContent = role === "user" ? "YOU" : "GEMINI";

  const body = document.createElement("div");
  body.textContent = content;

  element.append(label, body);
  chatMessages.appendChild(element);

  chatMessages.scrollTop = chatMessages.scrollHeight;

  return body;
}

// SEND MESSAGE

chatForm.addEventListener("submit", async event => {
  event.preventDefault();

  const message = promptInput.value.trim();

  if (!message) return;

  if (!supabase || !currentSession) {
    showAuth("Inicia sesión antes de utilizar el Playground.");
    return;
  }

  addMessage("user", message);
  promptInput.value = "";

  sendButton.disabled = true;
  sendButton.textContent = "Procesando...";

  const responseElement =
    addMessage("ai", "Consultando Gemini...");

  try {
    const {
      data: { session },
      error: sessionError
    } = await supabase.auth.getSession();

    if (sessionError || !session) {
      throw new Error(
        "Tu sesión ha expirado. Inicia sesión nuevamente."
      );
    }

    const response = await fetch(getEdgeFunctionUrl(), {
      method: "POST",

      headers: {
        "Content-Type": "application/json",
        "Authorization": `Bearer ${session.access_token}`,
        "apikey": getConfig().key
      },

      body: JSON.stringify({ message })
    });

    const result = await response.json();

    if (!response.ok || !result.success) {
      throw new Error(
        result.error || `Error del servidor: ${response.status}`
      );
    }

    responseElement.textContent =
      result.response || "Respuesta vacía.";

    requestCount++;

    document.getElementById("requestCount").textContent =
      requestCount;

    addLog("SUCCESS", result.model || "Gemini");

  } catch (error) {
    responseElement.textContent = `Error: ${error.message}`;
    addLog("ERROR", "Gemini");

  } finally {
    sendButton.disabled = false;
    sendButton.textContent = "Enviar ↗";
  }
});

// CLEAR CHAT

document.getElementById("clearChat").addEventListener(
  "click",
  () => {
    chatMessages.innerHTML = `
      <div class="welcome-message">
        <div class="welcome-symbol">✦</div>
        <h2>AI HUB Playground</h2>
        <p>Envía tu primer mensaje para comenzar a probar Gemini.</p>
      </div>
    `;
  }
);

// ==========================================
// LOGS
// ==========================================

function addLog(status, model) {
  const body = document.getElementById("logsBody");

  const empty = body.querySelector(".empty-table");

  if (empty) body.innerHTML = "";

  const row = document.createElement("tr");

  const values = [
    new Date().toLocaleTimeString(),
    "Google",
    model,
    status
  ];

  values.forEach(value => {
    const cell = document.createElement("td");
    cell.textContent = value;
    row.appendChild(cell);
  });

  body.prepend(row);
}

// ==========================================
// CONFIGURACIÓN INICIAL
// ==========================================

document.getElementById("initialConfigForm").addEventListener(
  "submit",
  async event => {
    event.preventDefault();

    const url =
      document.getElementById("initialProjectUrl").value.trim();

    const key =
      document.getElementById("initialAnonKey").value.trim();

    const button =
      document.getElementById("saveInitialConfig");

    button.disabled = true;
    button.textContent = "Guardando...";

    try {
      const parsedUrl = new URL(url);

      if (parsedUrl.protocol !== "https:") {
        throw new Error(
          "La URL de Supabase debe utilizar HTTPS."
        );
      }

      if (!key) {
        throw new Error(
          "Introduce la clave pública de Supabase."
        );
      }

      localStorage.setItem(
        CONFIG_KEY,
        JSON.stringify({
          url: parsedUrl.origin,
          key
        })
      );

      document.getElementById("projectUrl").value =
        parsedUrl.origin;

      document.getElementById("anonKey").value = key;

      if (!initializeSupabase()) {
        throw new Error("No se pudo inicializar Supabase.");
      }

      await checkSession();

    } catch (error) {
      document.getElementById("authMessage").textContent =
        error.message || "No se pudo guardar la configuración.";

    } finally {
      button.disabled = false;
      button.textContent = "Guardar y continuar";
    }
  }
);

// ==========================================
// SETTINGS
// ==========================================

const config = getConfig();

document.getElementById("projectUrl").value = config.url;
document.getElementById("anonKey").value = config.key;

document.getElementById("saveConfig").addEventListener(
  "click",
  async () => {
    const url =
      document.getElementById("projectUrl").value.trim();

    const key =
      document.getElementById("anonKey").value.trim();

    const message =
      document.getElementById("settingsMessage");

    if (!url || !key) {
      message.textContent =
        "Completa la URL y la clave pública.";
      return;
    }

    try {
      const parsedUrl = new URL(url);

      if (parsedUrl.protocol !== "https:") {
        throw new Error("La URL debe utilizar HTTPS.");
      }

      localStorage.setItem(
        CONFIG_KEY,
        JSON.stringify({
          url: parsedUrl.origin,
          key
        })
      );

      initializeSupabase();

      message.textContent =
        "Configuración guardada. Verificando sesión...";

      await checkSession();

      message.textContent =
        "Configuración aplicada correctamente.";

    } catch (error) {
      message.textContent = error.message;
    }
  }
);

// ==========================================
// INICIO
// ==========================================

navigate("dashboard");
checkSession();
