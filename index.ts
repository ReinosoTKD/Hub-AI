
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

    // Solicitud al modelo de Google Gemini
    const geminiResponse = await fetch(
      "https://generativelanguage.googleapis.com/v1beta/models/gemini-3.8-flash:generateContent",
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

    if (!geminiResponse.ok) {
      const providerError = await geminiResponse.text();

      // Registrar el error sin revelar la API Key
      console.error(
        "Gemini API error:",
        geminiResponse.status,
        providerError.slice(0, 1500),
      );

      return json({
        success: false,
        error: "Google Gemini no pudo procesar la solicitud",
        provider_status: geminiResponse.status,
      }, 502);
    }

    const result = await geminiResponse.json();

    const responseText = result?.candidates?.[0]?.content?.parts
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
      model: "gemini-3.8-flash",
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
