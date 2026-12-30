-- Découverte des directs : dernière recherche gardée (une recherche YouTube coûte 100 unités)
CREATE TABLE IF NOT EXISTS discoveries (
  id BIGSERIAL PRIMARY KEY,
  event_id TEXT REFERENCES events(id) ON DELETE CASCADE,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  hint TEXT,
  result JSONB NOT NULL
);
CREATE INDEX IF NOT EXISTS discoveries_event_idx ON discoveries (event_id, created_at DESC);

-- Lancements passés importés depuis YouTube : pas de courbe ni de pic (YouTube ne les garde pas)
ALTER TABLE events ADD COLUMN IF NOT EXISTS imported BOOLEAN NOT NULL DEFAULT FALSE;
