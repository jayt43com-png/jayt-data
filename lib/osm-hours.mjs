const DAYS = {Su: 0, Mo: 1, Tu: 2, We: 3, Th: 4, Fr: 5, Sa: 6};
const ORDER = ['Mo', 'Tu', 'We', 'Th', 'Fr', 'Sa', 'Su'];
const HHMM = /^([01]?\d|2[0-3]):([0-5]\d)$/;
const pad = value => value.replace(/^(\d):/, '0$1:');

function dayList(spec) {
 const days = new Set();
 for (const part of spec.split(',')) {
  const range = part.match(/^(Mo|Tu|We|Th|Fr|Sa|Su)(?:-(Mo|Tu|We|Th|Fr|Sa|Su))?$/);
  if (!range) return null;
  const from = ORDER.indexOf(range[1]), to = range[2] ? ORDER.indexOf(range[2]) : from;
  for (let i = from; ; i = (i + 1) % 7) { days.add(DAYS[ORDER[i]]); if (i === to) break; if (days.size > 7) return null; }
 }
 return [...days].sort((a, b) => a - b);
}

// Returns [{open, close, days, closes_next_day}] or null for unsupported rules.
// PH off is omitted from the weekly schedule; this does not evaluate holiday dates.
// Closing 24:00 maps to 23:59; opening 24:00 and calendar/solar selectors are rejected.
export function parseOsmHours(value) {
 if (typeof value !== 'string' || !value.trim() || value.length > 200) return null;
 const text = value.trim();
 if (text === '24/7') return [{open: '00:00', close: '23:59', days: [0, 1, 2, 3, 4, 5, 6], closes_next_day: false}];
 const intervals = [];
 for (const rule of text.split(';').map(part => part.trim()).filter(Boolean)) {
  if (rule === 'PH off') continue;
  const match = rule.match(/^(?:((?:Mo|Tu|We|Th|Fr|Sa|Su)(?:-(?:Mo|Tu|We|Th|Fr|Sa|Su))?(?:,(?:Mo|Tu|We|Th|Fr|Sa|Su)(?:-(?:Mo|Tu|We|Th|Fr|Sa|Su))?)*)\s+)?(\d{1,2}:\d{2}-\d{1,2}:\d{2}(?:,\s*\d{1,2}:\d{2}-\d{1,2}:\d{2})*)$/);
  if (!match) return null;
  const days = match[1] ? dayList(match[1]) : [0, 1, 2, 3, 4, 5, 6];
  if (!days) return null;
  for (const span of match[2].split(',')) {
   const [open, close] = span.trim().split('-');
   if (!HHMM.test(open) || (!HHMM.test(close) && close !== '24:00') || open === close) return null;
   const o = pad(open), c = close === '24:00' ? '23:59' : pad(close);
   intervals.push({open: o, close: c, days, closes_next_day: c < o});
  }
 }
 return intervals.length ? intervals : null;
}

