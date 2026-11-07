// Extract only literal source text. No model/brand lookup or unit conversion.
const rules = [
 ['Công suất', /(?<![\p{L}\p{N}.,])\d+(?:[.,]\d+)?\s*W(?![\p{L}\p{N}])/giu],
 ['Công suất', /(?<![\p{L}\p{N}])PD(\d+(?:[.,]\d+)?W)(?![\p{L}\p{N}])/giu],
 ['Công nghệ', /(?<![\p{L}\p{N}])(?:GaN\d*|PD(?:\s*\d+\.\d+)?|QC(?:\s*\d+(?:\.\d+)?)?|MagSafe)(?![\p{L}\p{N}])/giu],
 ['Công nghệ', /(?<![\p{L}\p{N}])(PD)(?=\d+(?:[.,]\d+)?W\b)/giu],
 ['Cổng', /(?<![\p{L}\p{N}])(?:\d+C\d+A|USB[- ]?C|USB[- ]?A|Type[- ]?C|Lightning)(?![\p{L}\p{N}])/giu],
 ['Dung lượng', /(?<![\p{L}\p{N}.,])\d+(?:[.,]\d+)?\s*(?:mAh|GB|TB)(?![\p{L}\p{N}])/giu],
 ['Phích cắm', /(?<![\p{L}\p{N}])(EU|US)(?=\s+Plug\b)/giu],
 ['Phích cắm', /(?<![\p{L}\p{N}])(?:phích(?: cắm)?|chân cắm|plug)\s*[:\-]?\s*(EU|US)(?![\p{L}\p{N}])/giu],
 ['Mã model', /(?<![\p{L}\p{N}])(?:A\d{4}|SM-[A-Z0-9]+)(?![\p{L}\p{N}])/gu],
 ['Mã model', /(?<![\p{L}\p{N}])(?:model|mã model|mã sản phẩm)\s*[:#-]?\s*([A-Z0-9][A-Z0-9.-]*\d[A-Z0-9.-]*|\d{4,})(?![\p{L}\p{N}])/giu]
];

export function parseSpecs(name = '', description = '') {
 const specs = [], seen = new Set();
 for (const [source, input] of [['name', name], ['description', description]]) {
  if (typeof input !== 'string') continue;
  const text = input.replace(/<(script|style)\b[^>]*>[\s\S]*?<\/\1>/gi, ' ').replace(/<[^>]*>/g, ' ');
  for (const [label, pattern] of rules) for (const match of text.matchAll(pattern)) {
   // Negation spans comma-separated lists, including decimal version numbers.
   // "Không dây" describes wireless charging, not an absent capability.
   const prefix = text.slice(0, match.index).replace(/(?<=\d)\.(?=\d)/g, '');
   if (/(?<![\p{L}\p{N}])(?:không(?!\s+dây(?![\p{L}\p{N}]))|chưa|no|without)(?![\p{L}\p{N}])[^;.!?\r\n]*$/iu.test(prefix)) continue;
   const value = match[1] ?? match[0], key = label + '|' + value.toLowerCase().replace(/\s+/g, '');
   if (seen.has(key)) continue;
   seen.add(key); specs.push({label, value, source});
  }
 }
 return specs;
}
