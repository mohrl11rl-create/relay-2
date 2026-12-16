CREATE EXTENSION IF NOT EXISTS pg_trgm;
CREATE EXTENSION IF NOT EXISTS citext;

CREATE TABLE users (
  id            uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  email         citext NOT NULL UNIQUE,
  username      citext NOT NULL UNIQUE CHECK (length(username) BETWEEN 3 AND 32),
  display_name  text   NOT NULL,
  password_hash text   NOT NULL,
  avatar_id     uuid,
  bio           text   NOT NULL DEFAULT '',
  status        text   NOT NULL DEFAULT 'online' CHECK (status IN ('online','idle','dnd','invisible')),
  created_at    timestamptz NOT NULL DEFAULT now()
);

-- Only a SHA-256 hash of each refresh token is stored. family_id links one login's rotations.
CREATE TABLE refresh_tokens (
  token_hash text PRIMARY KEY,
  user_id    uuid NOT NULL REFERENCES users ON DELETE CASCADE,
  family_id  uuid NOT NULL,
  expires_at timestamptz NOT NULL,
  revoked_at timestamptz
);
CREATE INDEX ON refresh_tokens (family_id);

CREATE TABLE servers (
  id          uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  name        text NOT NULL,
  owner_id    uuid NOT NULL REFERENCES users ON DELETE CASCADE,
  invite_code text NOT NULL UNIQUE,
  created_at  timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE server_members (
  server_id uuid NOT NULL REFERENCES servers ON DELETE CASCADE,
  user_id   uuid NOT NULL REFERENCES users ON DELETE CASCADE,
  joined_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (server_id, user_id)
);
CREATE INDEX ON server_members (user_id);

CREATE TABLE roles (
  id          uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  server_id   uuid NOT NULL REFERENCES servers ON DELETE CASCADE,
  name        text NOT NULL,
  color       text NOT NULL DEFAULT '#8b95a5',
  permissions integer NOT NULL DEFAULT 0,   -- bit field, see lib/permissions.ts
  position    integer NOT NULL DEFAULT 1,   -- higher outranks lower
  is_default  boolean NOT NULL DEFAULT false,
  UNIQUE (id, server_id)
);
CREATE UNIQUE INDEX one_default_role ON roles (server_id) WHERE is_default;

-- Composite keys make it impossible to give a member another server's role.
CREATE TABLE member_roles (
  server_id uuid NOT NULL,
  user_id   uuid NOT NULL,
  role_id   uuid NOT NULL,
  PRIMARY KEY (server_id, user_id, role_id),
  FOREIGN KEY (server_id, user_id) REFERENCES server_members ON DELETE CASCADE,
  FOREIGN KEY (role_id, server_id) REFERENCES roles (id, server_id) ON DELETE CASCADE
);

-- Direct messages are channels with type 'dm', so messaging features are shared.
CREATE TABLE channels (
  id         uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  server_id  uuid REFERENCES servers ON DELETE CASCADE,
  type       text NOT NULL CHECK (type IN ('text','voice','dm')),
  name       text NOT NULL DEFAULT '',
  dm_key     text UNIQUE,                  -- "lowId:highId", prevents duplicate DMs
  created_at timestamptz NOT NULL DEFAULT now(),
  CHECK ((type = 'dm') = (server_id IS NULL)),
  CHECK ((type = 'dm') = (dm_key IS NOT NULL))
);
CREATE INDEX ON channels (server_id);

CREATE TABLE dm_members (
  channel_id uuid NOT NULL REFERENCES channels ON DELETE CASCADE,
  user_id    uuid NOT NULL REFERENCES users ON DELETE CASCADE,
  PRIMARY KEY (channel_id, user_id)
);
CREATE INDEX ON dm_members (user_id);

CREATE TABLE messages (
  id          bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  channel_id  uuid NOT NULL REFERENCES channels ON DELETE CASCADE,
  author_id   uuid NOT NULL REFERENCES users ON DELETE CASCADE,
  content     text NOT NULL DEFAULT '' CHECK (length(content) <= 4000),
  reply_to_id bigint REFERENCES messages ON DELETE SET NULL,
  created_at  timestamptz NOT NULL DEFAULT now(),
  edited_at   timestamptz
);
CREATE INDEX ON messages (channel_id, id DESC);
CREATE INDEX messages_content_trgm ON messages USING gin (content gin_trgm_ops);

CREATE TABLE reactions (
  message_id bigint NOT NULL REFERENCES messages ON DELETE CASCADE,
  user_id    uuid NOT NULL REFERENCES users ON DELETE CASCADE,
  emoji      text NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (message_id, user_id, emoji)
);

CREATE TABLE attachments (
  id          uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  uploader_id uuid NOT NULL REFERENCES users ON DELETE CASCADE,
  message_id  bigint REFERENCES messages ON DELETE CASCADE,
  is_avatar   boolean NOT NULL DEFAULT false,
  name        text NOT NULL,
  mime        text NOT NULL,
  size        integer NOT NULL,
  created_at  timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX ON attachments (message_id);

CREATE TABLE notifications (
  id         bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  user_id    uuid NOT NULL REFERENCES users ON DELETE CASCADE,
  type       text NOT NULL CHECK (type IN ('mention','reply','dm')),
  message_id bigint NOT NULL REFERENCES messages ON DELETE CASCADE,
  read_at    timestamptz,
  created_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX ON notifications (user_id, id DESC);
