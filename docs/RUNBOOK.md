# Runbook — MapeIA Brasil

How production is wired, how to check it is healthy, and what to do when a piece breaks.
This repository is public: **never write keys, access codes or customer data here.**

## 1. What runs where

| Piece | Runs on | Deploys |
|---|---|---|
| Site + panel | Vercel project `mapeiabrasil` (domain `www.mapeiabrasil.com`; apex redirects to `www`) | Automatically on push to `main`. Pull requests get a preview deployment. |
| Database, auth, edge functions | Supabase project `vaekdvwevooqrlubctoj` | **Manually.** Merging to `main` does not deploy functions or migrations. |
| Payments | Stripe (Checkout + webhook → `stripe-webhook`) | Prices are Stripe price IDs referenced by the functions / function secrets |
| WhatsApp bot, lead welcome, unpaid-diagnostic nudge | Make.com (team "My Team") + Twilio sender | Edited in Make |
| AI | Anthropic API — used by `generate-diagnostic`, `scrape-company`, `copilot` and by the Make WhatsApp bot | Prepaid credits |
| E-mail | Resend | — |

Build-time variables on Vercel: `VITE_SUPABASE_URL`, `VITE_SUPABASE_ANON_KEY`.
Function secrets on Supabase: `STRIPE_SECRET_KEY`, `STRIPE_WEBHOOK_SECRET`, `ANTHROPIC_API_KEY`, `RESEND_API_KEY`, `LEAD_FROM_EMAIL`, `LEAD_NOTIFY_EMAIL`, `CRON_SECRET`, `TWILIO_ACCOUNT_SID`, `TWILIO_AUTH_TOKEN`, optional `STRIPE_KIT{1..5}_PRICE`, `STRIPE_BUNDLE_PRICE`.

## 2. Deploying

**Front end:** merge the pull request. Check the Vercel deployment is `READY`, then open the site.

**Edge functions** (from a machine with the Supabase CLI, logged in to the account that owns the project):

```bash
supabase link --project-ref vaekdvwevooqrlubctoj
supabase functions deploy <name>      # e.g. create-kit-checkout
supabase db push                      # applies new files in supabase/migrations
```

Order for the December 2026 "deterministic first" change (ADR 0001): `supabase db push` first, then deploy
`generate-diagnostic`, `scrape-company`, `copilot`, `upgrade-report` (new), `generate-report`, `verify-premium`,
`stripe-webhook`. Every function that imports `_shared/` must be redeployed when `_shared/` changes.

After every function deploy run the matching check in section 3. The repository and the
deployed functions have drifted before (a fix sat in `main` for weeks while production kept
failing), so *deployed* behaviour is the only thing that counts.

## 3. Health checks (2 minutes, safe to run any time)

Replace `$ANON` with the public anon key (it is in the page source of `/diagnostico.html`).

```bash
B=https://vaekdvwevooqrlubctoj.supabase.co
H=(-H "apikey: $ANON" -H "Authorization: Bearer $ANON" -H "Content-Type: application/json")

# R$99 checkout opens (creates an unpaid Stripe session; harmless)
curl -s -X POST $B/functions/v1/create-checkout "${H[@]}" -d '{"plan":"premium"}'      # expect {"ok":true,"url":"https://checkout.stripe.com/..."}

# Kit checkout opens — check the amount on the Stripe page matches the site
curl -s -X POST $B/functions/v1/create-kit-checkout "${H[@]}" -d '{"kit":"kit1"}'       # expect {"ok":true,"url":...}

# AI is answering (costs a fraction of a cent)
curl -s -X POST $B/functions/v1/copilot "${H[@]}" \
  -d '{"messages":[{"role":"user","content":"Responda apenas OK."}],"context":{"company":"Teste","sector":"Servicos","score":30,"maturity":"2","area_scores":{},"quick_wins":[],"roadmap":{},"gaps":[]}}'
                                                                                        # expect {"reply":"..."}
```

Site: `/`, `/diagnostico.html`, `/kits/`, `/painel.html` return 200; an unknown URL shows the branded 404.

### AI cost this month

```sql
select * from ai_cost_monthly where month = date_trunc('month', now())::date order by cost_usd desc;
```

Run it in the Supabase SQL editor (admins can also read it through the API). The WhatsApp bot's usage is not
included — it calls Anthropic from Make; see the Anthropic console for the total.

To change the model of a task without a deploy: set a function secret such as `AI_MODEL_REPORT_FINAL=claude-sonnet-5-5`.

## 4. When something breaks

| Symptom | Likely cause | Fix |
|---|---|---|
| Result page shows "Sua análise com IA ainda não foi gerada"; Copilot errors; WhatsApp bot only answers "em instantes te respondo melhor" | Anthropic credit balance at zero, or the model id was retired | Add credits at <https://console.anthropic.com/settings/billing> (turn on auto-reload). Model ids are in `supabase/functions/_shared/ai.ts` (with automatic fallback) and in the Make scenario "WhatsApp Chat v2"; current list at <https://platform.claude.com/docs/en/about-claude/model-deprecations>. |
| Kit page shows "O pagamento online não abriu agora" | `create-kit-checkout` failing | Run the check above; read the function log in Supabase; redeploy the function from `main`. |
| Customer paid R$99 and sees no report | Webhook did not unlock the row, or the diagnostic has no AI analysis | Stripe → Developers → Webhooks: look for failed deliveries and resend. In `diagnostic_responses`, the row needs `unlocked = true` and a non-empty `ai_data`; `report_data` gets a row when the report e-mail is sent. |
| Customer says the panel shows "Gratuito" after paying | Diagnostic row not linked to their login e-mail | The buyer must log in with the same e-mail used in the quiz. Check `diagnostic_responses.email` and `unlocked`. |
| New pages 404 after deploy | File not in `public/`, or a clean URL without a rewrite | Add the file / add a rewrite in `vercel.json`. |
| Site looks stale | Old deployment still aliased | Vercel → Deployments → confirm the latest production deployment is the commit on `main`. |

## 5. Roll back

Vercel → project → Deployments → pick the previous production deployment → **Promote** (instant).
Database migrations are forward-only: write a new migration that undoes the change.

## 6. Tests

`tests/e2e/run_all.sh` (see `tests/e2e/README.md`), `npm run test:unit` (rules) and `npm run test:functions`
(edge functions under Deno against a local mock; needs `deno` on PATH). All run in CI on every pull request. The backend is mocked,
so these protect the front-end behaviour; they do not prove the deployed functions work — section 3 does.
