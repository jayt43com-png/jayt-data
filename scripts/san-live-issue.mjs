import { execFile } from "node:child_process";
import { promisify } from "node:util";
import { readFile } from "node:fs/promises";
import { pathToFileURL } from "node:url";

// 11/12 M4 (luật 3, cùng mẫu deal-floor): một Issue duy nhất nhãn "san-live". Chưa chấm được phiên live nào
// (chờ đầu vào, nguồn chặn, 0 dòng, tệp hỏng) thì mở một lần, các lượt sau chỉ sửa thân bài; chấm được > 0 phiên thì đóng.
// Workflow vẫn xanh khi đã có báo động thật; chỉ đỏ khi dữ liệu hỏng hoặc bộ báo động hỏng.
const run = promisify(execFile);
const LABEL = "san-live";

export function canBaoDong(st) {
  if (!st || typeof st !== "object") return true;
  if (st.ok !== true) return true;
  return !(Number(st.daXem) > 0);
}

export function issueBody(st, runUrl) {
  const s = st || {};
  return [
    `Đo ${s.evaluatedAt ?? "?"}. Trạng thái: ${s.trangThai ?? (s.ok ? "OK" : "LOI")} (mã ${s.exitCode ?? "?"}).`,
    "",
    `- Phiên đã chấm: ${s.daXem ?? 0}`,
    `- Phiên giữ (MUA/CHỜ): ${s.giu ?? 0}`,
    `- Phiên bỏ: ${s.bo ?? 0}`,
    `- Lý do: ${s.lyDo ?? "không ghi"}`,
    "",
    "Chuẩn: mỗi lượt phải chấm > 0 phiên live thật (link phòng live qua JayT, gian chính hãng, giá live so lịch sử 30/90 ngày). Issue tự đóng khi đạt.",
    runUrl ? `Lượt chạy: ${runUrl}` : ""
  ].join("\n").trim();
}

const gh = (args) => run("gh", args, { maxBuffer: 4e6 }).then((r) => r.stdout.trim());

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  let st = null;
  try { st = JSON.parse(await readFile(process.argv[2], "utf8")); } catch { st = null; }
  const runUrl = process.env.GITHUB_RUN_ID ? `${process.env.GITHUB_SERVER_URL}/${process.env.GITHUB_REPOSITORY}/actions/runs/${process.env.GITHUB_RUN_ID}` : "";
  const open = JSON.parse((await gh(["issue", "list", "--label", LABEL, "--state", "open", "--json", "number", "--limit", "1"])) || "[]")[0];
  if (!canBaoDong(st)) {
    if (open) await gh(["issue", "close", String(open.number), "--comment", "Đã chấm được phiên live thật.\n\n" + issueBody(st, runUrl)]);
    console.log("SanLiveIssue OK", open ? "closed #" + open.number : "none");
  } else {
    await gh(["label", "create", LABEL, "--color", "D93F0B", "--force"]).catch(() => {});
    if (!open) console.log("SanLiveIssue opened", await gh(["issue", "create", "--label", LABEL, "--title", "Săn live: chưa chấm được phiên live nào", "--body", issueBody(st, runUrl)]));
    else {
      await gh(["issue", "edit", String(open.number), "--body", issueBody(st, runUrl)]);
      console.log("SanLiveIssue updated #" + open.number);
    }
  }
}
