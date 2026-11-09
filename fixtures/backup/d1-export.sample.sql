PRAGMA defer_foreign_keys=TRUE;
CREATE TABLE data_runs (id INTEGER PRIMARY KEY AUTOINCREMENT, status TEXT NOT NULL, finished_at TEXT);
INSERT INTO "data_runs" ("id","status","finished_at") VALUES(1,'PUBLISHED','2026-11-08T10:00:00Z');
INSERT INTO "data_runs" ("id","status","finished_at") VALUES(2,'PUBLISHED','2026-11-08T12:00:00Z');
CREATE TABLE deal_feed (id TEXT PRIMARY KEY, platform TEXT NOT NULL, observed_at TEXT NOT NULL);
INSERT INTO "deal_feed" ("id","platform","observed_at") VALUES('sample-1','tiki','2026-11-08T11:00:00Z');
CREATE INDEX idx_deal_feed_platform ON deal_feed (platform);
