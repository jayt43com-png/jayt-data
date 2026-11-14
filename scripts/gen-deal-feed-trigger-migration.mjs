// One-off generator (14/11): derives docs/rollback-deal-feed-trigger.sql (the trigger VERBATIM from schema.sql) and docs/migration-deal-feed-trigger-rotation.sql
// (same trigger with ONE block changed). Run: node scripts/gen-deal-feed-trigger-migration.mjs
import {readFileSync, writeFileSync, mkdirSync} from 'node:fs';
export const OLD_BLOCK = ` SELECT CASE WHEN EXISTS (SELECT 1 FROM deal_feed_runs WHERE run_id != NEW.run_id AND domain = NEW.domain)
  AND NEW.selected_rows * 2 < (SELECT MAX(selected_rows) FROM
   (SELECT selected_rows FROM deal_feed_runs WHERE run_id != NEW.run_id AND domain = NEW.domain ORDER BY rowid DESC LIMIT 7))
  THEN RAISE(ABORT, 'DEAL_SELECTED_ROWS_BELOW_HALF') END;`;
// 14/11: a rotating crawl selects a different number of deals per window, so "half of the best of the last 7" rejected healthy runs. The job-side gate
// (scripts/deal-feed-job.mjs selectedRowsOk: median / rotating window / floor) is the density check; SQL keeps an absolute floor of 10 selected rows
// whenever the domain has already published a real-size run (>= 20 selected), so a collapse is still refused here.
export const NEW_BLOCK = ` SELECT CASE WHEN NEW.selected_rows < 10 AND EXISTS (SELECT 1 FROM deal_feed_runs WHERE run_id != NEW.run_id AND domain = NEW.domain AND selected_rows >= 20)
  THEN RAISE(ABORT, 'DEAL_SELECTED_ROWS_BELOW_FLOOR') END;`;
export function extractTrigger(schema) {
 const start = schema.indexOf('CREATE TRIGGER IF NOT EXISTS publish_deal_feed'), end = schema.indexOf('\nEND;', start);
 if (start < 0 || end < 0) throw Error('TRIGGER_NOT_FOUND');
 return schema.slice(start, end + 5);
}
export function newTrigger(oldTrigger) {
 const normalized = oldTrigger.replace(/\r\n/g, '\n');
 if (normalized.split(OLD_BLOCK).length - 1 !== 1) throw Error('OLD_BLOCK_NOT_FOUND');
 return normalized.replace(OLD_BLOCK, NEW_BLOCK);
}
if (process.argv[1] && import.meta.url.endsWith(process.argv[1].replace(/\\/g, '/').split('/').pop())) {
 const schema = readFileSync('schema.sql', 'utf8').replace(/\r\n/g, '\n'), old = extractTrigger(schema);
 mkdirSync('docs', {recursive: true});
 writeFileSync('docs/rollback-deal-feed-trigger.sql', `-- ROLLBACK for the 14/11 deal-feed trigger migration: restores publish_deal_feed VERBATIM from schema.sql (before the change).
-- wrangler d1 execute jayt-data --remote --file docs/rollback-deal-feed-trigger.sql
DROP TRIGGER IF EXISTS publish_deal_feed;
${old}
`);
 writeFileSync('docs/migration-deal-feed-trigger-rotation.sql', `-- MIGRATION 14/11 (Chairman approved via Tong Dieu Hanh): publish_deal_feed for rotating crawls. ONE block changed (DEAL_SELECTED_ROWS_BELOW_HALF -> absolute floor).
-- wrangler d1 execute jayt-data --remote --file docs/migration-deal-feed-trigger-rotation.sql   (DROP + CREATE in one file: one request, no gap)
-- Rollback: docs/rollback-deal-feed-trigger.sql
DROP TRIGGER IF EXISTS publish_deal_feed;
${newTrigger(old)}
`);
 console.log('written');
}