import "jsr:@supabase/functions-js/edge-runtime.d.ts";

const corsHeaders = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Headers": "authorization, x-client-info, apikey, content-type",
};

// Price IDs — live in Stripe (BRL, recurring monthly). Amounts checked in
// Stripe on 2026-12-09: kits R$149/month, bundle R$499/month.
// Env secrets take priority; hardcoded IDs are the fallback.
const KIT_PRICE_DEFAULTS: Record<string, string> = {
  kit1:   "price_1TafZv3ZopExAYorc9oKjs8c",   // R$149/mo — Atendente 24h
  kit2:   "price_1TafaA3ZopExAYoruX85gX5Z",   // R$149/mo — Follow-up de Leads
  kit3:   "price_1TafaN3ZopExAYorlTdfy4aJ",   // R$149/mo — Agendamento Anti-No-Show
  kit4:   "price_1Tafaa3ZopExAYornmIJhp1C",   // R$149/mo — Cobrança Amigável
  kit5:   "price_1Tafao3ZopExAYorfYjqKLVu",   // R$149/mo — Presença Social
  bundle: "price_1Tafb43ZopExAYoriJ0BaK0U",   // R$499/mo — Pacote Completo
};
const KIT_PRICE_SECRETS: Record<string, string> = {
  kit1: "STRIPE_KIT1_PRICE", kit2: "STRIPE_KIT2_PRICE",
  kit3: "STRIPE_KIT3_PRICE", kit4: "STRIPE_KIT4_PRICE",
  kit5: "STRIPE_KIT5_PRICE", bundle: "STRIPE_BUNDLE_PRICE",
};

const KIT_LABELS: Record<string, string> = {
  kit1:   "Kit Atendente 24h",
  kit2:   "Kit Follow-up de Leads",
  kit3:   "Kit Agendamento Anti-No-Show",
  kit4:   "Kit Cobrança Amigável",
  kit5:   "Kit Presença Social",
  bundle: "Pacote Completo — 5 Kits",
};

// Flatten nested objects/arrays into Stripe's form encoding:
// { subscription_data: { metadata: { kit: "kit2" } } } -> "subscription_data[metadata][kit]=kit2"
function flattenParams(obj: Record<string, unknown>, prefix = ""): Record<string, string> {
  const out: Record<string, string> = {};
  for (const [key, value] of Object.entries(obj)) {
    if (value === undefined || value === null) continue;
    const fullKey = prefix ? `${prefix}[${key}]` : key;
    if (Array.isArray(value)) {
      value.forEach((item, i) => {
        if (item !== null && typeof item === "object") {
          Object.assign(out, flattenParams(item as Record<string, unknown>, `${fullKey}[${i}]`));
        } else {
          out[`${fullKey}[${i}]`] = String(item);
        }
      });
    } else if (typeof value === "object") {
      Object.assign(out, flattenParams(value as Record<string, unknown>, fullKey));
    } else {
      out[fullKey] = String(value);
    }
  }
  return out;
}

function json(data: unknown, status = 200) {
  return new Response(JSON.stringify(data), {
    status,
    headers: { ...corsHeaders, "Content-Type": "application/json" },
  });
}

Deno.serve(async (req: Request) => {
  if (req.method === "OPTIONS") return new Response("ok", { headers: corsHeaders });

  try {
    const body = await req.json();
    const kit: string = (body.kit || "").toLowerCase().trim();
    const email: string = (body.email || "").trim();
    const successUrl: string = body.success_url || `https://www.mapeiabrasil.com/kits/obrigado.html?kit=${kit}`;
    const cancelUrl: string = body.cancel_url || `https://www.mapeiabrasil.com/kits/`;

    if (!KIT_PRICE_SECRETS[kit]) {
      return json({ ok: false, error: "invalid_kit", valid: Object.keys(KIT_PRICE_SECRETS) }, 400);
    }

    const stripeKey = Deno.env.get("STRIPE_SECRET_KEY");
    if (!stripeKey) return json({ ok: false, error: "stripe_not_configured" }, 500);

    const priceId = Deno.env.get(KIT_PRICE_SECRETS[kit]) || KIT_PRICE_DEFAULTS[kit];
    if (!priceId) {
      return json({ ok: false, error: "kit_price_not_configured" }, 500);
    }

    const sep = successUrl.includes("?") ? "&" : "?";
    const sessionPayload: Record<string, unknown> = {
      mode: "subscription",
      line_items: [{ price: priceId, quantity: 1 }],
      success_url: `${successUrl}${sep}session_id={CHECKOUT_SESSION_ID}`,
      cancel_url: cancelUrl,
      // subscription_data carries metadata for recurring payments
      subscription_data: {
        metadata: { kit, kit_label: KIT_LABELS[kit], plan: `kit_${kit}` },
      },
      metadata: { kit, kit_label: KIT_LABELS[kit], plan: `kit_${kit}` },
    };

    if (email) {
      sessionPayload.customer_email = email;
    }

    const stripeRes = await fetch("https://api.stripe.com/v1/checkout/sessions", {
      method: "POST",
      headers: {
        Authorization: `Bearer ${stripeKey}`,
        "Content-Type": "application/x-www-form-urlencoded",
      },
      // Encode nested objects in Stripe's bracket notation. The previous
      // hand-rolled encoder sent `subscription_data=[object Object]`, which
      // Stripe rejects with "Invalid object" — every kit checkout failed.
      body: new URLSearchParams(flattenParams(sessionPayload)).toString(),
    });

    const session = await stripeRes.json();
    if (!stripeRes.ok) {
      console.error("Stripe error:", session);
      return json({ ok: false, error: "stripe_error" }, 500);
    }

    return json({ ok: true, url: session.url, session_id: session.id });
  } catch (err) {
    console.error("create-kit-checkout error:", err);
    return json({ ok: false, error: "internal_error" }, 500);
  }
});
