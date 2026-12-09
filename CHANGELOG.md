# Changelog

## 2026-12-09 — Deterministic first; the right model for each task (ADR 0001)

Needs a backend deploy to take effect (migration + functions) — see `docs/RUNBOOK.md` §2.

### Changed
- **Numbers are no longer written by the model.** Tool costs come from a tool catalog; hours and R$ saved are calculated from the customer's answers, with the calculation shown in the report.
- **Copilot answers known kit problems by rule** (20 documented problems) without calling a model.
- **Model per task, in one place.** Draft analysis, website reading and Copilot run on the cheap model (`claude-haiku-5-5`); the paid report is reviewed and rewritten once by the decision model (`claude-opus-5-5`). Automatic fallback if a model id is retired.
- **AI cost tracking**: every call logged to `ai_usage_log`; monthly view `ai_cost_monthly`. Prompt versions recorded.

### Fixed
- The diagnostic prompt said "Tamanho: não informado / Orçamento: R$0" for every customer (fields were read from the wrong place).
- Copilot returned the raw provider error (billing details) to the browser.
- Roadmap goals were all created with category "geral" (actions now carry their area).
- "R$R$…" in the panel and in the report e-mail when the saving already had a currency sign.
- Brand spelled "MapeAI" in the Copilot prompt.

## 2026-12-09 — Audit fixes (site and customer panel)

### Fixed
- **Diagnostic never sells a report it cannot deliver.** When the AI analysis fails, the result page now offers "Gerar minha análise agora" instead of the R$99 checkout. Before, a customer could pay and receive nothing.
- **Result page survives reload, a cancelled checkout and the browser's back button.** Before, all three dropped the visitor on the empty start form after 35 questions.
- **Pix/boleto payments still settling** show "Pagamento em confirmação" instead of a second "pay" button.
- **Paying customers are recognised in the panel.** Premium was read from `subscriptions.user_id`, which the Stripe webhook never fills, so everyone who paid R$99 saw the "Gratuito" plan and locked playbooks.
- **Panel paywall is consistent with the site.** Unpaid diagnostics showed the complete report (all quick wins, roadmap, PDF, Copilot) to anyone who logged in. They now show score + Quick Win 1 and an in-panel "Desbloquear por R$99".
- **Process audit visible to R$99 customers** in the panel (it was reserved for the retired "Evolução" plan, which nobody can buy).
- **Kit checkout failure** no longer ends in a dead-end alert: the buyer gets a WhatsApp link to finish the purchase.
- Kit pages: mobile header was squeezed into the middle and 100px tall (old CSS rule); mobile menu opened misaligned.
- Homepage/blog/kits logo was a 4.5 MB PNG shown at 32px → 2 KB.
- `/favicon.ico` and `/favicon.svg` returned 404 → favicon and Apple touch icon added.
- Unknown URLs returned a blank text 404 → branded 404 page. `/diagnostico`, `/painel`, `/admin`, `/obrigado` (no `.html`) now work.
- Copy: "6 áreas" sections listed seven (a "Financeiro" area that does not exist); English page said "7-area"; paywall said "33 respostas" (there are 35); panel showed kit prices as "R$199/R$250 · pagamento único" (site and bot: R$149/mês); © 2025.
- Phone inputs under 16px made iOS Safari zoom the page on focus.
- Diagnostics were all stored as `plan_tier = 'premium'`; now `free` until the server unlocks them.
- Canonical, Open Graph, sitemap and robots URLs pointed to the apex domain, which redirects to `www`.

### Added
- `vercel.json` (clean URLs, cache and basic security headers) replacing an unused Netlify `_headers` file.
- End-to-end checks (`tests/e2e`, 62 assertions, backend mocked) and a CI workflow.
- `docs/RUNBOOK.md`, `docs/AUDIT-2026-12.md`.

### Not changed here (needs backend access — see the audit)
- Kit checkout itself (deployed `create-kit-checkout` is an old build), Anthropic credit balance, database hardening, duplicate welcome e-mail.
