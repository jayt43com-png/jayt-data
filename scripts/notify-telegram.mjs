import {pathToFileURL} from 'node:url';

// Silent when no channel is configured. Never prints the token or response body.
export async function notify(text, env = process.env, fetchImpl = (...args) => globalThis.fetch(...args)) {
 const token = env.TELEGRAM_BOT_TOKEN, chat = env.TELEGRAM_CHAT_ID;
 if (typeof token !== 'string' || !/^\d+:[A-Za-z0-9_-]+$/.test(token) || typeof chat !== 'string' || !chat.trim()) return {status: 'NO_CHANNEL'};
 try {
  const controller = new AbortController(), timer = setTimeout(() => controller.abort(), 10000);
  const response = await fetchImpl('https://api.telegram.org/bot' + token + '/sendMessage', {
   method: 'POST', headers: {'Content-Type': 'application/json'}, redirect: 'manual', signal: controller.signal,
   body: JSON.stringify({chat_id: chat, text: String(text).slice(0, 3500), disable_web_page_preview: true})
  });
  clearTimeout(timer);
  return {status: response.status === 200 ? 'SENT' : 'FAILED'};
 } catch { return {status: 'FAILED'}; }
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
 const text = process.argv.slice(2).join(' ').trim();
 const result = await notify(text || 'JayT: thông báo trống');
 console.log('Telegram:', result.status);
 // A missing or failing chat channel must never fail the pipeline.
}
