CREATE TABLE IF NOT EXISTS resolver_links (
 id TEXT PRIMARY KEY,
 expires_at TEXT NOT NULL,
 payload TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS resolver_links_expiry ON resolver_links(expires_at);
