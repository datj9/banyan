# Banyan

Open-source HR platform for any business in any country: employees, leave, reimbursement,
business travel, recruitment, and payroll with data-declared country rules.
Three roles (Employee / Manager / HR Admin), three languages (EN / ID / VI), responsive from 320px to desktop.

## Stack

- **Web**: Vite + React 19 + TypeScript + Tailwind v4 + shadcn/ui + TanStack Query + TanStack Router + react-hook-form + zod + i18next
- **API**: NestJS 11 + Drizzle ORM + Postgres + BullMQ + Passport/JWT
- **Shared**: zod schemas + types in `packages/shared`
- **Infra**: Postgres 16 + Redis 7 + MinIO — all via Docker Compose
- **Auth**: email + password + JWT (magic-link planned)

## Layout

```
banyan/
├── apps/
│   ├── api/              # NestJS backend
│   └── web/              # Vite React SPA
├── packages/
│   └── shared/           # zod schemas + types
├── prototype/            # design handoff (runs standalone via python http.server)
├── compose.dev.yml       # postgres + redis + minio for local dev
├── turbo.json
├── pnpm-workspace.yaml
└── .env.example
```

## Google OAuth Login (Optional)

Allows employees to sign in with their Google account alongside email + password.

1. Create an **OAuth 2.0 Client ID** in [Google Cloud Console](https://console.cloud.google.com/) (type: **Web application**)
2. Add authorized redirect URI: `{API_URL}/auth/google/callback` (e.g. `http://localhost:3000/api/auth/google/callback`)
3. Set env vars in `.env`:
   - `GOOGLE_OAUTH_CLIENT_ID`
   - `GOOGLE_OAUTH_CLIENT_SECRET`
   - `GOOGLE_OAUTH_REDIRECT_URI`
4. Enable in admin: **Org Settings → Allow Google Login**

Google login only works if a `users` row with a matching email already exists (created via invite). It does not auto-create accounts.

## Local dev

Prereqs: Node 20+, pnpm 9, Docker.

```bash
cd banyan
cp .env.example .env            # edit secrets before first run
pnpm install
pnpm infra:up                    # postgres + redis + minio
pnpm --filter @hr/api db:generate
pnpm --filter @hr/api db:migrate
pnpm dev                         # starts api (:3000) + web (:5173) in parallel
```

- Web: http://localhost:5173
- API: http://localhost:3000/api/health
- API docs (Swagger): http://localhost:3000/docs
- MinIO console: http://localhost:9001

## Useful scripts

| Command                                       | What it does                              |
| --------------------------------------------- | ----------------------------------------- |
| `pnpm dev`                                    | Run api + web concurrently                |
| `pnpm build`                                  | Build all packages + apps                 |
| `pnpm typecheck`                              | Type-check everything                     |
| `pnpm infra:up` / `infra:down` / `infra:logs` | Control the dev docker stack              |
| `pnpm db:generate`                            | Generate Drizzle migration from schema.ts |
| `pnpm db:migrate`                             | Apply pending migrations                  |
| `pnpm db:studio`                              | Open Drizzle Studio                       |

## Prototype

The original design prototype lives in `prototype/`. Runs standalone — no build required.

```bash
cd prototype && python3 -m http.server 8080
# → http://localhost:8080/HR%20Portal.html
```

## Security notes

- Salary/NPWP/KTP/bank account: app-layer AES-256-GCM envelope encryption with master key in `SALARY_MASTER_KEY_BASE64` (deployed as Docker secret in prod).
- Append-only `salary_access_log` table records every read of sensitive fields.
- RBAC via CASL, mirrored frontend + backend from `packages/shared` ability definitions (to be added).

## License

Banyan is licensed under the [GNU Affero General Public License v3.0](LICENSE).
