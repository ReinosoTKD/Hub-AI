
import "jsr:@supabase/functions-js/edge-runtime.d.ts";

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

    // Recuperar API Key desde Supabase Vault
    const vaultResponse = await fetch(
      `${supabaseUrl}/rest/v1/rpc/ai_hub_get_gemini_key`,
      {
        method: "POST",
        headers: {
          apikey: supabaseSecretKey,
          "Content-Type": "application/json",
        },
        body: "{}",
      },
    );

    if (!vaultResponse.ok) {
      console.error("Vault HTTP:", vaultResponse.status);

      return json({
        success: false,
        error: "No se pudo recuperar la credencial",
      }, 500);
    }

    const geminiKey = await vaultResponse.json();

    if (typeof geminiKey !== "string" || !geminiKey) {
      return json({
        success: false,
        error: "Credencial de Gemini no configurada",
      }, 500);
    }

    // Modelos estables verificados en la documentación oficial de Gemini.
    // Reintentos breves para fallos transitorios y fallback a Flash-Lite.
    const models = ["gemini-3.8-flash", "gemini-3.5-flash-lite"];
    const retryableStatuses = new Set([429, 500, 502, 503, 504]);
    let successfulResult: any = null;
    let selectedModel = "";
    let lastProviderStatus = 0;

    for (const model of models) {
      for (let attempt = 0; attempt < 2; attempt++) {
        let providerResponse: Response;

        try {
          providerResponse = await fetch(
            `https://generativelanguage.googleapis.com/v1beta/models/${model}:generateContent`,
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
              }),
            },
          );
        } catch (networkError) {
          console.error("Gemini network error:", model, attempt + 1);
          lastProviderStatus = 0;
          if (attempt === 0) {
            await new Promise((resolve) => setTimeout(resolve, 500));
            continue;
          }
          break;
        }

        if (providerResponse.ok) {
          successfulResult = await providerResponse.json();
          selectedModel = model;
          break;
        }

        lastProviderStatus = providerResponse.status;
        console.error("Gemini API error:", model, providerResponse.status);

        if (!retryableStatuses.has(providerResponse.status)) {
          // Los errores permanentes no se repiten ni se ocultan con fallback.
          break;
        }

        if (attempt === 0) {
          await new Promise((resolve) => setTimeout(resolve, 700));
        }
      }

      if (successfulResult) break;
    }

    if (!successfulResult) {
      return json({
        success: false,
        error: "Google Gemini no está disponible temporalmente. Inténtalo de nuevo.",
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
