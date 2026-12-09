/*
  # AI cost tracking and report tier

  1. New table `ai_usage_log`
     One row per model call made by an edge function: task, model, prompt
     version, tokens and cost in USD. Written with the service role only.
     RLS is on with a single policy: admins may read. Visitors and customers
     have no access.

  2. New view `ai_cost_monthly`
     Calls, tokens and cost per month, task and model.

  3. `diagnostic_responses`
     - `report_tier` ('standard' | 'premium'): 'premium' once the paid report
       was rewritten by the decision model.
     - `report_model`: model that wrote the current ai_data.
     - `report_upgrade_started_at`: claim timestamp, so Stripe's webhook and the
       customer's browser cannot both start the (expensive) upgrade.

  Safe to re-run.
*/

CREATE TABLE IF NOT EXISTS public.ai_usage_log (
  id bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  created_at timestamptz NOT NULL DEFAULT now(),
  task text NOT NULL,
  model text NOT NULL DEFAULT '',
  prompt_version text,
  input_tokens integer NOT NULL DEFAULT 0,
  output_tokens integer NOT NULL DEFAULT 0,
  cost_usd numeric(12, 6),
  ok boolean NOT NULL DEFAULT true,
  http_status integer,
  ref text
);

CREATE INDEX IF NOT EXISTS ai_usage_log_created_at_idx ON public.ai_usage_log (created_at DESC);

ALTER TABLE public.ai_usage_log ENABLE ROW LEVEL SECURITY;

REVOKE ALL ON public.ai_usage_log FROM anon, authenticated;
GRANT SELECT ON public.ai_usage_log TO authenticated;

DROP POLICY IF EXISTS "Admins can read AI usage" ON public.ai_usage_log;
CREATE POLICY "Admins can read AI usage"
  ON public.ai_usage_log FOR SELECT
  TO authenticated
  USING (public.is_admin());

CREATE OR REPLACE VIEW public.ai_cost_monthly
WITH (security_invoker = true) AS
SELECT
  date_trunc('month', created_at)::date AS month,
  task,
  model,
  count(*) AS calls,
  count(*) FILTER (WHERE NOT ok) AS failed_calls,
  sum(input_tokens) AS input_tokens,
  sum(output_tokens) AS output_tokens,
  round(sum(coalesce(cost_usd, 0)), 4) AS cost_usd
FROM public.ai_usage_log
GROUP BY 1, 2, 3;

REVOKE ALL ON public.ai_cost_monthly FROM anon;
GRANT SELECT ON public.ai_cost_monthly TO authenticated;

ALTER TABLE public.diagnostic_responses
  ADD COLUMN IF NOT EXISTS report_tier text NOT NULL DEFAULT 'standard',
  ADD COLUMN IF NOT EXISTS report_model text,
  ADD COLUMN IF NOT EXISTS report_upgrade_started_at timestamptz;
