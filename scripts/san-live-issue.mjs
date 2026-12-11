import { execFile } from "node:child_process";
import { promisify } from "node:util";
import { pathToFileURL } from "node:url";

// 11/12 M4, định nghĩa lại theo TĐH: MỘT Issue nhãn "san-live" giữ lời hứa với khách về LỊCH + PHÒNG LIVE.
// Báo động khi khóa san-live-now (Worker jayt-san-live) cũ hơn 20 phút, 0 phiên trong lịch, hoặc link phòng hỏng.
// Chấm giá trong phiên là mục chờ nguồn riêng (chưa có nguồn giá hợp lệ), không làm Issue mở mãi.
const run = promisify(execFile);
const LABEL = "san-live";
const TITLE = "Săn live: lịch/phòng live cũ, rỗng, link hỏng hoặc giờ vàng 0 phiên đang live";
export const NOW_URL = "https://jayt-san-live.jaytran1009.workers.dev/now";
const STALE_MS = 20 * 60e3;
const ROOM_RE = /^https:\/\/live\.shopee\.vn\/(?:share\?from=plan&uid=\d+|p\/share\?from=live&session=\d+)$/;
const GO_PREFIX = "https://go.isclix.com/deep_link/7056405346456083290/";

function linkDung(s) {
  if (!ROOM_RE.test(String(s?.room_url || ""))) return false;
  const g = String(s?.go_url || "");
  if (!g.startsWith(GO_PREFIX)) return false;
  try { return new URL(g).searchParams.get("url") === s.room_url; } catch { return false; }
}

export function lyDoBaoDong(doc, now = Date.now()) {
  if (!doc || typeof doc !== "object") return ["KHONG_DOC_DUOC"];
  const out = [];
  const t = Date.parse(doc.observed_at || "");
  if (!Number.isFinite(t) || now - t > STALE_MS) out.push("CU");
  const ss = Array.isArray(doc.sessions) ? doc.sessions : [];
  if (!ss.length || !(Number(doc.counts?.total) > 0)) out.push("RONG");
  if (ss.some((s) => !linkDung(s))) out.push("LINK_HONG");
  // TĐH 11/12 19:40: khung 19:00–22:00 giờ VN có phiên đã tới giờ mà 0 phiên đang live quá 30 phút.
  const h = new Date(now + 7 * 3600e3).getUTCHours();
  const since = Date.parse(doc.no_live_since || "");
  if (h >= 19 && h < 22 && Number.isFinite(since) && now - since > 30 * 60e3) out.push("KHONG_LIVE_GIO_VANG");
  if (doc.live_check?.blocked) out.push("DO_PHONG_BI_CHAN");
  return out;
}

export const canBaoDong = (doc, now = Date.now()) => lyDoBaoDong(doc, now).length > 0;

export function issueBody(doc, now = Date.now(), runUrl = "") {
  const d = doc || {}, c = d.counts || {}, ss = Array.isArray(d.sessions) ? d.sessions : [];
  const hong = ss.filter((s) => !linkDung(s)).length;
  const ly = lyDoBaoDong(doc, now);
  return [
    `Đo ${new Date(now).toISOString()}. Khóa san-live-now quan sát lúc ${d.observed_at ?? "chưa có"}${d.last_error ? `, lỗi nguồn gần nhất: ${d.last_error}` : ""}.`,
    "",
    `- Đang phát: ${c.live ?? 0}`,
    `- Sắp tới: ${c.upcoming ?? 0}`,
    `- Link phòng đúng: ${ss.length - hong}/${ss.length}`,
    `- Lý do: ${ly.length ? ly.join(", ") : "không"}`,
    "",
    "Chuẩn: khóa tươi ≤ 20 phút, > 0 phiên trong lịch, mọi link phòng qua JayT tới đúng phòng live.shopee.vn. Issue tự đóng khi đạt.",
    "Chấm giá trong phiên: chờ nguồn giá hợp lệ (mục riêng, không tính vào Issue này).",
    runUrl ? `Lượt chạy: ${runUrl}` : ""
  ].join("\n").trim();
}

const gh = (args) => run("gh", args, { maxBuffer: 4e6 }).then((r) => r.stdout.trim());

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  let doc = null;
  try { const r = await fetch(process.env.SAN_LIVE_NOW_URL || NOW_URL, { headers: { "cache-control": "no-cache" } }); doc = r.ok ? await r.json() : null; } catch { doc = null; }
  const now = Date.now();
  const runUrl = process.env.GITHUB_RUN_ID ? `${process.env.GITHUB_SERVER_URL}/${process.env.GITHUB_REPOSITORY}/actions/runs/${process.env.GITHUB_RUN_ID}` : "";
  const ly = lyDoBaoDong(doc, now);
  console.log("SanLiveNow", JSON.stringify({ observed_at: doc?.observed_at ?? null, counts: doc?.counts ?? null, ly }));
  const open = JSON.parse((await gh(["issue", "list", "--label", LABEL, "--state", "open", "--json", "number", "--limit", "1"])) || "[]")[0];
  if (!ly.length) {
    if (open) await gh(["issue", "close", String(open.number), "--comment", "Lịch và phòng live đạt chuẩn.\n\n" + issueBody(doc, now, runUrl)]);
    console.log("SanLiveIssue OK", open ? "closed #" + open.number : "none");
  } else {
    await gh(["label", "create", LABEL, "--color", "D93F0B", "--force"]).catch(() => {});
    if (!open) console.log("SanLiveIssue opened", await gh(["issue", "create", "--label", LABEL, "--title", TITLE, "--body", issueBody(doc, now, runUrl)]));
    else {
      await gh(["issue", "edit", String(open.number), "--title", TITLE, "--body", issueBody(doc, now, runUrl)]);
      console.log("SanLiveIssue updated #" + open.number);
    }
  }
}
