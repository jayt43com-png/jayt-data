import fs from "node:fs/promises";
import path from "node:path";
import { pathToFileURL } from "node:url";
import {
  DEFAULT_GATE_CONFIG,
  chamNhieuPhien,
  kiemTraChongRotDuLieu,
  mergeGateConfig,
  phatHienChanNguon
} from "./lib/san-live-m3-m4.mjs";

export const EXIT_CODES = Object.freeze({
  OK: 0,
  ZERO_ROWS_OR_EMPTY: 1,
  SOURCE_BLOCKED: 2,
  ZERO_KEPT_STRICT: 3,
  INVALID_INPUT: 4,
  NO_INPUT_WAITING: 5
});

export function parseCliArgs(argv) {
  const args = Array.isArray(argv) ? argv : [];
  const opts = {};
  for (let i = 0; i < args.length; i += 1) {
    const token = args[i];
    if (token === "--config" && args[i + 1]) {
      opts.configPath = args[++i];
    } else if (token === "--input" && args[i + 1]) {
      opts.inputPath = args[++i];
    } else if (token === "--source-url" && args[i + 1]) {
      opts.sourceUrl = args[++i];
    } else if (token === "--output" && args[i + 1]) {
      opts.outputPath = args[++i];
    } else if (token === "--sql-out" && args[i + 1]) {
      opts.sqlPath = args[++i];
    } else if (token === "--last-good" && args[i + 1]) {
      opts.lastGoodPath = args[++i];
    } else if (token === "--status-out" && args[i + 1]) {
      opts.statusPath = args[++i];
    } else if (token === "--now" && args[i + 1]) {
      opts.now = args[++i];
    } else if (token === "--fail-on-zero-kept") {
      opts.failOnZeroKept = true;
    } else if (token === "--allow-drop") {
      opts.allowDrop = true;
    } else if (token === "--dry-run") {
      opts.dryRun = true;
    }
  }
  return opts;
}

export function extractSessionsFromPayload(payload) {
  if (Array.isArray(payload)) return payload;
  if (!payload || typeof payload !== "object") return null;
  if (Array.isArray(payload.sessions)) return payload.sessions;
  if (Array.isArray(payload.liveSchedule)) return payload.liveSchedule;
  if (Array.isArray(payload.items)) return payload.items;
  if (Array.isArray(payload.data)) return payload.data;
  if (payload.data && typeof payload.data === "object" && Array.isArray(payload.data.list)) {
    return payload.data.list;
  }
  return null;
}

