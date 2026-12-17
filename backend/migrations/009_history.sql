-- Historique des lancements : fin de direct, résumé figé et statistiques des rediffusions

-- Cycle de vie d'un évènement : 'live' (suivi en cours ou à venir) puis 'ended'
ALTER TABLE events
  ADD COLUMN IF NOT EXISTS status TEXT NOT NULL DEFAULT 'live',
  ADD COLUMN IF NOT EXISTS started_at TIMESTAMPTZ,
  ADD COLUMN IF NOT EXISTS ended_at TIMESTAMPTZ,
  ADD COLUMN IF NOT EXISTS peak_total INT,
  ADD COLUMN IF NOT EXISTS peak_at TIMESTAMPTZ,
  ADD COLUMN IF NOT EXISTS avg_total INT,
  ADD COLUMN IF NOT EXISTS stats_refreshed_at TIMESTAMPTZ;

CREATE INDEX IF NOT EXISTS idx_events_status ON events(status);

-- Infos YouTube de chaque vidéo suivie
ALTER TABLE streams
  ADD COLUMN IF NOT EXISTS yt_title TEXT,
  ADD COLUMN IF NOT EXISTS channel_title TEXT,
  ADD COLUMN IF NOT EXISTS actual_start_at TIMESTAMPTZ,
  ADD COLUMN IF NOT EXISTS actual_end_at TIMESTAMPTZ;

-- Relevés publics d'une vidéo (vues, likes, commentaires), pendant et après le direct
CREATE TABLE IF NOT EXISTS video_stats (
  id BIGSERIAL PRIMARY KEY,
  stream_id TEXT NOT NULL REFERENCES streams(id) ON DELETE CASCADE,
  ts TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  view_count BIGINT,
  like_count BIGINT,
  comment_count BIGINT
);

CREATE INDEX IF NOT EXISTS video_stats_stream_ts_idx ON video_stats(stream_id, ts DESC);

-- Les évènements existants gardent leur début réel : premier relevé avec du public
UPDATE events e
SET started_at = (SELECT MIN(ts) FROM samples s WHERE s.event_id = e.id AND s.total > 0)
WHERE e.started_at IS NULL;
