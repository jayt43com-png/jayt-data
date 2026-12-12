// thu-muc-rieng.mjs (12/12 M1, TĐH): thư mục tạm chứa khóa.
// Gốc sự cố: cloud-feed-jobs đặt .tmp-cloud-private-*/collector.env trong state/cloud (được cache và đóng gói), `timeout 600`
// gửi SIGTERM nên khối finally không chạy -> 33 tệp có khóa nằm lại trong state và lên release công khai.
// Nay: đặt ở thư mục tạm của hệ điều hành (ngoài mọi đường dẫn cache/artifact), xóa khi xong, khi thoát và khi bị ngắt.
import {mkdtemp, readdir, rm} from 'node:fs/promises';
import {rmSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join} from 'node:path';

const live = new Set();
const SIGNALS = {SIGINT: 130, SIGTERM: 143, SIGHUP: 129};
let armed = false;

const dropAll = () => { for (const dir of live) { try { rmSync(dir, {recursive: true, force: true}); } catch { /* thư mục đã mất */ } } live.clear(); };
const handlers = Object.fromEntries(Object.entries(SIGNALS).map(([signal, code]) => [signal, () => { dropAll(); process.exit(code); }]));
function arm() {
 if (armed) return;
 armed = true;
 process.on('exit', dropAll);
 for (const [signal, handler] of Object.entries(handlers)) process.on(signal, handler);
}
function disarm() {
 if (!armed || live.size) return;
 armed = false;
 process.off('exit', dropAll);
 for (const [signal, handler] of Object.entries(handlers)) process.off(signal, handler);
}

export async function privateDirectory(prefix = 'jayt-rieng-') {
 const dir = await mkdtemp(join(tmpdir(), prefix));
 live.add(dir);
 arm();
 return {dir, async cleanup() { await rm(dir, {recursive: true, force: true}); live.delete(dir); disarm(); }};
}

/** Dọn thư mục tạm của bản mã cũ còn sót trong state (khôi phục từ cache cũ). Trả số thư mục đã xóa. */
export async function sweepLegacyPrivate(root) {
 let names = [];
 try { names = (await readdir(root)).filter(name => name.startsWith('.tmp-cloud-private-')); } catch { return 0; }
 for (const name of names) await rm(join(root, name), {recursive: true, force: true});
 return names.length;
}