function sqlString(value) {
  if (value === null || value === undefined) return "NULL";
  const clean = String(value).replace(/\0/g, "").replace(/'/g, "''");
  return `'${clean}'`;
}

function sqlNumber(value) {
  if (typeof value !== "number" || !Number.isFinite(value)) return "NULL";
  return String(value);
}

export function taoSqlLiveVerdict(ketQua, evaluatedAt) {
  if (!Array.isArray(ketQua) || ketQua.length === 0) return "";
  const tsSql = sqlString(evaluatedAt);
  const statements = [];

  for (let i = 0; i < ketQua.length; i += 1) {
    const row = ketQua[i];
    const ct = row?.chiTiet || {};
    const sessionId = ct.sessionId || `unknown-session-${i + 1}`;
    const itemId = ct.itemId || "default";

    statements.push(
      `INSERT INTO live_verdict (session_id, item_id, platform, shop_id, giu, nhan, ly_do, can_cu, da_xem, live_price, final_price, median_30d, low_90d, discount_ratio, discount_vnd, evaluated_at) VALUES (${sqlString(sessionId)}, ${sqlString(itemId)}, ${sqlString(ct.san)}, ${sqlString(ct.shopId)}, ${row.giu ? 1 : 0}, ${sqlString(row.nhan)}, ${sqlString(row.lyDo)}, ${sqlString(row.canCu)}, ${sqlNumber(row.daXem)}, ${sqlNumber(ct.giaLive)}, ${sqlNumber(ct.giaSauMa)}, ${sqlNumber(ct.giaTrungVi30Ngay)}, ${sqlNumber(ct.giaThapNhat90Ngay)}, ${sqlNumber(ct.phanTramGiamThat)}, ${sqlNumber(ct.soTienBotSauMa)}, ${tsSql}) ON CONFLICT(session_id, item_id) DO UPDATE SET platform=excluded.platform, shop_id=excluded.shop_id, giu=excluded.giu, nhan=excluded.nhan, ly_do=excluded.ly_do, can_cu=excluded.can_cu, da_xem=excluded.da_xem, live_price=excluded.live_price, final_price=excluded.final_price, median_30d=excluded.median_30d, low_90d=excluded.low_90d, discount_ratio=excluded.discount_ratio, discount_vnd=excluded.discount_vnd, evaluated_at=excluded.evaluated_at;`
    );
  }

  return `${statements.join("\n")}\n`;
}

async function readJsonSafe(filePath, fsImpl) {
  try {
    const raw = await fsImpl.readFile(filePath, "utf8");
    return { ok: true, data: JSON.parse(raw) };
  } catch (err) {
    return { ok: false, error: err };
  }
}

async function writeTextEnsureDir(filePath, content, fsImpl) {
  await fsImpl.mkdir(path.dirname(filePath), { recursive: true });
  await fsImpl.writeFile(filePath, content, "utf8");
}

async function writeStatus(statusPath, payload, fsImpl) {
  if (!statusPath) return;
  await writeTextEnsureDir(statusPath, `${JSON.stringify(payload, null, 2)}\n`, fsImpl);
}

export async function runJob(options = {}) {
  const fsImpl = options.fsImpl || fs;
  const fetchImpl = options.fetchImpl || globalThis.fetch;
  const logger = options.logger || console;
  const nowDate = options.now ? new Date(options.now) : new Date();
  const evaluatedAt = Number.isFinite(nowDate.getTime())
    ? nowDate.toISOString()
    : new Date().toISOString();

  const configPath = options.configPath || "config/san-live-gate.json";
  const inputPath = options.inputPath || "state/out/live-sessions-input.json";
  const sourceUrl = options.sourceUrl || "";
  const outputPath = options.outputPath || "state/out/live-verdict.json";
  const sqlPath = options.sqlPath || "state/out/live-verdict.sql";
  const lastGoodPath = options.lastGoodPath || "state/out/live-verdict.last-good.json";
  const statusPath = options.statusPath || "state/out/live-verdict-status.json";
  const dryRun = Boolean(options.dryRun);
  const allowDrop = Boolean(options.allowDrop);
  const failOnZeroKept = Boolean(options.failOnZeroKept);

  let config = mergeGateConfig(DEFAULT_GATE_CONFIG);
  const cfgRead = await readJsonSafe(configPath, fsImpl);
  if (cfgRead.ok && cfgRead.data && typeof cfgRead.data === "object") {
    config = mergeGateConfig(cfgRead.data);
  }

  let rawPayload = null;

  if (sourceUrl) {
    if (typeof fetchImpl !== "function") {
      const msg = "Môi trường chạy không hỗ trợ fetch để đọc nguồn HTTP";
      logger.error(msg);
      await writeStatus(statusPath, { ok: false, exitCode: EXIT_CODES.SOURCE_BLOCKED, evaluatedAt, lyDo: msg }, fsImpl);
      return { exitCode: EXIT_CODES.SOURCE_BLOCKED, lyDo: msg };
    }

    let resp;
    try {
      resp = await fetchImpl(sourceUrl, {
        method: "GET",
        headers: {
          "user-agent": "JayT-SanLive-M3M4/1.0 (+https://jayt.vn)",
          accept: "application/json, text/plain;q=0.9"
        },
        signal: typeof AbortSignal?.timeout === "function" ? AbortSignal.timeout(15000) : undefined
      });
    } catch (err) {
      const msg = `Không đọc được nguồn HTTP (${err?.message || "lỗi mạng"}), dừng sạch và giữ bản tốt gần nhất`;
      logger.error(msg);
      await writeStatus(statusPath, { ok: false, exitCode: EXIT_CODES.SOURCE_BLOCKED, evaluatedAt, sourceUrl, lyDo: msg }, fsImpl);
      return { exitCode: EXIT_CODES.SOURCE_BLOCKED, lyDo: msg };
    }

    const bodyText = await resp.text();
    const blockCheck = phatHienChanNguon({
      status: resp.status,
      headers: resp.headers,
      body: bodyText
    });

    if (blockCheck.biChan) {
      logger.error(blockCheck.lyDo);
      await writeStatus(
        statusPath,
        {
          ok: false,
          exitCode: EXIT_CODES.SOURCE_BLOCKED,
          evaluatedAt,
          sourceUrl,
          httpStatus: resp.status,
          loaiChan: blockCheck.loai,
          lyDo: blockCheck.lyDo
        },
        fsImpl
      );
      return { exitCode: EXIT_CODES.SOURCE_BLOCKED, lyDo: blockCheck.lyDo };
    }

    if (!resp.ok) {
      const msg = `Nguồn HTTP lỗi trạng thái ${resp.status}, dừng sạch và giữ bản tốt gần nhất`;
      logger.error(msg);
      await writeStatus(statusPath, { ok: false, exitCode: EXIT_CODES.SOURCE_BLOCKED, evaluatedAt, sourceUrl, httpStatus: resp.status, lyDo: msg }, fsImpl);
      return { exitCode: EXIT_CODES.SOURCE_BLOCKED, lyDo: msg };
    }

    try {
      rawPayload = JSON.parse(bodyText);
    } catch {
      const msg = "Nguồn HTTP không trả về JSON hợp lệ, dừng sạch và giữ bản tốt gần nhất";
      logger.error(msg);
      await writeStatus(statusPath, { ok: false, exitCode: EXIT_CODES.INVALID_INPUT, evaluatedAt, sourceUrl, lyDo: msg }, fsImpl);
      return { exitCode: EXIT_CODES.INVALID_INPUT, lyDo: msg };
    }
  } else {
    const fileRead = await readJsonSafe(inputPath, fsImpl);
    if (!fileRead.ok && fileRead.error?.code === "ENOENT") {
      // 11/12 M4: lịch 30 phút chạy trên checkout sạch, chưa có bước nào tạo tệp phiên live (M2 chỉ ghi D1 khi có phiên).
      // Đây là trạng thái chờ đầu vào, không phải dữ liệu hỏng: mã riêng để workflow xanh mà vẫn báo đúng.
      const msg = `Chưa có tệp phiên live ${inputPath}: chưa có nguồn bàn giao phiên + giá cho M3/M4, chưa chấm phiên nào`;
      logger.error(msg);
      await writeStatus(statusPath, { ok: false, trangThai: "CHO_DAU_VAO", exitCode: EXIT_CODES.NO_INPUT_WAITING, evaluatedAt, inputPath, daXem: 0, giu: 0, bo: 0, lyDo: msg }, fsImpl);
      return { exitCode: EXIT_CODES.NO_INPUT_WAITING, lyDo: msg };
    }
    if (!fileRead.ok) {
      const msg = `Không đọc được tệp đầu vào ${inputPath} (${fileRead.error?.code || fileRead.error?.message || "lỗi đọc tệp"})`;
      logger.error(msg);
      await writeStatus(statusPath, { ok: false, exitCode: EXIT_CODES.INVALID_INPUT, evaluatedAt, inputPath, lyDo: msg }, fsImpl);
      return { exitCode: EXIT_CODES.INVALID_INPUT, lyDo: msg };
    }
    rawPayload = fileRead.data;
  }

  const sessions = extractSessionsFromPayload(rawPayload);
  if (sessions === null) {
    const msg = "Cấu trúc dữ liệu đầu vào không chứa danh sách phiên hợp lệ";
    logger.error(msg);
    await writeStatus(statusPath, { ok: false, exitCode: EXIT_CODES.INVALID_INPUT, evaluatedAt, lyDo: msg }, fsImpl);
    return { exitCode: EXIT_CODES.INVALID_INPUT, lyDo: msg };
  }

  if (sessions.length === 0) {
    const msg = "Nguồn trả về 0 phiên (0 dòng), dừng sạch và giữ nguyên bản tốt gần nhất";
    logger.error(msg);
    await writeStatus(statusPath, { ok: false, exitCode: EXIT_CODES.ZERO_ROWS_OR_EMPTY, evaluatedAt, daXem: 0, giu: 0, bo: 0, lyDo: msg }, fsImpl);
    return { exitCode: EXIT_CODES.ZERO_ROWS_OR_EMPTY, lyDo: msg };
  }

  const summary = chamNhieuPhien(sessions, { config, now: evaluatedAt });

  const lastGoodRead = await readJsonSafe(lastGoodPath, fsImpl);
  if (!allowDrop && lastGoodRead.ok) {
    const guard = kiemTraChongRotDuLieu(summary, lastGoodRead.data, config.maxDropRatioGuard);
    if (!guard.choPhepGhi) {
      logger.error(guard.lyDo);
      await writeStatus(
        statusPath,
        {
          ok: false,
          exitCode: EXIT_CODES.SOURCE_BLOCKED,
          evaluatedAt,
          daXem: summary.daXem,
          giu: summary.giu,
          bo: summary.bo,
          lyDo: guard.lyDo
        },
        fsImpl
      );
      return { exitCode: EXIT_CODES.SOURCE_BLOCKED, lyDo: guard.lyDo, summary };
    }
  }

  const outputPayload = {
    evaluatedAt,
    tomTat: summary.tomTat,
    daXem: summary.daXem,
    giu: summary.giu,
    bo: summary.bo,
    danhSachGiu: summary.danhSachGiu,
    danhSachBo: summary.danhSachBo,
    ketQua: summary.ketQua
  };

  if (!dryRun) {
    const jsonText = `${JSON.stringify(outputPayload, null, 2)}\n`;
    await writeTextEnsureDir(outputPath, jsonText, fsImpl);
    await writeTextEnsureDir(lastGoodPath, jsonText, fsImpl);
    if (sqlPath) {
      const sqlText = taoSqlLiveVerdict(summary.ketQua, evaluatedAt);
      await writeTextEnsureDir(sqlPath, sqlText, fsImpl);
    }
  }

  const exitCode =
    failOnZeroKept && summary.giu === 0 ? EXIT_CODES.ZERO_KEPT_STRICT : EXIT_CODES.OK;

  await writeStatus(
    statusPath,
    {
      ok: exitCode === EXIT_CODES.OK,
      exitCode,
      evaluatedAt,
      dryRun,
      tomTat: summary.tomTat,
      daXem: summary.daXem,
      giu: summary.giu,
      bo: summary.bo
    },
    fsImpl
  );

  logger.log(`[san-live-m3-m4] ${summary.tomTat} (dryRun=${dryRun})`);
  return { exitCode, summary, outputPayload };
}

const isDirectRun =
  typeof process.argv[1] === "string" &&
  pathToFileURL(path.resolve(process.argv[1])).href === import.meta.url;

if (isDirectRun) {
  const cli = parseCliArgs(process.argv.slice(2));
  const result = await runJob({
    configPath: cli.configPath || process.env.SAN_LIVE_GATE_CONFIG || "config/san-live-gate.json",
    inputPath: cli.inputPath || process.env.SAN_LIVE_INPUT_PATH || "state/out/live-sessions-input.json",
    sourceUrl: cli.sourceUrl || process.env.SAN_LIVE_SOURCE_URL || "",
    outputPath: cli.outputPath || process.env.SAN_LIVE_OUTPUT_PATH || "state/out/live-verdict.json",
    sqlPath: cli.sqlPath || process.env.SAN_LIVE_SQL_PATH || "state/out/live-verdict.sql",
    lastGoodPath: cli.lastGoodPath || process.env.SAN_LIVE_LAST_GOOD_PATH || "state/out/live-verdict.last-good.json",
    statusPath: cli.statusPath || process.env.SAN_LIVE_STATUS_PATH || "state/out/live-verdict-status.json",
    now: cli.now || process.env.SAN_LIVE_NOW || "",
    dryRun: cli.dryRun || process.env.SAN_LIVE_DRY_RUN === "1" || process.env.SAN_LIVE_DRY_RUN === "true",
    allowDrop: cli.allowDrop || process.env.SAN_LIVE_ALLOW_DROP === "1",
    failOnZeroKept: cli.failOnZeroKept || process.env.SAN_LIVE_FAIL_ON_ZERO_KEPT === "1"
  });
  process.exitCode = result.exitCode;
}
