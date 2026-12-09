# ADR 0001 — Deterministic first; the right model for each task

Date: 2026-12-09 · Status: accepted

## Decision

1. **Rules, workflows and the database handle everything they can.** A model is called only where judgment is needed.
2. **The right model for each task.** The cheap model executes; the expensive model makes the one decision a customer pays for.

## How it is applied

| Step | Handled by | Where |
|---|---|---|
| Score, maturity level, weakest area | Rules (browser) | `public/diagnostico.html` |
| Sector benchmark | Fixed table | `generate-diagnostic` |
| Kit recommendation | Rule map by area | `public/diagnostico.html` |
| Tool cost shown in the report | Tool catalog | `_shared/tools.ts` |
| Hours and R$ saved | Arithmetic on the customer's answers | `_shared/estimates.ts` |
| Known kit problems in the Copilot | FAQ matcher, no model call | `_shared/faq.ts` |
| First reply to the two site buttons on WhatsApp | Fixed text in the Make scenario | Make "WhatsApp Chat v2" |
| Payment, unlock, e-mails, reminders, rate limits | Stripe webhook, database, schedules | — |
| Draft analysis for every visitor | **Cheap model** (`diagnostic_draft`) | `generate-diagnostic` |
| Reading the company website | **Cheap model** (`site_extract`) | `scrape-company` |
| Copilot answers that need judgment | **Cheap model** (`copilot_chat`) | `copilot` |
| Final report for a paying customer | **Decision model** (`report_final`), once per diagnostic | `upgrade-report` |

Models per task live in one place, `_shared/ai.ts`, and can be changed without a deploy with a
function secret (`AI_MODEL_REPORT_FINAL`, `AI_MODEL_DIAGNOSTIC_DRAFT`, `AI_MODEL_COPILOT_CHAT`,
`AI_MODEL_SITE_EXTRACT`). If a model id is rejected, the task's fallback model is used automatically.

Every model call is written to `ai_usage_log` with task, model, prompt version, tokens and cost.
`ai_cost_monthly` gives the monthly view. Prompt versions are in `PROMPT_VERSIONS`; bump one whenever its prompt changes.

## Consequences

- The model can no longer change a number: costs, savings and benchmark are overwritten by code after every call.
- A paying customer first sees the draft, then the reviewed report replaces it (about a minute). If the review
  fails, the draft is delivered — a customer is never left without a report.
- The draft still runs for every visitor before payment. Moving it after payment would cut cost further but removes
  the personalised teaser; that is an open product decision.
- The WhatsApp bot calls Anthropic from Make, so its usage is not in `ai_usage_log` (see the Anthropic console).

## Assumptions to review

`_shared/estimates.ts`: reference hourly cost (R$15–R$30) and default manual hours by company size.
`_shared/tools.ts`: the tool list. Paid tools carry no price on purpose.
