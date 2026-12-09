import "jsr:@supabase/functions-js/edge-runtime.d.ts";
import { createClient } from "npm:@supabase/supabase-js@2";

const corsHeaders = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Methods": "GET, POST, PUT, DELETE, OPTIONS",
  "Access-Control-Allow-Headers": "Content-Type, Authorization, X-Client-Info, Apikey",
};

async function verifyStripeSignature(
  payload: string,
  sigHeader: string,
  secret: string,
): Promise<boolean> {
  try {
    const parts = sigHeader.split(",").reduce((acc: Record<string, string>, part) => {
      const [k, v] = part.split("=");
      acc[k] = v;
      return acc;
    }, {});
    const timestamp = parts["t"];
    const signature = parts["v1"];
    if (!timestamp || !signature) return false;

    const signedPayload = `${timestamp}.${payload}`;
    const key = await crypto.subtle.importKey(
      "raw",
      new TextEncoder().encode(secret),
      { name: "HMAC", hash: "SHA-256" },
      false,
      ["sign"],
    );
    const sig = await crypto.subtle.sign("HMAC", key, new TextEncoder().encode(signedPayload));
    const expected = Array.from(new Uint8Array(sig))
      .map((b) => b.toString(16).padStart(2, "0"))
      .join("");
    return expected === signature;
  } catch {
    return false;
  }
}

