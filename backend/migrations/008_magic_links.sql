CREATE TABLE IF NOT EXISTS magic_links (
  id      TEXT PRIMARY KEY,
  token   TEXT        NOT NULL,
  aud     TEXT        NOT NULL DEFAULT 'client',
  redirect TEXT       NOT NULL,
  exp     BIGINT      NOT NULL,
  created_at TIMESTAMPTZ DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS magic_links_exp_idx ON magic_links (exp);
