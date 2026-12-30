# BSRQ-LivePulse

Application temps réel pour afficher le nombre de spectateurs simultanés de plusieurs streams YouTube lors d'évènements.

## Architecture
- **Backend** : Node.js/Express, interroge l'API YouTube et diffuse via SSE.
- **Frontend** : React (Vite), courbes en SVG, sans bibliothèque de graphiques.
- **Base de données** : PostgreSQL.
- **Docker Compose** orchestre l'ensemble.

## Démarrage rapide
1. Copier la configuration et renseigner la clé API YouTube :
 ```bash
  cp .env.example .env
  # éditer .env : YT_API_KEY (clé YouTube Data API v3), puis générer les secrets
  openssl rand -base64 24   # une fois pour ADMIN_PASSWORD, CLIENT_PASSWORD, AUTH_SECRET et POSTGRES_PASSWORD
  ```
   La clé YouTube est envoyée dans l'en-tête `X-Goog-Api-Key`, jamais dans l'URL.
2. Lancer :
   ```bash
   docker compose up --build
   ```
   
4. Authentification simple
   - Renseigner dans `.env` les variables `ADMIN_PASSWORD` et `AUTH_SECRET`.
   - Accès: l’interface `/admin` et le dashboard nécessitent une authentification.
   - Connexion: via `/login` (mot de passe), ou lien magique.

### Lien magique
- Générer un token signé:
  ```bash
  # Affiche un token en fonction de ADMIN_PASSWORD/AUTH_SECRET
  node tools/generate_magic_link.js
  ```
- Construire le lien: `http://<votre-domaine-ou-ip>/api/auth/magic?token=<TOKEN>`.
- À l’ouverture, le backend pose un cookie HttpOnly puis redirige vers `/admin`.

3. Ouvrir http://localhost:3000 pour accéder au back‑office.

## Historique des lancements & rediffusions
- Un direct passe en `ended` tout seul quand YouTube indique la fin (`actualEndTime`) et qu'aucun stream n'est plus en ligne depuis `END_GRACE_MINUTES`. L'admin peut aussi le clore ou le rouvrir (`POST /events/:id/end`, `/reopen`).
- À la clôture, le pic, l'heure du pic et la moyenne sont figés, et les vues/likes/commentaires de chaque vidéo sont enregistrés comme référence « fin du direct ».
- Ensuite, les vues des rediffusions sont mises à jour depuis YouTube : toutes les heures la 1re semaine, toutes les 6 h jusqu'à J+30, puis une fois par jour (1 unité de quota pour 50 vidéos).
- Pages : `/history` (tous les lancements, comparaison, export CSV) et `/event/:id/report` (rapport, courbe, rediffusions, impression PDF).
- API : `GET /history`, `GET /history.csv`, `GET /events/:id/report`, `POST /events/:id/stats/refresh` (au plus toutes les 5 min).

## Régie en direct (V2)
- **Valeurs maintenues** : si YouTube omet le nombre de spectateurs d'un stream (ou la vidéo) le temps d'un relevé, la dernière valeur est gardée 3 relevés au plus (affichée « ≈ »), au lieu de tomber à 0. Une fin confirmée par YouTube remet à 0 tout de suite.
- **Quota économisé avant le direct** : le rythme suit l'heure programmée sur YouTube (30 min à plus de 6 h, 10 min à plus d'1 h, puis `IDLE_POLL_SEC`, puis toutes les 15 s à l'approche et jusqu'à 2 h de retard).
- **Régie client** (`/event/:id/stats`) : compteur animé, tendance sur 5 min, compte à rebours avant le début, j'aime / commentaires / vues en direct (sans quota en plus).
- **Comparaison avec le vol précédent** (`GET /events/:id/compare`) : sa valeur à la même minute du direct, sa courbe en ambre (avec la suite pendant le direct) et le bandeau « Record battu ».
- **Mode écran** (`/event/:id/ecran`) : pour la salle de contrôle, plein écran, écran maintenu allumé.

### Quota YouTube et relevé commun
- **Un seul relevé pour tous les évènements** : toutes les vidéos suivies, tous directs confondus, partent dans le même appel `videos.list` (50 vidéos par appel, 1 unité de quota par appel). 20 liens coûtent 1 unité par relevé, pas 20. Relevé toutes les 10 s pendant 24 h : 8 640 unités au plus.
- **Budget surveillé** (`YT_DAILY_QUOTA`, 10 000 par défaut) : unités comptées et gardées en base (table `api_usage`, relue au redémarrage), 10 % en réserve. Si la demande actuelle ne tient pas jusqu'à la remise à zéro (minuit heure du Pacifique, 9 h à Paris), les relevés s'espacent juste assez au lieu de s'arrêter. `GET /quota` (admin) et la page Évènements de l'admin affichent l'état.
- **Rediffusions** : les vues de tous les lancements terminés sont relues ensemble, dans le même appel.

