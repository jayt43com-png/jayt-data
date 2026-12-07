import { readFile } from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

import {
  DEFAULT_STATE_PATH,
  buildTelegramCaption,
  getVietnamTimeParts,
  redactSecrets,
  resolveEffectiveStatePath,
  sendTelegramPost,
} from './gui-telegram-kem-anh.mjs';

export const WEEKLY_SCHEDULE_VN = [
  {
    slotId: 't2-hop-cho-dau-tuan',
    dayOfWeek: 1,
    dayLabel: 'Thứ 2',
    timeVn: '08:30',
    title: 'HỌP CHỢ ĐẦU TUẦN ĐÀ NẴNG',
  },
  {
    slotId: 't3-ca-phe-trua-da-nang',
    dayOfWeek: 2,
    dayLabel: 'Thứ 3',
    timeVn: '11:30',
    title: 'KÈO CÀ PHÊ & TRƯA ĐÀ NẴNG',
  },
  {
    slotId: 't4-hoi-gia-day-so-keo',
    dayOfWeek: 3,
    dayLabel: 'Thứ 4',
    timeVn: '20:00',
    title: 'HỎI GIÁ ĐÁY & SO KÈO 2 MÓN',
  },
  {
    slotId: 't5-ghep-ma-vi-ngan-hang',
    dayOfWeek: 4,
    dayLabel: 'Thứ 5',
    timeVn: '19:30',
    title: 'HƯỚNG DẪN GHÉP MÃ VÍ & NGÂN HÀNG',
  },
  {
    slotId: 't6-hop-cho-ve-phim',
    dayOfWeek: 5,
    dayLabel: 'Thứ 6',
    timeVn: '16:00',
    title: 'HỌP CHỢ CUỐI TUẦN & KÈO VÉ PHIM ĐÀ NẴNG',
  },
  {
    slotId: 't7-do-tro-sach-duoi-200k',
    dayOfWeek: 6,
    dayLabel: 'Thứ 7',
    timeVn: '10:00',
    title: 'ĐỒ PHÒNG TRỌ & SÁCH CHÍNH HÃNG DƯỚI 200K',
  },
  {
    slotId: 'cn-tong-ket-5-mon',
    dayOfWeek: 0,
    dayLabel: 'Chủ nhật',
    timeVn: '20:00',
    title: 'TỔNG KẾT 5 MÓN ĐƯỢC HỎI NHIỀU NHẤT TUẦN',
  },
];

function parseTimeToMinutes(timeVn) {
  const match = String(timeVn || '').trim().match(/^(\d{1,2}):(\d{2})$/);
  if (!match) return null;
  const hour = Number(match[1]);
  const minute = Number(match[2]);
  if (hour < 0 || hour > 23 || minute < 0 || minute > 59) return null;
  return hour * 60 + minute;
}

export function findDueScheduleSlots(now = new Date(), options = {}) {
  const schedule = Array.isArray(options?.schedule) ? options.schedule : WEEKLY_SCHEDULE_VN;
  const windowMinutes = Number.isFinite(Number(options?.windowMinutes)) ? Math.max(0, Number(options.windowMinutes)) : 60;
  const forceSlotId = typeof options?.slotId === 'string' ? options.slotId.trim() : '';
  const vnTime = getVietnamTimeParts(now);

  if (forceSlotId) {
    const forced = schedule.filter((slot) => slot && slot.slotId === forceSlotId);
    return { vnTime, dueSlots: forced };
  }

  const dueSlots = schedule.filter((slot) => {
    if (!slot || slot.dayOfWeek !== vnTime.dayOfWeek) return false;
    const slotMinutes = parseTimeToMinutes(slot.timeVn);
    if (slotMinutes === null) return false;
    return vnTime.minutesOfDay >= slotMinutes && vnTime.minutesOfDay <= slotMinutes + windowMinutes;
  });

  return { vnTime, dueSlots };
}

function normalizeFeedItems(feedItems) {
  if (!feedItems) return [];
  if (Array.isArray(feedItems)) return feedItems.filter((item) => item && typeof item === 'object');
  if (typeof feedItems === 'object') {
    if (Array.isArray(feedItems.items)) return feedItems.items.filter((item) => item && typeof item === 'object');
    if (Array.isArray(feedItems.posts)) return feedItems.posts.filter((item) => item && typeof item === 'object');
  }
  return [];
}

