export const COLUMNS = ['type', 'venue_id', 'field', 'value', 'unit', 'source_url', 'source_type', 'verified_by', 'verified_at', 'expires_at', 'status'];

// Excel UTF-8/UTF-16 exports, comma or semicolon; never guess column meanings.
export function parseLedgerCsv(bytes, {columns = COLUMNS} = {}) {
 let encoding = 'utf-8';
 if (bytes[0] === 0xff && bytes[1] === 0xfe) encoding = 'utf-16le';
 if (bytes[0] === 0xfe && bytes[1] === 0xff) encoding = 'utf-16be';
 const text = new TextDecoder(encoding, {fatal: true}).decode(bytes).replace(/^\uFEFF/, '');
 if (text.includes('\0')) throw Error('CSV_ENCODING_INVALID');
 const delimiter = text.slice(0, text.search(/[\r\n]/) < 0 ? text.length : text.search(/[\r\n]/)).includes(';') ? ';' : ',';
 const rows = [];
 let cells = [], field = '', state = 'start';
 for (let i = 0; i < text.length; i++) {
  const c = text[i];
  if (state === 'quoted') { if (c === '"') state = 'closed'; else field += c; }
  else if (state === 'closed' && c === '"') { field += c; state = 'quoted'; }
  else if (c === delimiter || c === '\n' || c === '\r') {
   cells.push(field); field = ''; state = 'start';
   if (c !== delimiter) {
    if (cells.some(value => value !== '')) rows.push(cells);
    cells = [];
    if (c === '\r' && text[i + 1] === '\n') i++;
   }
  } else if (c === '"' && state === 'start') state = 'quoted';
  else {
   if (state === 'closed' || c === '"') throw Error('CSV_QUOTING_INVALID');
   field += c; state = 'plain';
  }
 }
 if (state === 'quoted') throw Error('CSV_QUOTING_INVALID');
 if (field !== '' || cells.length) { cells.push(field); rows.push(cells); }
 const header = rows.shift()?.map(cell => cell.trim());
 if (!header || header.length !== columns.length || new Set(header).size !== header.length || columns.some(key => !header.includes(key))) throw Error('CSV_HEADER_INVALID');
 return rows.map((row, index) => {
  if (row.length !== header.length) throw Error(`CSV_WIDTH_INVALID_ROW_${index + 2}`);
  return Object.fromEntries(header.map((key, i) => [key, row[i].trim()]));
 });
}
