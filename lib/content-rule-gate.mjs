import {readFileSync} from 'node:fs';
import {pathToFileURL} from 'node:url';
import rules from '../data/copy/copy-rules-nd.json' with {type: 'json'};
import {copyGate} from './copy-gate.mjs';

const fold = text => text.normalize('NFD').replace(/\p{M}/gu, '').replace(/đ/gi, 'd').toLowerCase().replace(/\s+/gu, ' ').trim();
const escape = text => text.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
const phrase = text => new RegExp('(?<![a-z0-9])' + escape(fold(text)).replace(/ /g, '\\s+') + '(?![a-z0-9])', 'u');
const address = rules['ND-02'].forbidden_address.map(phrase);
const marker = phrase(rules['ND-02'].closing_marker);
const closing = fold(rules['ND-02'].brand_closing);
const hasText = value => typeof value === 'string' && value.trim().length > 0;
const object = value => value !== null && typeof value === 'object' && !Array.isArray(value);
const wordCount = text => text.trim().split(/\s+/u).filter(word => /[\p{L}\p{N}]/u.test(word)).length;
// Decimal prices (239.000) and slash dates do not end a sentence.
export const sentencesOf = text => text.replace(/(?<=\d)[.,](?=\d)/gu, '').split(/[.!?…]+/u).map(part => part.trim()).filter(part => /[\p{L}\p{N}]/u.test(part));

/** ND-02 (JayT voice) and ND-04 (sourced tips) over plain text blocks.
 * texts: [{path, text, kind?: 'closing'}]; tips: [{path, text, field, when}].
 * A standalone audit like neutral-copy-filter-gate: it reads, never rewrites. */
export function contentRuleGate({texts = [], tips = []} = {}) {
 const violations = [], counts = {'ND-02': 0, 'ND-04': 0};
 const add = (rule_id, path, reason) => { counts[rule_id]++; violations.push({rule_id, path, reason}); };
 const voice = (text, path, kind) => {
  if (!hasText(text)) { add('ND-02', path, 'TEXT_REQUIRED'); return; }
  const parts = sentencesOf(text);
  if (parts.some(part => wordCount(part) > rules['ND-02'].max_sentence_words)) add('ND-02', path, 'SENTENCE_TOO_LONG');
  if (address.some(pattern => pattern.test(fold(text)))) add('ND-02', path, 'ADDRESS_NOT_JAYT_BAN');
  const hasClosing = marker.test(fold(text));
  if (kind === 'closing' ? fold(parts.join('. ')) !== closing : hasClosing && !parts.some(part => fold(part) === closing))
   add('ND-02', path, 'BRAND_CLOSING_EXACT');
 };
 texts.forEach((row, index) => {
  const path = row?.path ?? `texts[${index}]`;
  if (!object(row)) { add('ND-02', path, 'TEXT_REQUIRED'); return; }
  voice(row.text, path, row.kind);
  if (hasText(row.text) && !copyGate(row.text)) add('ND-02', path, 'FORBIDDEN_COPY');
 });
 tips.forEach((tip, index) => {
  const path = tip?.path ?? `tips[${index}]`;
  if (!object(tip) || rules['ND-04'].required_fields.some(key => !hasText(tip[key]))) { add('ND-04', path, 'TIP_SOURCE_FIELD_AND_CONDITION_REQUIRED'); return; }
  if (wordCount(tip.text) > rules['ND-04'].max_tip_words) add('ND-04', path, 'TIP_TOO_LONG');
  if (!copyGate(tip.text)) add('ND-04', path, 'FORBIDDEN_COPY');
  voice(tip.text, path, undefined);
 });
 return {status: violations.length ? 'FAIL' : 'PASS', passed: violations.length === 0, counts, violations};
}

// node lib/content-rule-gate.mjs blocks.json (or '-' for JSON stdin): {"texts": [...], "tips": [...]}
if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
 try {
  if (process.argv.length !== 3) throw new Error('USAGE: node lib/content-rule-gate.mjs <blocks.json|->');
  const result = contentRuleGate(JSON.parse(readFileSync(process.argv[2] === '-' ? 0 : process.argv[2], 'utf8')));
  console.log(JSON.stringify(result));
  process.exitCode = result.passed ? 0 : 1;
 } catch (error) { console.error(error.message); process.exitCode = 2; }
}
