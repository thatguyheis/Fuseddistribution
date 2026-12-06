-- Allow TikTok posts (C1994 Buffer has Instagram, Facebook, TikTok; YouTube was removed 2026-11-30).
-- SQLite cannot alter a CHECK constraint, so the table is rebuilt with its rows kept.
CREATE TABLE publish_posts_new (
  video_id TEXT NOT NULL REFERENCES publish_videos(id),
  service TEXT NOT NULL CHECK (service IN ('youtube', 'instagram', 'facebook', 'tiktok')),
  client_id TEXT NOT NULL REFERENCES clients(id),
  post_id TEXT,
  due_at TEXT NOT NULL,
  status TEXT NOT NULL,
  created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%SZ', 'now')),
  PRIMARY KEY (video_id, service)
);
INSERT INTO publish_posts_new (video_id, service, client_id, post_id, due_at, status, created_at)
  SELECT video_id, service, client_id, post_id, due_at, status, created_at FROM publish_posts;
DROP TABLE publish_posts;
ALTER TABLE publish_posts_new RENAME TO publish_posts;
CREATE INDEX publish_posts_post ON publish_posts (post_id);
