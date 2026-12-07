# Docker Compose deployment

Two files:

- `compose.yml`: the app as one monolith (postgres, redis, migrations, api, web). Web on `127.0.0.1:8080`.
- `compose.demo.yml`: adds what a public demo on one VPS needs: Caddy (HTTPS on 80/443), nightly database backups, and Mailpit (catches all email).

## Cheap demo: fresh VPS to running demo

Cost: one VPS with 2 vCPU and 4 GB RAM (about 4 to 5 EUR a month) plus free-tier object storage (Cloudflare R2 gives 10 GB free).

1. Create the VPS (Ubuntu 24.04, amd64 or arm64). Point a DNS `A` record for your domain at its IP.
2. Install Docker:
   ```
   curl -fsSL https://get.docker.com -o /tmp/get-docker.sh
   sh /tmp/get-docker.sh
   ```
3. Create a bucket and an API token (read and write) in R2 or any S3-compatible service.
4. Get the code and fill in settings:
   ```
   git clone https://github.com/<owner>/banyan.git
   cd banyan/deploy/compose
   cp .env.example .env
   nano .env        # DOMAIN, PUBLIC_URL, secrets (openssl rand -base64 32), S3_*
   ```
5. Start (the first build takes about 5 to 10 minutes):
   ```
   docker compose -f compose.yml -f compose.demo.yml up -d --build
   ```
6. Create the first admin:
   ```
   docker compose --profile seed run --rm seed
   ```
7. Open `https://<your domain>` and log in with `BOOTSTRAP_ADMIN_EMAIL` and `BOOTSTRAP_ADMIN_PASSWORD`.

Check health: `curl https://<your domain>/api/health`.

### Day-to-day

| Task | Command (from `deploy/compose`) |
|---|---|
| Shorthand used below | `alias dc='docker compose -f compose.yml -f compose.demo.yml'` |
| Update to latest code | `git pull && dc up -d --build` (migrations run automatically) |
| Logs | `dc logs -f api` |
| Read demo emails | `ssh -L 8025:127.0.0.1:8025 <vps>`, then open http://localhost:8025 |
| Back up now | `dc exec pg-backup backup.sh now` |
| List backups | `dc exec pg-backup ls -lh /backups` |
| Restore | `dc stop api && dc exec pg-backup restore.sh <file>.dump && dc start api` |

Backups run daily at `BACKUP_HOUR_UTC` (default 02:00 UTC). The last `BACKUP_KEEP` dumps (default 7) are kept on the server and in `s3://<bucket>/backups/`.

### Keep safe off the server

- `.env`, above all `SALARY_MASTER_KEY_BASE64`. Without it, a restored database cannot decrypt salary fields.

### Public demo tips

- Set `LLM_BUDGET_USD_CENTS_PER_USER_MONTH` so visitors cannot run up your AI bill, or leave `LLM_API_KEY` empty to turn AI features off.
- Leave email on Mailpit so demo users never receive real messages.
- Open only ports 22, 80 and 443 in the VPS firewall.

## Prebuilt images instead of building on the server

Each release tag (`v1.2.3`) publishes multi-arch images to GHCR through `.github/workflows/release.yml`. Set these in `.env` and skip the build:

```
BANYAN_API_IMAGE=ghcr.io/<owner>/banyan-api:1.2.3
BANYAN_WEB_IMAGE=ghcr.io/<owner>/banyan-web:1.2.3
BANYAN_BACKUP_IMAGE=ghcr.io/<owner>/banyan-backup:1.2.3
```

Then `dc pull && dc up -d`. The api image also runs migrations (`node dist/db/migrate.js`) and the seed (`node dist/seed.js`).

## Without the demo extras

`docker compose up -d --build` runs the app on `http://127.0.0.1:8080`. Put your own reverse proxy in front and route `/api/*` straight to the `api` service if you need SSE streams longer than 60 s.

## Local test with MinIO instead of R2

Run MinIO yourself (or reuse `compose.dev.yml` at the repo root) and set `S3_ENDPOINT=http://<host>:9000`, `S3_REGION=us-east-1`. Presigned download links must be reachable from the browser, so use R2 or S3 for anything public.
