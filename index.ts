
import "jsr:@supabase/functions-js/edge-runtime.d.ts";

let cachedGeminiKey: string | null = null;
let cachedGeminiKeyAt = 0;
const GEMINI_KEY_CACHE_MS = 5 * 60 * 1000;

const corsHeaders = {
  "Access-Control-Allow-Origin": "https://reinosotkd.github.io",
  "Access-Control-Allow-Headers": "authorization, apikey, content-type",
  "Access-Control-Allow-Methods": "POST, OPTIONS",
  "Vary": "Origin",
};

function json(data: unknown, status = 200) {
  return new Response(JSON.stringify(data), {
    status,
    headers: {
      ...corsHeaders,
      "Content-Type": "application/json",
    },
  });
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

    if (
      typeof message !== "string" ||
      !message.trim() ||
      message.length > 20000
    ) {
      return json({
        success: false,
        error: "Mensaje inválido",
      }, 400);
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
        return json({
          success: false,
          error: "Configuración interna inválida",
        }, 500);
      }
    }

    if (!supabaseUrl || !supabaseSecretKey) {
      return json({
        success: false,
        error: "Falta configuración interna de Supabase",
      }, 500);
    }

    // Reutilizar la clave de Vault durante 5 minutos en instancias calientes.
    // La clave nunca sale de esta función ni se envía al navegador.
    let geminiKey = cachedGeminiKey;
    if (!geminiKey || Date.now() - cachedGeminiKeyAt > GEMINI_KEY_CACHE_MS) {
      const vaultController = new AbortController();
      const vaultTimeout = setTimeout(() => vaultController.abort(), 5000);
      let vaultResponse: Response;
      try {
        vaultResponse = await fetch(
          `${supabaseUrl}/rest/v1/rpc/ai_hub_get_gemini_key`,
          {
            method: "POST",
            headers: {
              apikey: supabaseSecretKey,
              "Content-Type": "application/json",
            },
            body: "{}",
            signal: vaultController.signal,
          },
        );
      } catch {
        console.error("Vault request failed or timed out");
        return json({ success: false, error: "No se pudo recuperar la credencial" }, 503);
      } finally {
        clearTimeout(vaultTimeout);
      }

      if (!vaultResponse.ok) {
        console.error("Vault HTTP:", vaultResponse.status);
        return json({ success: false, error: "No se pudo recuperar la credencial" }, 503);
      }

      const vaultValue = await vaultResponse.json();
      if (typeof vaultValue !== "string" || !vaultValue) {
        return json({ success: false, error: "Credencial de Gemini no configurada" }, 500);
      }
      geminiKey = vaultValue;
      cachedGeminiKey = vaultValue;
      cachedGeminiKeyAt = Date.now();
    }

    // Flash-Lite es el modelo principal para minimizar latencia.
    // Solo se hace un intento por modelo; no encadenamos reintentos lentos.
    const models = [
      { name: "gemini-3.5-flash-lite", thinkingLevel: "MINIMAL" },
      { name: "gemini-3.8-flash", thinkingLevel: "LOW" },
    ];
    const startedAt = Date.now();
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
              contents: [
                {
                  role: "user",
                  parts: [{ text: message.trim() }],
                },
              ],
              generationConfig: {
                thinkingConfig: {
                  thinkingLevel: model.thinkingLevel,
                },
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
        // El fallback se intenta inmediatamente, sin pausa ni segundo retry.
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

      // Fallback solo para saturación, límites o fallos temporales del proveedor.
      if (![408, 429, 500, 502, 503, 504].includes(providerResponse.status)) {
        break;
      }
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
      return json({
        success: false,
        error: "Gemini devolvió una respuesta vacía",
      }, 502);
    }

    console.log("AI HUB completed:", selectedModel, "in ms:", Date.now() - startedAt);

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

    return json({
      success: false,
      error: "No se pudo completar la solicitud",
    }, 500);
  }
});