export async function runScheduledTelegramDispatch(options = {}) {
  const opts = options && typeof options === 'object' ? options : {};
  const now = opts.now ?? new Date();
  const env = opts.env || process.env;
  const disableDedupe = Boolean(opts.disableDedupe || opts.noDedupe);
  const effectiveStatePath = resolveEffectiveStatePath({
    statePath: opts.statePath,
    disableDedupe,
    env,
  });
  const dedupeEnabled = Boolean(effectiveStatePath);
  const secrets = {
    token: (env?.TELEGRAM_BOT_TOKEN || '').trim(),
    chatId: (env?.TELEGRAM_CHAT_ID || '').trim(),
  };

  const { vnTime, dueSlots } = findDueScheduleSlots(now, {
    schedule: opts.schedule,
    windowMinutes: opts.windowMinutes,
    slotId: opts.slotId,
  });

  const items = normalizeFeedItems(opts.feedItems);
  const results = [];
  const counts = {
    processed: 0,
    sent: 0,
    skippedDuplicate: 0,
    textFallback: 0,
    failed: 0,
  };

  for (const slot of dueSlots) {
    const slotItems = items.filter(
      (item) => item.slotId === slot.slotId || (item.slotId == null && item.dayOfWeek === slot.dayOfWeek),
    );

    if (slotItems.length === 0) {
      results.push({
        slotId: slot.slotId,
        status: 'no_feed_item',
      });
      continue;
    }

    for (let idx = 0; idx < slotItems.length; idx += 1) {
      const item = slotItems[idx];
      const postId = item.postId || item.id || `${slot.slotId}-${idx + 1}`;
      counts.processed += 1;

      try {
        const caption = item.caption
          ? String(item.caption)
          : buildTelegramCaption(item, { sourceData: item.sourceData || item });

        const sendRes = await sendTelegramPost({
          postId,
          caption,
          photoPath: item.photoPath || '',
          imageUrl: item.imageUrl || '',
          imageId: item.imageId || '',
          imageRegistry: opts.imageRegistry || null,
          statePath: effectiveStatePath,
          disableDedupe,
          now,
          dryRun: Boolean(opts.dryRun),
          env,
          fetchImpl: opts.fetchImpl,
          sleepImpl: opts.sleepImpl,
          maxRetries: opts.maxRetries,
          maxRetryAfterSeconds: opts.maxRetryAfterSeconds,
          apiBaseUrl: opts.apiBaseUrl,
        });

        if (sendRes.skipped) {
          counts.skippedDuplicate += 1;
        } else {
          counts.sent += 1;
          if (sendRes.deliveryMode === 'text_fallback') {
            counts.textFallback += 1;
          }
        }

        results.push({
          slotId: slot.slotId,
          postId,
          ...sendRes,
        });
      } catch (err) {
        counts.failed += 1;
        results.push({
          slotId: slot.slotId,
          postId,
          ok: false,
          error: redactSecrets(err?.message || String(err), secrets),
        });
      }
    }
  }

  return {
    ok: counts.failed === 0,
    dedupeEnabled,
    statePath: effectiveStatePath || null,
    dateVn: vnTime.dateVn,
    timeVn: vnTime.timeVn,
    isoVn: vnTime.isoVn,
    dueSlots: dueSlots.map((slot) => ({ slotId: slot.slotId, dayLabel: slot.dayLabel, timeVn: slot.timeVn })),
    counts,
    results,
  };
}

