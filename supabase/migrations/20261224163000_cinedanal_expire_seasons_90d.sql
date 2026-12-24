ALTER TABLE public.cinedanal_episode_rating_cache
  ADD COLUMN IF NOT EXISTS last_opened_at timestamptz NOT NULL DEFAULT now();

SELECT cron.schedule('cinedanal_expire_seasons_90d', '23 2 * * *',
  $$DELETE FROM public.cinedanal_episode_rating_cache
    WHERE last_opened_at < now() - interval '90 days'$$);
