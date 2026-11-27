BEGIN;
SELECT pg_advisory_xact_lock(41267136);
CREATE TABLE IF NOT EXISTS users (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  email text UNIQUE NOT NULL,
  password_hash text NOT NULL,
  verified_at timestamptz,
  verification_hash text UNIQUE,
  verification_expires timestamptz,
  role text NOT NULL DEFAULT 'member' CHECK (role IN ('member', 'admin')),
  onboarding JSONB NOT NULL DEFAULT '{}',
  onboarding_step integer NOT NULL DEFAULT 1 CHECK (onboarding_step BETWEEN 1 AND 5),
  created_at timestamptz NOT NULL DEFAULT now()
);
CREATE TABLE IF NOT EXISTS sessions (
  token_hash text PRIMARY KEY,
  user_id uuid NOT NULL REFERENCES users ON DELETE CASCADE,
  expires_at timestamptz NOT NULL
);
CREATE INDEX IF NOT EXISTS sessions_expiry ON sessions(expires_at);
CREATE TABLE IF NOT EXISTS rate_windows (
  key text PRIMARY KEY,
  hits integer NOT NULL,
  expires_at timestamptz NOT NULL
);
CREATE INDEX IF NOT EXISTS rate_windows_expiry ON rate_windows(expires_at);
CREATE TABLE IF NOT EXISTS prompts (
  slug text PRIMARY KEY,
  title text NOT NULL,
  category text NOT NULL,
  summary text NOT NULL,
  body text NOT NULL,
  updated_at timestamptz NOT NULL DEFAULT now()
);
CREATE TABLE IF NOT EXISTS skills (
  slug text PRIMARY KEY,
  title text NOT NULL,
  category text NOT NULL,
  summary text NOT NULL,
  body text NOT NULL,
  updated_at timestamptz NOT NULL DEFAULT now()
);
CREATE TABLE IF NOT EXISTS academy_progress (
  user_id uuid NOT NULL REFERENCES users ON DELETE CASCADE,
  skill_slug text NOT NULL REFERENCES skills ON DELETE CASCADE,
  step integer NOT NULL CHECK (step BETWEEN 1 AND 4),
  PRIMARY KEY (user_id, skill_slug, step)
);
COMMIT;