export function parseSchedulerCliArgs(argv) {
  const args = Array.isArray(argv) ? argv : [];
  const parsed = {
    feedPath: '',
    imagesPath: '',
    statePath: '', // 07/12 TĐH: rỗng để resolveEffectiveStatePath đọc TELEGRAM_STATE_PATH trước, rồi mới về DEFAULT_STATE_PATH
    disableDedupe: false,
    now: '',
    slotId: '',
    windowMinutes: 60,
    dryRun: false,
    help: false,
  };

  for (let i = 0; i < args.length; i += 1) {
    const arg = args[i];
    if (arg === '--token' || arg.startsWith('--token=')) {
      throw new Error('Không truyền TELEGRAM_BOT_TOKEN qua tham số dòng lệnh. Hãy đặt trong biến môi trường TELEGRAM_BOT_TOKEN.');
    }
    if (arg === '--chat-id' || arg.startsWith('--chat-id=')) {
      throw new Error('Không truyền TELEGRAM_CHAT_ID qua tham số dòng lệnh. Hãy đặt trong biến môi trường TELEGRAM_CHAT_ID.');
    }
    if (arg === '--dry-run') {
      parsed.dryRun = true;
    } else if (arg === '--khong-chong-trung') {
      parsed.disableDedupe = true;
    } else if (arg === '--help' || arg === '-h') {
      parsed.help = true;
    } else if (arg === '--feed' && i + 1 < args.length) {
      parsed.feedPath = args[i + 1];
      i += 1;
    } else if (arg === '--images' && i + 1 < args.length) {
      parsed.imagesPath = args[i + 1];
      i += 1;
    } else if (arg === '--state') {
      if (i + 1 >= args.length || !String(args[i + 1]).trim()) {
        throw new Error('Thiếu đường dẫn tệp trạng thái sau cờ --state.');
      }
      parsed.statePath = String(args[i + 1]).trim();
      i += 1;
    } else if (arg.startsWith('--state=')) {
      const value = arg.slice('--state='.length).trim();
      if (!value) {
        throw new Error('Thiếu đường dẫn tệp trạng thái sau cờ --state=.');
      }
      parsed.statePath = value;
    } else if (arg === '--now' && i + 1 < args.length) {
      parsed.now = args[i + 1];
      i += 1;
    } else if (arg === '--slot' && i + 1 < args.length) {
      parsed.slotId = args[i + 1];
      i += 1;
    } else if (arg === '--window-minutes' && i + 1 < args.length) {
      parsed.windowMinutes = Number(args[i + 1]);
      i += 1;
    }
  }

  if (parsed.disableDedupe) {
    parsed.statePath = '';
  }

  return parsed;
}

export async function runSchedulerCli(argv = process.argv.slice(2), io = {}) {
  const stdout = io.stdout || process.stdout;
  const stderr = io.stderr || process.stderr;
  const env = io.env || process.env;
  const secrets = {
    token: (env?.TELEGRAM_BOT_TOKEN || '').trim(),
    chatId: (env?.TELEGRAM_CHAT_ID || '').trim(),
  };

  try {
    const parsed = parseSchedulerCliArgs(argv);
    if (parsed.help) {
      stdout.write(
        [
          `Cách dùng: node scripts/lich-telegram-7-ngay.mjs --feed <tep-bai.json> --images <so-anh.json> [--state <tep-khoa.json>] [--khong-chong-trung] [--window-minutes <phut>] [--slot <ma-khung>] [--now <iso>] [--dry-run]`,
          `Lịch chạy tự động theo giờ Việt Nam (UTC+7). Chống gửi trùng bật mặc định tại ${DEFAULT_STATE_PATH}; chỉ tắt khi truyền --khong-chong-trung.`,
          'Biến môi trường bắt buộc khi gửi thật: TELEGRAM_BOT_TOKEN, TELEGRAM_CHAT_ID.',
        ].join('\n') + '\n',
      );
      return 0;
    }

    const feedItems = parsed.feedPath
      ? JSON.parse(await readFile(path.resolve(parsed.feedPath), 'utf8'))
      : [];
    const imageRegistry = parsed.imagesPath
      ? JSON.parse(await readFile(path.resolve(parsed.imagesPath), 'utf8'))
      : [];

    const summary = await runScheduledTelegramDispatch({
      now: parsed.now || new Date(),
      feedItems,
      imageRegistry,
      statePath: parsed.statePath,
      disableDedupe: parsed.disableDedupe,
      slotId: parsed.slotId,
      windowMinutes: parsed.windowMinutes,
      dryRun: parsed.dryRun,
      env,
      fetchImpl: io.fetchImpl,
      sleepImpl: io.sleepImpl,
      apiBaseUrl: io.apiBaseUrl,
    });

    const safeJson = redactSecrets(JSON.stringify(summary, null, 2), secrets);
    stdout.write(`${safeJson}\n`);
    return summary.ok ? 0 : 1;
  } catch (err) {
    const safeError = redactSecrets(err?.message || String(err), secrets);
    stderr.write(`Lỗi: ${safeError}\n`);
    return 1;
  }
}

const isDirectRun =
  typeof process !== 'undefined' &&
  Array.isArray(process.argv) &&
  Boolean(process.argv[1]) &&
  path.resolve(process.argv[1]) === path.resolve(fileURLToPath(import.meta.url));

if (isDirectRun) {
  const exitCode = await runSchedulerCli(process.argv.slice(2));
  process.exitCode = exitCode;
}
