ALTER TABLE users
  ADD COLUMN pronouns      text NOT NULL DEFAULT '' CHECK (length(pronouns) <= 40),
  ADD COLUMN custom_status text NOT NULL DEFAULT '' CHECK (length(custom_status) <= 80),
  ADD COLUMN banner_color  text CHECK (banner_color ~ '^#[0-9a-fA-F]{6}$'),
  ADD COLUMN accent_color  text CHECK (accent_color ~ '^#[0-9a-fA-F]{6}$'),
  ADD COLUMN banner_id     uuid;
