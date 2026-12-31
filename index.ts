import "jsr:@supabase/functions-js/edge-runtime.d.ts";

let cachedGeminiKey: string | null = null, cachedGeminiKeyAt = 0;
let cachedGroqKey: string | null = null, cachedGroqKeyAt = 0;
const KEY_CACHE_MS = 5 * 60 * 1000;
const DAILY_LIMIT = 100;
const MAX_KEYS = 5;
const GROQ_MODELS = new Set(["openai/gpt-oss-120b"]);
const corsHeaders = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Headers": "authorization, apikey, content-type, x-ai-hub-key",
  "Access-Control-Allow-Methods": "POST, OPTIONS",
  "Vary": "Origin",
};
function json(data: unknown, status = 200) {
  return new Response(JSON.stringify(data), { status, headers: { ...corsHeaders, "Content-Type": "application/json" } });
}
function getAdminKey(): string | null {
  const legacy = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY");
  const raw = Deno.env.get("SUPABASE_SECRET_KEYS");
  if (raw) { try { return JSON.parse(raw)?.default ?? legacy ?? null; } catch { return null; } }
  return legacy ?? null;
}
async function adminRequest(url: string, key: string, path: string, init: RequestInit = {}) {
  return await fetch(url + "/rest/v1/" + path, {
    ...init,
    headers: { apikey: key, Authorization: "Bearer " + key, "Content-Type": "application/json", ...(init.headers || {}) },
  });
}
async function sha256(value: string): Promise<string> {
  const digest = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(value));
  return [...new Uint8Array(digest)].map(x => x.toString(16).padStart(2, "0")).join("");
}
function randomApiKey(): string {
  const bytes = crypto.getRandomValues(new Uint8Array(32));
  return "aihub_sk_" + [...bytes].map(x => x.toString(16).padStart(2, "0")).join("");
}
async function authenticateUser(req: Request, supabaseUrl: string, adminKey: string) {
  const auth = req.headers.get("authorization") || "";
  if (!auth.startsWith("Bearer ")) return null;
  const response = await fetch(supabaseUrl + "/auth/v1/user", { headers: { apikey: adminKey, Authorization: auth } });
  if (!response.ok) return null;
  const user = await response.json();
  return typeof user?.id === "string" ? user : null;
}
async function readVaultSecret(supabaseUrl: string, adminKey: string, rpcName: string): Promise<string | null> {
  const controller = new AbortController(), timeout = setTimeout(() => controller.abort(), 5000);
  try {
    const response = await fetch(supabaseUrl + "/rest/v1/rpc/" + rpcName, {
      method: "POST", headers: { apikey: adminKey, Authorization: "Bearer " + adminKey, "Content-Type": "application/json" },
      body: "{}", signal: controller.signal,
    });
    if (!response.ok) { console.error("Vault HTTP:", rpcName, response.status); return null; }
    const value = await response.json();
    return typeof value === "string" && value ? value : null;
  } catch { console.error("Vault request failed:", rpcName); return null; }
  finally { clearTimeout(timeout); }
}
async function handleKeyManagement(body: any, req: Request, supabaseUrl: string, adminKey: string) {
  const user = await authenticateUser(req, supabaseUrl, adminKey);
  if (!user) return json({ success: false, error: "Inicia sesión para administrar tus API Keys." }, 401);
  const action = body?.action;
  if (action === "keys.list") {
    const r = await adminRequest(supabaseUrl, adminKey, "ai_hub_api_keys?select=id,name,key_prefix,created_at,last_used_at,revoked_at,quota_date,requests_today&user_id=eq." + encodeURIComponent(user.id) + "&order=created_at.desc");
    if (!r.ok) return json({ success: false, error: "No se pudieron cargar tus claves." }, 500);
    return json({ success: true, keys: await r.json(), daily_limit: DAILY_LIMIT, max_keys: MAX_KEYS });
  }
  if (action === "keys.create") {
    const name = typeof body.name === "string" ? body.name.trim().slice(0, 48) : "My API Key";
    if (!name) return json({ success: false, error: "Escribe un nombre para la clave." }, 400);
    const countResponse = await adminRequest(supabaseUrl, adminKey, "ai_hub_api_keys?select=id&user_id=eq." + encodeURIComponent(user.id) + "&revoked_at=is.null");
    if (!countResponse.ok) return json({ success: false, error: "No se pudo comprobar el límite de claves." }, 500);
    if ((await countResponse.json()).length >= MAX_KEYS) return json({ success: false, error: "Has alcanzado el máximo de 5 claves activas." }, 409);
    const rawKey = randomApiKey(), hash = await sha256(rawKey), prefix = rawKey.slice(0, 18);
    const insert = await adminRequest(supabaseUrl, adminKey, "ai_hub_api_keys", {
      method: "POST", headers: { Prefer: "return=minimal" },
      body: JSON.stringify({ user_id: user.id, name, key_prefix: prefix, key_hash: hash }),
    });
    if (!insert.ok) { console.error("API key insert failed:", insert.status); return json({ success: false, error: "No se pudo crear la clave." }, 500); }
    return json({ success: true, api_key: rawKey, prefix, name, daily_limit: DAILY_LIMIT });
  }
  if (action === "keys.revoke") {
    const id = body?.id;
    if (typeof id !== "string" || !/^[0-9a-f-]{36}$/i.test(id)) return json({ success: false, error: "Identificador inválido." }, 400);
    const r = await adminRequest(supabaseUrl, adminKey, "ai_hub_api_keys?id=eq." + encodeURIComponent(id) + "&user_id=eq." + encodeURIComponent(user.id) + "&revoked_at=is.null", {
      method: "PATCH", headers: { Prefer: "return=representation" }, body: JSON.stringify({ revoked_at: new Date().toISOString() }),
    });
    if (!r.ok) return json({ success: false, error: "No se pudo revocar la clave." }, 500);
    const rows = await r.json();
    return json({ success: true, revoked: rows.length > 0 });
  }
  return json({ success: false, error: "Acción no válida." }, 400);
}
async function authorizeApiKey(req: Request, supabaseUrl: string, adminKey: string) {
  const candidate = req.headers.get("x-ai-hub-key") || (req.headers.get("authorization") || "").replace(/^Bearer\s+/i, "");
  if (!candidate.startsWith("aihub_sk_")) return { ok: false as const, status: 401, error: "API Key ausente o inválida." };
  const hash = await sha256(candidate);
  const lookup = await adminRequest(supabaseUrl, adminKey, "ai_hub_api_keys?select=id,user_id,revoked_at,quota_date,requests_today&key_hash=eq." + hash + "&limit=1");
  if (!lookup.ok) return { ok: false as const, status: 500, error: "No se pudo validar la API Key." };
  const rows = await lookup.json();
  if (!rows.length || rows[0].revoked_at) return { ok: false as const, status: 401, error: "API Key inválida o revocada." };
  const consumed = await adminRequest(supabaseUrl, adminKey, "rpc/ai_hub_consume_api_key", { method: "POST", body: JSON.stringify({ p_key_hash: hash }) });
  if (!consumed.ok) return { ok: false as const, status: 500, error: "No se pudo comprobar la cuota de la API Key." };
  const result = await consumed.json(), quota = Array.isArray(result) ? result[0] : result;
  if (!quota?.allowed) return { ok: false as const, status: 429, error: "Esta API Key alcanzó su límite de 100 solicitudes diarias." };
  return { ok: true as const };
}
Deno.serve(async (req: Request) => {
  if (req.method === "OPTIONS") return new Response("ok", { headers: corsHeaders });
  if (req.method !== "POST") return json({ success: false, error: "Método no permitido" }, 405);
  try {
    const body = await req.json();
    const supabaseUrl = Deno.env.get("SUPABASE_URL"), adminKey = getAdminKey();
    if (!supabaseUrl || !adminKey) return json({ success: false, error: "Falta configuración interna de Supabase." }, 500);
    if (typeof body?.action === "string" && body.action.startsWith("keys.")) return await handleKeyManagement(body, req, supabaseUrl, adminKey);
    const message = body?.message, provider = body?.provider ?? "google", requestedModel = body?.model;
    if (typeof message !== "string" || !message.trim() || message.length > 20000) return json({ success: false, error: "Mensaje inválido" }, 400);
    if (provider !== "google" && provider !== "groq") return json({ success: false, error: "Proveedor no válido" }, 400);
    const authHeader = req.headers.get("authorization") || "";
    const apiKeyHeader = req.headers.get("x-ai-hub-key") || "";
    if (apiKeyHeader.startsWith("aihub_sk_") || authHeader.includes("aihub_sk_")) {
      const authorization = await authorizeApiKey(req, supabaseUrl, adminKey);
      if (!authorization.ok) return json({ success: false, error: authorization.error }, authorization.status);
    } else if (!await authenticateUser(req, supabaseUrl, adminKey)) {
      return json({ success: false, error: "Sesión o API Key no válida." }, 401);
    }
    const startedAt = Date.now();
    if (provider === "groq") {
      const model = typeof requestedModel === "string" && requestedModel ? requestedModel : "openai/gpt-oss-120b";
      if (!GROQ_MODELS.has(model)) return json({ success: false, error: "Modelo Groq no permitido" }, 400);
      let apiKey = cachedGroqKey;
      if (!apiKey || Date.now() - cachedGroqKeyAt > KEY_CACHE_MS) {
        apiKey = await readVaultSecret(supabaseUrl, adminKey, "ai_hub_get_groq_key");
        if (!apiKey) return json({ success: false, error: "No se pudo recuperar la credencial de Groq desde Vault" }, 503);
        cachedGroqKey = apiKey; cachedGroqKeyAt = Date.now();
      }
      const controller = new AbortController(), timeout = setTimeout(() => controller.abort(), 45000);
      let providerResponse: Response;
      try {
        providerResponse = await fetch("https://api.groq.com/openai/v1/chat/completions", {
          method: "POST", headers: { Authorization: "Bearer " + apiKey, "Content-Type": "application/json" },
          body: JSON.stringify({ model, messages: [{ role: "user", content: message.trim() }], max_tokens: 1024, temperature: 0.2, stream: false }), signal: controller.signal,
        });
      } catch {
        clearTimeout(timeout); console.error("Groq transport failure:", model);
        return json({ success: false, error: "Groq está tardando demasiado o no está disponible.", provider_status: 504 }, 502);
      }
      clearTimeout(timeout);
      if (!providerResponse.ok) {
        console.error("Groq API error:", model, providerResponse.status);
        return json({ success: false, error: providerResponse.status === 429 ? "Groq alcanzó temporalmente su límite de solicitudes." : "Groq no pudo completar la solicitud.", provider_status: providerResponse.status }, 502);
      }
      const result = await providerResponse.json(), responseText = result?.choices?.[0]?.message?.content;
      if (typeof responseText !== "string" || !responseText.trim()) return json({ success: false, error: "Groq devolvió una respuesta vacía" }, 502);
      console.log("AI HUB completed:", "groq", model, "in ms:", Date.now() - startedAt);
      return json({ success: true, provider: "groq", model, response: responseText });
    }
    let geminiKey = cachedGeminiKey;
    if (!geminiKey || Date.now() - cachedGeminiKeyAt > KEY_CACHE_MS) {
      geminiKey = await readVaultSecret(supabaseUrl, adminKey, "ai_hub_get_gemini_key");
      if (!geminiKey) return json({ success: false, error: "No se pudo recuperar la credencial de Gemini" }, 503);
      cachedGeminiKey = geminiKey; cachedGeminiKeyAt = Date.now();
    }
    const models = [
      { name: "gemini-3.5-flash-lite", thinkingLevel: "MINIMAL" },
      { name: "gemini-3.8-flash", thinkingLevel: "LOW" },
    ];
    let successfulResult: any = null, selectedModel = "", lastProviderStatus = 0;
    for (const model of models) {
      const controller = new AbortController(), timeout = setTimeout(() => controller.abort(), 12000);
      let providerResponse: Response;
      try {
        providerResponse = await fetch("https://generativelanguage.googleapis.com/v1beta/models/" + model.name + ":generateContent", {
          method: "POST", headers: { "Content-Type": "application/json", "x-goog-api-key": geminiKey },
          body: JSON.stringify({ contents: [{ role: "user", parts: [{ text: message.trim() }] }], generationConfig: { thinkingConfig: { thinkingLevel: model.thinkingLevel }, maxOutputTokens: 1024 } }),
          signal: controller.signal,
        });
      } catch { lastProviderStatus = 504; clearTimeout(timeout); continue; }
      clearTimeout(timeout);
      if (providerResponse.ok) { successfulResult = await providerResponse.json(); selectedModel = model.name; break; }
      lastProviderStatus = providerResponse.status;
      if (![408, 429, 500, 502, 503, 504].includes(providerResponse.status)) break;
    }
    if (!successfulResult) return json({ success: false, error: "El servicio de IA no está disponible temporalmente.", provider_status: lastProviderStatus || 502 }, 502);
    const responseText = successfulResult?.candidates?.[0]?.content?.parts?.map((part: { text?: string }) => part.text ?? "").join("") ?? "";
    if (!responseText) return json({ success: false, error: "Gemini devolvió una respuesta vacía" }, 502);
    console.log("AI HUB completed:", "google", selectedModel, "in ms:", Date.now() - startedAt);
    return json({ success: true, provider: "google", model: selectedModel, response: responseText });
  } catch (error) {
    console.error("AI HUB internal error:", error instanceof Error ? error.message : "unknown");
    return json({ success: false, error: "No se pudo completar la solicitud" }, 500);
  }
});
