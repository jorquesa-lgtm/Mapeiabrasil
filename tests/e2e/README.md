# End-to-end checks

Three scripts drive a real Chrome on a phone-sized viewport against a local
production build. **Every backend call is intercepted** (Supabase REST, edge
functions, the Stripe redirect), so running them never writes to production,
never sends an e-mail and never opens a real checkout.

| Script | What it protects |
|---|---|
| `test_funnel.py` | Quiz → result → checkout → return. AI analysis unavailable (retry instead of selling), cancelled checkout, browser back, pending Pix/boleto, reload after paying, starting over. |
| `test_dashboard.py` | Painel: paying customers are recognised, unpaid diagnostics stay locked, the in-panel R$99 unlock, payment return. |
| `test_kits.py` | Kit checkout and its WhatsApp fallback, homepage weight/copy, 404 page. |

## Run

```bash
npm run build
npx vite preview --port 4173 &
pip install playwright          # uses the Chrome already installed, no browser download
tests/e2e/run_all.sh            # or: python3 tests/e2e/test_funnel.py http://localhost:4173
```

Optional environment variables: `CHROME_PATH` (path to the Chrome binary),
`E2E_SCREENSHOT_DIR` (save screenshots there), `HTTPS_PROXY`.

The build needs `VITE_SUPABASE_URL` and `VITE_SUPABASE_ANON_KEY` (any value works
for these checks; the dashboard test fakes the session for project
`vaekdvwevooqrlubctoj`, so keep that URL).
