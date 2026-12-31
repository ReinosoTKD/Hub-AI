import "jsr:@supabase/functions-js/edge-runtime.d.ts";

let cachedGeminiKey: string | null = null;
let cachedGeminiKeyAt = 0;
let cachedNvidiaKey: string | null = null;
let cachedNvidiaKeyAt = 0;
const KEY_CACHE_MS = 5 * 60 * 1000;
const NVIDIA_MODELS = new Set([
  "z-ai/glm-5.3-flash",
  "minimaxai/minimax-m3.1-flash",
]);

const corsHeaders = {
  "Access-Control-Allow-Origin": "https://reinosotkd.github.io",
  "Access-Control-Allow-Headers": "authorization, apikey, content-type",
  "Access-Control-Allow-Methods": "POST, OPTIONS",
  "Vary": "Origin",
};

function json(data: unknown, status = 200) {
  return new Response(JSON.stringify(data), {
    status,
    headers: { ...corsHeaders, "Content-Type": "application/json" },
  });
}

async function readVaultSecret(
  supabaseUrl: string,
  supabaseSecretKey: string,
  rpcName: string,
): Promise<string | null> {
  const controller = new AbortController();
  const timeout = setTimeout(() => controller.abort(), 5000);
  try {
    const response = await fetch(`${supabaseUrl}/rest/v1/rpc/${rpcName}`, {
      method: "POST",
      headers: {
        apikey: supabaseSecretKey,
        "Content-Type": "application/json",
      },
      body: "{}",
      signal: controller.signal,
    });
    if (!response.ok) {
      console.error("Vault HTTP:", rpcName, response.status);
      return null;
    }
    const value = await response.json();
    return typeof value === "string" && value ? value : null;
  } catch {
    console.error("Vault request failed or timed out:", rpcName);
    return null;
  } finally {
    clearTimeout(timeout);
  }
}

