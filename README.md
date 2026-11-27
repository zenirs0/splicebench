# Splicebench

Splicebench is an MIT-licensed library for planning and editing AI video. It includes ten original prompts and two downloadable skills. The library, downloads, and guided setup are free. Verified accounts save onboarding answers and academy progress. The CMS is available to administrators.

## Run locally

From this directory, run:

```sh
docker compose up --build
```

Use [127.0.0.1:3000](http://127.0.0.1:3000) for the app and [127.0.0.1:8025](http://127.0.0.1:8025) for Mailpit. Sign up using a test email and open the verification message in Mailpit. Click the verification link and confirm on the page. The app provisions the schema and seeds missing content on startup. PostgreSQL data persists in the Compose volume.

To grant admin access to a verified local account, run `docker compose exec web node dist/cli.js admin you@example.test`. Then visit /admin in that account. Seed reruns preserve CMS edits.

For a native setup, use Node 24, PostgreSQL 17 and an SMTP service. Copy .env.example to .env and set a generated CSRF_SECRET, the database URL, and your SMTP settings. Run `npm ci`, `npm run build`, `npm run migrate`, `npm run seed`, then `npm start`. Run `npm test` after building. Tests use PGlite by default. Set TEST_DATABASE_URL to a disposable, empty PostgreSQL database to exercise the native driver as GitHub Actions does.

## Architecture

- src/app.ts owns server-rendered routes, authentication, authorization, and the CMS.
- src/security.ts provides password validation, signed CSRF tokens, cookie policy, and the PostgreSQL-backed rate limiter.
- content/schema.sql defines users, sessions, rate windows, prompts, skills, and academy progress. content/seed.json stores original Markdown.
- views contains EJS templates. styles/app.css builds through Tailwind. public/client.js handles copy and theme controls.
- src/content.ts sanitizes rendered Markdown and builds ZIPs with README.md, SKILL.md, manifest.json, and LICENSE.
- tests exercises the main flows and .github/workflows runs lint, build, and tests.

## Deploy

Build the Dockerfile and run it on a Node container host. Provision PostgreSQL and a transactional SMTP account. Run `node dist/cli.js migrate` and, if desired, `node dist/cli.js seed` as release jobs with the deployment environment. Set NODE_ENV=production, APP_URL to the exact HTTPS origin, DATABASE_URL to a TLS-enabled connection string, SMTP_URL, MAIL_FROM, and a random CSRF_SECRET shared across instances. Set PORT to the host's container port. Configure TRUST_PROXY only for known proxy addresses or CIDRs that overwrite forwarded headers. Route HTTPS traffic to the container and use /health for database readiness. Schedule `node dist/cli.js cleanup` to remove expired sessions and rate-limit rows. The Compose mail catcher and database password are local development settings.

## Security review before public deployment

Review TLS termination, trusted proxy ranges, database TLS and backups, and mail domain configuration. Exclude verification query strings, request bodies and cookies from proxy logs. The app stores hashes of verification and session tokens, rotates sessions and CSRF cookies on login, and enforces password hashing, verification expiry, per-IP rate limiting and admin checks. Review edge-level abuse limits for distributed requests and the SMTP provider's sending quotas. Admin actions are protected by the same session and CSRF controls. This edition includes email verification and resend. Account recovery and admin audit logs would require product workflows before broad production use.

The site uses original art, content and branding. The MIT licence covers the project source and original sample text. See CONTRIBUTING.md and CODE_OF_CONDUCT.md.
