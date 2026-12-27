-- v33: Estati (statuses: text, image, video) with 24h expiry and view tracking
CREATE TABLE IF NOT EXISTS statuses (
  id TEXT PRIMARY KEY,
  user_id INTEGER NOT NULL,
  kind TEXT NOT NULL CHECK (kind IN ('text', 'image', 'video')),
  text_content TEXT DEFAULT '',
  bg_color TEXT DEFAULT '#0C1C36',
  media_key TEXT,
  media_mime TEXT,
  media_size INTEGER DEFAULT 0,
  visibility TEXT NOT NULL DEFAULT 'all' CHECK (visibility IN ('all', 'contacts')),
  created_at INTEGER NOT NULL,
  expires_at INTEGER NOT NULL
);

CREATE INDEX IF NOT EXISTS idx_statuses_expires ON statuses(expires_at);
CREATE INDEX IF NOT EXISTS idx_statuses_user_created ON statuses(user_id, created_at DESC);

CREATE TABLE IF NOT EXISTS status_views (
  status_id TEXT NOT NULL,
  viewer_id INTEGER NOT NULL,
  viewed_at INTEGER NOT NULL,
  PRIMARY KEY (status_id, viewer_id)
);