Deno.serve(async (req: Request) => {
  if (req.method === "OPTIONS") {
    return new Response(null, { status: 200, headers: corsHeaders });
  }

  try {
    const STRIPE_WEBHOOK_SECRET = Deno.env.get("STRIPE_WEBHOOK_SECRET") ?? "";
    const SUPABASE_URL = Deno.env.get("SUPABASE_URL") ?? "";
    const SUPABASE_SERVICE_ROLE_KEY = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY") ?? "";
    const SUPABASE_ANON_KEY = Deno.env.get("SUPABASE_ANON_KEY") ?? "";

    const payload = await req.text();
    const sigHeader = req.headers.get("stripe-signature") ?? "";

    if (STRIPE_WEBHOOK_SECRET) {
      const valid = await verifyStripeSignature(payload, sigHeader, STRIPE_WEBHOOK_SECRET);
      if (!valid) {
        return new Response(JSON.stringify({ error: "invalid_signature" }), {
          status: 401,
          headers: { ...corsHeaders, "Content-Type": "application/json" },
        });
      }
    }

    const event = JSON.parse(payload);
    const supabase = createClient(SUPABASE_URL, SUPABASE_SERVICE_ROLE_KEY);

    // `completed` fires when the customer finishes checkout; for asynchronous
    // methods (boleto, Pix) the money may not have arrived yet. Those sessions
    // are recorded as `incomplete` and unlocked only when Stripe later sends
    // `checkout.session.async_payment_succeeded`.
    if (
      event.type === "checkout.session.completed" ||
      event.type === "checkout.session.async_payment_succeeded"
    ) {
      const session = event.data.object;
      const paymentOk =
        session.payment_status === "paid" ||
        session.payment_status === "no_payment_required";
      const customerEmail: string = session.customer_details?.email || session.customer_email || "";
      const customerId: string = session.customer || "";
      const subscriptionId: string | null = session.subscription || null;
      const sessionId: string = session.id || "";
      const plan: string = session.metadata?.plan || (subscriptionId ? "subscription" : "premium");
      const diagId: string | null = session.metadata?.diag_id || null;
      const kitId: string | null = session.metadata?.kit || null;

      // Kit subscriptions: log with stripe_subscription_id so lifecycle events can match
      if (kitId) {
        const { error: kitSubErr } = await supabase.from("subscriptions").upsert(
          {
            email: customerEmail,
            stripe_customer_id: customerId,
            stripe_session_id: sessionId,
            stripe_subscription_id: subscriptionId,
            plan,
            status: paymentOk ? "active" : "incomplete",
          },
          { onConflict: "stripe_session_id" },
        );
        // Fail loudly so Stripe retries instead of silently dropping the sale
        if (kitSubErr) {
          console.error("[stripe-webhook] kit subscription upsert failed:", kitSubErr);
          return new Response(JSON.stringify({ error: "db_write_failed", detail: kitSubErr.message }), {
            status: 500, headers: { ...corsHeaders, "Content-Type": "application/json" },
          });
        }

        if (!paymentOk) {
          console.log(`[webhook] kit checkout awaiting async payment: ${plan}`);
          return new Response(JSON.stringify({ ok: true, kit: kitId, pending: true }), { status: 200 });
        }

        // Send kit purchase confirmation email via Resend
        const KIT_INFO: Record<string, { name: string; url: string; emoji: string }> = {
          kit1:   { name: "Atendente 24h no WhatsApp",     url: "https://mapeiabrasil.com/kits/kit-atendente.html",  emoji: "🤖" },
          kit2:   { name: "Follow-up Automático de Leads", url: "https://mapeiabrasil.com/kits/kit-followup.html",   emoji: "💬" },
          kit3:   { name: "Agendamento Anti-No-Show",      url: "https://mapeiabrasil.com/kits/kit-agendamento.html",emoji: "📅" },
          kit4:   { name: "Cobrança Amigável Automática",  url: "https://mapeiabrasil.com/kits/kit-cobranca.html",   emoji: "💰" },
          kit5:   { name: "Presença Social Automática",    url: "https://mapeiabrasil.com/kits/kit-presenca.html",   emoji: "📱" },
          bundle: { name: "Pacote Completo — 5 Kits",      url: "https://mapeiabrasil.com/kits/",                    emoji: "⚡" },
        };
        const kit = KIT_INFO[kitId] ?? { name: plan, url: "https://mapeiabrasil.com/kits/", emoji: "📦" };
        const resendKey = Deno.env.get("RESEND_API_KEY");
        if (resendKey && customerEmail) {
          const html = `<!DOCTYPE html>
<html lang="pt-BR">
<head><meta charset="UTF-8"><meta name="viewport" content="width=device-width,initial-scale=1"></head>
<body style="margin:0;padding:0;background:#f5f5f7;font-family:'Helvetica Neue',Arial,sans-serif;">
  <div style="max-width:560px;margin:40px auto;background:#ffffff;border-radius:16px;overflow:hidden;box-shadow:0 4px 24px rgba(0,0,0,.08);">
    <div style="background:linear-gradient(135deg,#0077cc,#0a8a7a);padding:36px 40px;text-align:center;">
      <div style="font-size:48px;margin-bottom:12px;">${kit.emoji}</div>
      <h1 style="color:#ffffff;font-size:22px;font-weight:700;margin:0;">Assinatura confirmada!</h1>
      <p style="color:rgba(255,255,255,.85);font-size:15px;margin:8px 0 0;">Bem-vindo ao ${kit.name}</p>
    </div>
    <div style="padding:36px 40px;">
      <p style="font-size:15px;color:#1d1d1f;line-height:1.6;margin:0 0 24px;">
        Sua assinatura está ativa. Você tem acesso ao blueprint, à planilha de configuração e ao <strong>Copiloto de Implementação</strong> no painel — o AI agent que vai te guiar passo a passo na instalação.
      </p>
      <div style="background:#f0f7ff;border:1px solid rgba(0,119,204,.2);border-radius:12px;padding:20px 24px;margin-bottom:24px;">
        <div style="font-size:12px;font-weight:700;text-transform:uppercase;letter-spacing:.08em;color:#0077cc;margin-bottom:12px;">Próximos passos</div>
        <div style="display:flex;flex-direction:column;gap:10px;">
          <div style="font-size:14px;color:#1d1d1f;padding-left:20px;position:relative;"><span style="position:absolute;left:0;color:#0a8a7a;font-weight:700;">1.</span> Acesse a página do kit e baixe o blueprint</div>
          <div style="font-size:14px;color:#1d1d1f;padding-left:20px;position:relative;"><span style="position:absolute;left:0;color:#0a8a7a;font-weight:700;">2.</span> Importe o blueprint no Make.com</div>
          <div style="font-size:14px;color:#1d1d1f;padding-left:20px;position:relative;"><span style="position:absolute;left:0;color:#0a8a7a;font-weight:700;">3.</span> Abra o Copiloto no painel e diga "quero instalar o ${kit.name}"</div>
        </div>
      </div>
      <div style="text-align:center;margin-bottom:24px;">
        <a href="${kit.url}" style="display:inline-block;background:#0077cc;color:#ffffff;padding:14px 32px;border-radius:980px;font-size:15px;font-weight:700;text-decoration:none;">Acessar meu kit →</a>
      </div>
      <div style="text-align:center;margin-bottom:8px;">
        <a href="https://mapeiabrasil.com/painel.html" style="font-size:13px;color:#0077cc;text-decoration:none;font-weight:600;">Abrir painel com Copiloto</a>
      </div>
      <hr style="border:none;border-top:1px solid #e8e8ed;margin:24px 0;">
      <p style="font-size:12px;color:#86868b;text-align:center;line-height:1.6;margin:0;">
        MapeIA Brasil · <a href="https://mapeiabrasil.com" style="color:#86868b;">mapeiabrasil.com</a><br>
        Dúvidas? Responda este e-mail ou acesse o Copiloto no painel.
      </p>
    </div>
  </div>
</body>
</html>`;

          await fetch("https://api.resend.com/emails", {
            method: "POST",
            headers: { "Authorization": `Bearer ${resendKey}`, "Content-Type": "application/json" },
            body: JSON.stringify({
              from: "MapeIA Brasil <noreply@mapeiabrasil.com>",
              to: [customerEmail],
              subject: `${kit.emoji} Kit confirmado — ${kit.name}`,
              html,
            }),
          }).catch(err => console.error("[webhook] kit email error:", err));
        }

        console.log(`[webhook] kit subscription created: ${plan} for ${customerEmail}`);
        return new Response(JSON.stringify({ ok: true, kit: kitId }), { status: 200 });
      }

      // Upsert subscription record
      const { error: subErr } = await supabase.from("subscriptions").upsert(
        {
          email: customerEmail,
          stripe_customer_id: customerId,
          stripe_subscription_id: subscriptionId,
          stripe_session_id: sessionId,
          plan,
          status: paymentOk ? "active" : "incomplete",
          current_period_end: null,
        },
        { onConflict: "stripe_session_id" },
      );
      // Fail loudly so Stripe retries instead of silently dropping the sale
      if (subErr) {
        console.error("[stripe-webhook] subscription upsert failed:", subErr);
        return new Response(JSON.stringify({ error: "db_write_failed", detail: subErr.message }), {
          status: 500, headers: { ...corsHeaders, "Content-Type": "application/json" },
        });
      }

      if (!paymentOk) {
        // Wait for checkout.session.async_payment_succeeded before unlocking.
        return new Response(JSON.stringify({ received: true, pending: true }), {
          status: 200,
          headers: { ...corsHeaders, "Content-Type": "application/json" },
        });
      }

      // Locate the diagnostic row for this payment. Priority:
      // 1. Match by stripe_session_id (linked by verify-premium or a prior webhook)
      // 2. Match by diag_id from Stripe metadata
      // 3. Match the most recent diagnostic row for this email created in the
      //    last 24h (avoids unlocking stale free reports from months ago)
      let matchedRow: { id: string } | null = null;

      {
        const { data } = await supabase
          .from("diagnostic_responses")
          .select("id")
          .eq("stripe_session_id", sessionId)
          .maybeSingle();
        if (data) matchedRow = data;
      }

      if (!matchedRow && diagId) {
        const { data } = await supabase
          .from("diagnostic_responses")
          .select("id")
          .eq("id", diagId)
          .maybeSingle();
        if (data) matchedRow = data;
      }

      if (!matchedRow && customerEmail) {
        const cutoff = new Date(Date.now() - 24 * 60 * 60 * 1000).toISOString();
        const { data } = await supabase
          .from("diagnostic_responses")
          .select("id")
          .eq("email", customerEmail.toLowerCase())
          .gte("created_at", cutoff)
          .order("created_at", { ascending: false })
          .limit(1)
          .maybeSingle();
        if (data) matchedRow = data;
      }

      if (matchedRow) {
        await supabase
          .from("diagnostic_responses")
          .update({
            plan_tier: plan,
            unlocked: true,
            stripe_session_id: sessionId,
          })
          .eq("id", matchedRow.id);
      }
      // If no row was matched, the user bought premium before taking the quiz.
      // verify-premium (called client-side after the quiz) will link and unlock
      // the row once it exists.

      // "Ativar" tool purchase: mark the pending activation as active. This was
      // only in the hand-deployed production version; kept so nothing is lost
      // when the webhook is deployed from the repository.
      const ativarActivationId: string | null = session.metadata?.ativar_activation_id || null;
      if (ativarActivationId) {
        const { error: ativarErr } = await supabase
          .from("ativar_activations")
          .update({ status: "active", stripe_subscription_id: subscriptionId || sessionId })
          .eq("id", ativarActivationId);
        if (ativarErr) console.error("[stripe-webhook] ativar activation failed:", ativarErr);
      }

      // Trigger report generation only when the purchase is linked to a real
      // diagnostic row with AI data already generated.
      if (matchedRow) {
        const { data: diagRow } = await supabase
          .from("diagnostic_responses")
          .select("*")
          .eq("id", matchedRow.id)
          .maybeSingle();

        const leadEmail = (diagRow?.email || customerEmail || "").toLowerCase();

        const { data: leadRow } = leadEmail
          ? await supabase
              .from("leads")
              .select("name, company")
              .eq("email", leadEmail)
              .order("created_at", { ascending: false })
              .limit(1)
              .maybeSingle()
          : { data: null as { name?: string; company?: string } | null };

        // Only trigger the report when we have the AI-generated payload on
        // the row (i.e., the user finished the quiz). Otherwise the quiz
        // completion handler will trigger it itself after verify-premium.
        const hasAiData =
          diagRow?.ai_data &&
          typeof diagRow.ai_data === "object" &&
          Object.keys(diagRow.ai_data).length > 0;

        if (diagRow && hasAiData) {
          EdgeRuntime.waitUntil((async () => {
            // Paid report: the decision model reviews the draft first (upgrade-report),
            // which then calls generate-report itself. If that step is unavailable for
            // any reason, deliver the report directly so the customer is never left waiting.
            const reportPayload = JSON.stringify({
                diag_id: diagRow.id,
                stripe_session_id: sessionId,
                email: leadEmail,
                name: leadRow?.name || leadEmail,
                company: leadRow?.company || diagRow.sector || "",
                site: (diagRow.answers as Record<string, string> | null)?.website_url || "",
                sector: diagRow.sector || "",
                global_score: diagRow.global_score,
                maturity_level: diagRow.maturity_level,
                area_scores: diagRow.area_scores,
                ai_data: diagRow.ai_data || {},
              });
            const post = (fn: string) =>
              fetch(`${SUPABASE_URL}/functions/v1/${fn}`, {
                method: "POST",
                headers: { "Content-Type": "application/json", Authorization: `Bearer ${SUPABASE_ANON_KEY}` },
                body: reportPayload,
              });
            try {
              const up = await post("upgrade-report");
              if (up.ok) return;
              console.error("[stripe-webhook] upgrade-report answered", up.status, "- delivering the draft report");
            } catch (e) {
              console.error("[stripe-webhook] upgrade-report unreachable - delivering the draft report", e);
            }
            await post("generate-report").catch((e) => console.error("[stripe-webhook] report trigger failed", e));
          })());
        }
      }
    }

    if (event.type === "customer.subscription.updated" || event.type === "customer.subscription.deleted") {
      const sub = event.data.object;
      const status = sub.status;
      const periodEnd = sub.current_period_end
        ? new Date(sub.current_period_end * 1000).toISOString()
        : null;

      await supabase
        .from("subscriptions")
        .update({ status, current_period_end: periodEnd })
        .eq("stripe_subscription_id", sub.id);
    }

    return new Response(JSON.stringify({ received: true }), {
      status: 200,
      headers: { ...corsHeaders, "Content-Type": "application/json" },
    });
  } catch (err) {
    console.error("[stripe-webhook] unexpected", err);
    return new Response(JSON.stringify({ error: "unexpected" }), {
      status: 500,
      headers: { ...corsHeaders, "Content-Type": "application/json" },
    });
  }
});