### Twitch
- Coller un lien `twitch.tv/chaine` dans « Ajouter un stream » : les spectateurs de la chaîne s'ajoutent au total, à la Régie, au mode écran et à l'historique. Twitch ne donne ni j'aime ni commentaires.
- API Helix `streams` : 100 chaînes par appel, sans quota journalier. Identifiants : `TWITCH_CLIENT_ID` et `TWITCH_CLIENT_SECRET` (jeton d'application obtenu et renouvelé par le serveur).
- Une chaîne hors ligne reste suivie ; hors ligne après avoir été en direct, elle compte comme terminée pour la clôture automatique.

### Découvrir les directs
- À la création d'un évènement (case cochée par défaut) ou depuis sa page, « Rechercher les directs » cherche sur YouTube les directs en cours, programmés ou de la semaine qui portent le nom de l'évènement (sans les mots comme « Démo »), et sur Twitch les chaînes en direct. Chaque résultat s'ajoute en un clic, ou « Tout ajouter ».
- **Coût** : une recherche YouTube (`search.list`) coûte 100 unités, plus 1 pour le détail des vidéos. Elle ne part qu'à la demande, une fois à la création au plus, et son résultat est gardé en base (table `discoveries`) : le relire ne coûte rien. Refusée si le budget du jour ne la couvre pas. Twitch (`search/channels`) est gratuit.
- **Avec Claude** (facultatif, `ANTHROPIC_API_KEY`) : Claude choisit les mots-clés à partir du nom, de la précision saisie et de la recherche précédente (« Refaire une recherche » l'améliore), puis classe les résultats par pertinence et masque ceux qui sont hors sujet. Sorties JSON structurées ; en cas de panne de Claude, la recherche se fait sans lui. Modèle : `CLAUDE_MODEL` (défaut `claude-opus-5-6`).
- **Lancements passés** : la section « Remplir l'historique » de l'admin cherche les directs terminés (toutes dates) et les importe, regroupés par jour, comme lancements terminés. YouTube donne encore vues, j'aime, commentaires et heures du direct, mais plus la courbe ni le pic : ils restent « inconnus » dans l'historique et le rapport.

### Tester en local sans clé YouTube
```bash
cd backend && node tools/fake-youtube.js        # fausse API sur :4100 (FAKE_DROP_RATE=0.1 : réponses incomplètes ; ID commençant par SCHED : direct programmé)
```
```bash
cd backend && node tools/fake-twitch.js         # fausse API Twitch sur :4200 (chaîne commençant par « off » : hors ligne)
```
```bash
cd backend && DB_URL=postgres://... node tools/seed-demo.js   # 3 lancements terminés de démo
```
```bash
cd backend && YT_API_BASE=http://127.0.0.1:4100 DB_URL=postgres://... ADMIN_PASSWORD=admin CLIENT_PASSWORD=client AUTH_SECRET=dev npm start
```
```bash
cd frontend && npm run dev
```
Tests d'intégration (Postgres requis) :
```bash
cd backend && TEST_DB_URL=postgres://.../base_de_test npm test
```

## Historique & Exports rapides
- Fenêtre d'historique configurable via `minutes` (SSE et endpoints REST), avec limite ajustable par variable d'environnement `MAX_HISTORY_MINUTES` (défaut 10080 = 7 jours ; ne s'applique plus aux directs terminés, consultables en entier).
- Endpoints:
  - `GET /events/:id/stream?minutes=180` (SSE) — inclut un historique initial de la fenêtre demandée.
  - `GET /events/:id/history?minutes=180&streams=1` — JSON (total + par stream). Paramètres optionnels: `from`, `to` (ISO), `limit`, `afterTs`.
  - `GET /events/:id/history.csv?minutes=180` — CSV total avec streaming (chunked). Paramètre optionnel `batch`.
  - `GET /events/:id/streams/:sid/history.csv?minutes=180` — CSV d’un stream spécifique (chunked).
  - `GET /events/:id/streams/history.csv?minutes=180` — CSV de tous les streams (chunked).
- Export asynchrone (jobs):
  - `POST /events/:id/export` body: `{ type: 'total'|'streams'|'stream', sid?, minutes?, from?, to? }` → `{ jobId }`
  - `GET /exports/:jobId/status` — état et progression.
  - `GET /exports/:jobId/download` — récupère le fichier CSV généré.

## Indices base de données
Des index sont créés pour optimiser les requêtes d’historique:
- `samples(event_id, ts)`
- `stream_samples(event_id, ts)`
- `stream_samples(event_id, stream_id, ts)`

## Ajout de streams
1. Créer un évènement depuis `/admin`.
2. Dans le détail de l'évènement, ajouter des streams via l'URL ou l'ID YouTube.
3. Le dashboard `/event/:id/dashboard` affiche le total et les streams en temps réel.

La clé API reste côté backend et n'est jamais exposée au frontend. La clé fournie pour le développement local doit être **rotatée** avant toute mise en production.

## Export du Live Chat YouTube (pytchat)

Pour récupérer les messages du live chat (live ou replay) d’une vidéo YouTube, un petit outil Python est fourni via `pytchat`.

Installation:

1. Installer Python 3.10+.
2. Installer les dépendances:

   ```bash
   pip install -r tools/requirements.txt
   ```

Utilisation:

```bash
python tools/export_livechat_pytchat.py VIDEO_URL [out.json] [max_messages] [--ndjson] [--sleep-sec 0.5]
```

- `VIDEO_URL`: ex. `https://www.youtube.com/watch?v=VIDEO_ID` ou `https://youtu.be/VIDEO_ID`
- `out.json`: facultatif, nom du fichier de sortie. Par défaut:
  - `<VIDEO_ID>_livechat.json` (mode JSON)
  - `<VIDEO_ID>_livechat.ndjson` (mode NDJSON)
- `max_messages`: facultatif, arrête après N messages
- `--ndjson`: écrit un message par ligne, utile pour très longs chats (faible RAM)
- `--sleep-sec`: pause entre boucles, par défaut `0.5s` (augmentez pour une VM limitée)

Notes:
- Le script s’arrête automatiquement à la fin d’un replay, ou via `Ctrl+C` pour un live.
- En mode JSON, tout est agrégué en mémoire puis écrit en fin de capture; en mode NDJSON, l’écriture est en streaming (recommandé pour très longues sessions).

## Déploiement derrière Nginx (reverse proxy) — SSE

Option recommandée en production pour éviter les soucis CORS et exposer une seule origine:

- Laisser le backend sur `127.0.0.1:4000` et le frontend sur `127.0.0.1:3019` (via Docker).
- Configurer Nginx pour proxifier le frontend sur `/` et l’API sur `/api`, avec prise en charge SSE (désactivation du buffering) et préflight `OPTIONS`.
- Mettre `VITE_API_URL=/api` en production.

Exemple minimal (voir aussi `nginx/default.conf`):

```
server {
    listen 80 default_server;
    server_name _;

    # Frontend
    location / {
        proxy_pass         http://127.0.0.1:3019;
        proxy_set_header   Host              $host;
        proxy_set_header   X-Real-IP         $remote_addr;
        proxy_set_header   X-Forwarded-For   $proxy_add_x_forwarded_for;
        proxy_set_header   X-Forwarded-Proto $scheme;
        proxy_http_version 1.1;
        proxy_set_header   Upgrade           $http_upgrade;
        proxy_set_header   Connection        $connection_upgrade;
        proxy_read_timeout 300s;
    }

    # API générique
    location /api/ {
        proxy_pass         http://127.0.0.1:4000/;
        proxy_http_version 1.1;
        proxy_set_header   Connection        "";
        add_header Access-Control-Allow-Origin  $http_origin always;
        add_header Access-Control-Allow-Methods "GET,POST,PUT,DELETE,OPTIONS" always;
        add_header Access-Control-Allow-Headers "Content-Type,Authorization" always;
        if ($request_method = OPTIONS) { return 204; }
    }

    # SSE (désactive le buffering et étend le timeout)
    location ~ ^/api/events/.*/stream$ {
        proxy_pass         http://127.0.0.1:4000;
        proxy_http_version 1.1;
        proxy_set_header   Connection        "";
        proxy_buffering off;
        proxy_read_timeout 1d;
        add_header Access-Control-Allow-Origin  $http_origin always;
        add_header Access-Control-Allow-Methods "GET,OPTIONS" always;
        add_header Access-Control-Allow-Headers "Content-Type,Authorization" always;
        if ($request_method = OPTIONS) { return 204; }
    }
}
```