Deno.serve(async (req: Request) => {
  const origin = req.headers.get("origin");
  if (origin && origin !== "https://reinosotkd.github.io") {
    return new Response("Origin not allowed", { status: 403 });
  }
  if (req.method === "OPTIONS") {
    return new Response("ok", { headers: corsHeaders });
  }
  if (req.method !== "POST") {
    return json({ success: false, error: "Método no permitido" }, 405);
  }

  try {
    const body = await req.json();
    const message = body?.message;
    const provider = body?.provider ?? "google";
    const requestedModel = body?.model;

    if (typeof message !== "string" || !message.trim() || message.length > 20000) {
      return json({ success: false, error: "Mensaje inválido" }, 400);
    }
    if (provider !== "google" && provider !== "nvidia") {
      return json({ success: false, error: "Proveedor no válido" }, 400);
    }

    const supabaseUrl = Deno.env.get("SUPABASE_URL");
    const secretKeysRaw = Deno.env.get("SUPABASE_SECRET_KEYS");
    const legacyServiceKey = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY");
    let supabaseSecretKey = legacyServiceKey;

    if (secretKeysRaw) {
      try {
        const secretKeys = JSON.parse(secretKeysRaw);
        supabaseSecretKey = secretKeys?.default ?? legacyServiceKey;
      } catch {
        return json({ success: false, error: "Configuración interna inválida" }, 500);
      }
    }
    if (!supabaseUrl || !supabaseSecretKey) {
      return json({ success: false, error: "Falta configuración interna de Supabase" }, 500);
    }

    const startedAt = Date.now();

    if (provider === "nvidia") {
      const model = typeof requestedModel === "string" && requestedModel
        ? requestedModel
        : "z-ai/glm-5.3-flash";
      if (!NVIDIA_MODELS.has(model)) {
        return json({ success: false, error: "Modelo NVIDIA no permitido" }, 400);
      }

      let apiKey = cachedNvidiaKey;
      if (!apiKey || Date.now() - cachedNvidiaKeyAt > KEY_CACHE_MS) {
        apiKey = await readVaultSecret(
          supabaseUrl,
          supabaseSecretKey,
          "ai_hub_get_nvidia_key",
        );
        if (!apiKey) {
          return json({
            success: false,
            error: "No se pudo recuperar la credencial de NVIDIA desde Vault",
          }, 503);
        }
        cachedNvidiaKey = apiKey;
        cachedNvidiaKeyAt = Date.now();
      }

      const controller = new AbortController();
      const timeout = setTimeout(() => controller.abort(), 60000);
      let providerResponse: Response;
      try {
        providerResponse = await fetch(
          "https://integrate.api.nvidia.com/v1/chat/completions",
          {
            method: "POST",
            headers: {
              "Authorization": `Bearer ${apiKey}`,
              "Content-Type": "application/json",
              "Accept": "application/json",
            },
            body: JSON.stringify({
              model,
              messages: [{ role: "user", content: message.trim() }],
              max_tokens: 512,
              temperature: 0.2,
              stream: false,
            }),
            signal: controller.signal,
          },
        );
      } catch (error) {
        clearTimeout(timeout);
        console.error("NVIDIA transport failure:", model, error instanceof Error ? error.name : "UnknownError", error instanceof Error ? error.message : "unknown");
        return json({
          success: false,
          error: "NVIDIA está tardando demasiado o no está disponible. Inténtalo nuevamente.",
          provider_status: 504,
        }, 502);
      }
      clearTimeout(timeout);

      if (!providerResponse.ok) {
        console.error("NVIDIA API error:", model, providerResponse.status);
        return json({
          success: false,
          error: providerResponse.status === 401 || providerResponse.status === 403
            ? "NVIDIA rechazó la credencial o sus permisos."
            : providerResponse.status === 429
            ? "NVIDIA alcanzó temporalmente su límite de solicitudes."
            : "NVIDIA no pudo completar la solicitud.",
          provider_status: providerResponse.status,
        }, 502);
      }

      const result = await providerResponse.json();
      const responseText = result?.choices?.[0]?.message?.content;
      if (typeof responseText !== "string" || !responseText.trim()) {
        return json({ success: false, error: "NVIDIA devolvió una respuesta vacía" }, 502);
      }

      console.log("AI HUB completed:", "nvidia", model, "in ms:", Date.now() - startedAt);
      return json({
        success: true,
        provider: "nvidia",
        model,
        response: responseText,
      });
    }

    // Gemini conserva su modelo principal y fallback actuales.
    let geminiKey = cachedGeminiKey;
    if (!geminiKey || Date.now() - cachedGeminiKeyAt > KEY_CACHE_MS) {
      geminiKey = await readVaultSecret(
        supabaseUrl,
        supabaseSecretKey,
        "ai_hub_get_gemini_key",
      );
      if (!geminiKey) {
        return json({ success: false, error: "No se pudo recuperar la credencial de Gemini" }, 503);
      }
      cachedGeminiKey = geminiKey;
      cachedGeminiKeyAt = Date.now();
    }

    const models = [
      { name: "gemini-3.5-flash-lite", thinkingLevel: "MINIMAL" },
      { name: "gemini-3.8-flash", thinkingLevel: "LOW" },
    ];
    let successfulResult: any = null;
    let selectedModel = "";
    let lastProviderStatus = 0;

    for (const model of models) {
      const controller = new AbortController();
      const timeout = setTimeout(() => controller.abort(), 12000);
      let providerResponse: Response;
      try {
        providerResponse = await fetch(
          `https://generativelanguage.googleapis.com/v1beta/models/${model.name}:generateContent`,
          {
            method: "POST",
            headers: {
              "Content-Type": "application/json",
              "x-goog-api-key": geminiKey,
            },
            body: JSON.stringify({
              contents: [{ role: "user", parts: [{ text: message.trim() }] }],
              generationConfig: {
                thinkingConfig: { thinkingLevel: model.thinkingLevel },
                maxOutputTokens: 1024,
              },
            }),
            signal: controller.signal,
          },
        );
      } catch {
        console.error("Gemini request timed out or network failed:", model.name);
        lastProviderStatus = 504;
        clearTimeout(timeout);
        continue;
      }
      clearTimeout(timeout);

      if (providerResponse.ok) {
        successfulResult = await providerResponse.json();
        selectedModel = model.name;
        break;
      }
      lastProviderStatus = providerResponse.status;
      console.error("Gemini API error:", model.name, providerResponse.status);
      if (![408, 429, 500, 502, 503, 504].includes(providerResponse.status)) break;
    }

    if (!successfulResult) {
      console.error("AI HUB provider attempts exhausted in ms:", Date.now() - startedAt);
      return json({
        success: false,
        error: "El servicio de IA está tardando demasiado o no está disponible. Inténtalo nuevamente.",
        provider_status: lastProviderStatus || 502,
      }, 502);
    }

    const responseText = successfulResult?.candidates?.[0]?.content?.parts
      ?.map((part: { text?: string }) => part.text ?? "")
      .join("") ?? "";
    if (!responseText) {
      return json({ success: false, error: "Gemini devolvió una respuesta vacía" }, 502);
    }

    console.log("AI HUB completed:", "google", selectedModel, "in ms:", Date.now() - startedAt);
    return json({
      success: true,
      provider: "google",
      model: selectedModel,
      response: responseText,
    });
  } catch (error) {
    console.error(
      "AI HUB internal error:",
      error instanceof Error ? error.message : "unknown",
    );
    return json({ success: false, error: "No se pudo completar la solicitud" }, 500);
  }
});
