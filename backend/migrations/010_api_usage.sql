-- Quota consommé par jour (heure du Pacifique pour YouTube), pour le budget du suivi
CREATE TABLE IF NOT EXISTS api_usage (
  day DATE NOT NULL,
  api TEXT NOT NULL,
  units INTEGER NOT NULL DEFAULT 0,
  PRIMARY KEY (day, api)
);
