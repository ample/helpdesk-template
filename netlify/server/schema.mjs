// Generated from db/schema.sql — bundled into the server so it can self-initialize.
export default `-- Idempotent schema (CREATE ... IF NOT EXISTS). CHECK constraints mirror src/lib/validation.ts.
CREATE TABLE IF NOT EXISTS tickets (
  id                 uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  title              text NOT NULL CHECK (length(btrim(title)) > 0),
  body               text NOT NULL DEFAULT '',
  requester_name     text NOT NULL DEFAULT '',
  requester_email    text NOT NULL DEFAULT '',
  source             text NOT NULL DEFAULT 'web' CHECK (source IN ('web', 'email', 'api')),
  status             text NOT NULL DEFAULT 'new' CHECK (status IN ('new', 'in_progress', 'answered', 'closed')),
  category           text NOT NULL DEFAULT 'other' CHECK (category IN ('billing', 'bug', 'how-to', 'account', 'refund', 'other')),
  priority           text NOT NULL DEFAULT 'normal' CHECK (priority IN ('low', 'normal', 'high')),
  tags               text[] NOT NULL DEFAULT '{}',
  needs_human        boolean NOT NULL DEFAULT false,
  auto_handled       boolean NOT NULL DEFAULT false,
  first_responded_at timestamptz,
  created_at         timestamptz NOT NULL DEFAULT now(),
  updated_at         timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS tickets_status_idx ON tickets (status);
CREATE INDEX IF NOT EXISTS tickets_created_idx ON tickets (created_at DESC);

CREATE TABLE IF NOT EXISTS replies (
  id         uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  seq        bigserial NOT NULL,
  ticket_id  uuid NOT NULL REFERENCES tickets (id) ON DELETE CASCADE,
  author     text NOT NULL CHECK (author IN ('automation', 'staff', 'requester')),
  body       text NOT NULL DEFAULT '',
  created_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS replies_ticket_idx ON replies (ticket_id, seq);

-- Append-only audit trail: the app never UPDATEs or DELETEs rows here.
CREATE TABLE IF NOT EXISTS ticket_activity (
  id         uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  seq        bigserial NOT NULL,
  ticket_id  uuid NOT NULL REFERENCES tickets (id) ON DELETE CASCADE,
  kind       text NOT NULL CHECK (kind IN ('automation', 'staff', 'requester', 'system')),
  message    text NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS activity_ticket_idx ON ticket_activity (ticket_id, seq);

CREATE TABLE IF NOT EXISTS routing_rules (
  id         uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  seq        bigserial NOT NULL,
  name       text NOT NULL CHECK (length(btrim(name)) > 0),
  match_type text NOT NULL DEFAULT 'keyword' CHECK (match_type IN ('keyword', 'regex')),
  pattern    text NOT NULL CHECK (length(btrim(pattern)) > 0),
  category   text NOT NULL CHECK (category IN ('billing', 'bug', 'how-to', 'account', 'refund', 'other')),
  priority   text NOT NULL DEFAULT 'normal' CHECK (priority IN ('low', 'normal', 'high')),
  tags       text[] NOT NULL DEFAULT '{}',
  position   integer NOT NULL DEFAULT 100,
  enabled    boolean NOT NULL DEFAULT true,
  hits       integer NOT NULL DEFAULT 0,
  created_at timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS faq_entries (
  id          uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  seq         bigserial NOT NULL,
  question    text NOT NULL CHECK (length(btrim(question)) > 0),
  answer      text NOT NULL CHECK (length(btrim(answer)) > 0),
  keywords    text NOT NULL CHECK (length(btrim(keywords)) > 0),
  min_matches integer NOT NULL DEFAULT 2 CHECK (min_matches >= 1),
  enabled     boolean NOT NULL DEFAULT true,
  hits        integer NOT NULL DEFAULT 0,
  created_at  timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS flag_rules (
  id         uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  seq        bigserial NOT NULL,
  name       text NOT NULL CHECK (length(btrim(name)) > 0),
  kind       text NOT NULL CHECK (kind IN ('keyword', 'sentiment', 'sla')),
  terms      text NOT NULL DEFAULT '',
  sla_hours  integer NOT NULL DEFAULT 24 CHECK (sla_hours >= 1),
  enabled    boolean NOT NULL DEFAULT true,
  hits       integer NOT NULL DEFAULT 0,
  created_at timestamptz NOT NULL DEFAULT now()
);
`;
