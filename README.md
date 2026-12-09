# MapeIA Brasil

AI & automation maturity diagnostic and self-install automation kits for Brazilian SMBs — <https://www.mapeiabrasil.com>

| Part | Where it lives | How it ships |
|---|---|---|
| Site (landing, quiz, kits, blog) | `index.html`, `public/` — static HTML | Vercel, automatic on every push to `main` |
| Customer panel (`/painel.html`) | `src/` — React + Vite | same |
| Database, auth, edge functions | `supabase/` — project `vaekdvwevooqrlubctoj` | **manual** (`supabase db push`, `supabase functions deploy`) |
| Payments | Stripe Checkout, via `create-checkout` / `create-kit-checkout` / `stripe-webhook` | — |
| WhatsApp bot and follow-ups | Make.com scenarios + Twilio | edited in Make |
| AI | Anthropic API (Claude Haiku) from edge functions and the Make bot | — |

## Develop

```bash
npm ci
VITE_SUPABASE_URL=https://vaekdvwevooqrlubctoj.supabase.co VITE_SUPABASE_ANON_KEY=<anon key> npm run dev
npm run typecheck && npx eslint src && npm run build
tests/e2e/run_all.sh        # see tests/e2e/README.md — backend fully mocked
```

## Docs

- [`docs/RUNBOOK.md`](docs/RUNBOOK.md) — how production is wired, health checks, what to do when something breaks
- [`docs/AUDIT-2026-12.md`](docs/AUDIT-2026-12.md) — December 2026 audit: findings, what was fixed, what is still open
- [`docs/adr/`](docs/adr) — architecture decisions (0001: deterministic first, model per task)
- [`CHANGELOG.md`](CHANGELOG.md)
- [`docs/growth/`](docs/growth) — go-to-market notes

Changes go through a branch and a pull request with Conventional Commit messages.
Database changes go in `supabase/migrations/` only. No secrets in this repository — it is public.
