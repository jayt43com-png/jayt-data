// Snapshot and private redirect registry are one atomic publication in existing D1.
export const SNAPSHOT_TABLE = `CREATE TABLE IF NOT EXISTS site_snapshot_current (
 id INTEGER PRIMARY KEY CHECK (id = 1), generated_at TEXT NOT NULL, payload TEXT NOT NULL
)`;
export const SNAPSHOT_READ = 'SELECT payload FROM site_snapshot_current WHERE id = 1';
export const SNAPSHOT_WRITE = `INSERT INTO site_snapshot_current (id, generated_at, payload) VALUES (1, ?, ?)
 ON CONFLICT(id) DO UPDATE SET generated_at = excluded.generated_at, payload = excluded.payload
 WHERE excluded.generated_at >= site_snapshot_current.generated_at`;
