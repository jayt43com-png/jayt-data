// 04/12 TĐH: che khóa, mã, đường dẫn nội bộ trước khi in lý do CLOUD_FEED_JOBS_HELD ra stderr (che TRƯỚC khi cắt để không lòi nửa token).
export function redactHeldReason(error, max = 400) {
 let text = String(error?.message ?? (typeof error === 'string' ? error : ''));
 text = text.replace(/\s+/g, ' ')
  .replace(/\bBearer\s+[A-Za-z0-9._~+\/=-]+/gi, 'Bearer ***')
  .replace(/\b(token|access_token|key|api[_-]?key|secret|password|passwd|authorization|sig|signature)(["']?\s*[=:]\s*["']?)[^\s&;,"')]+/gi, '$1$2***')
  .replace(/(https?:\/\/[^\s"')?#]+)[?#][^\s"')]*/gi, '$1?***')
  .replace(/[A-Za-z]:[\\/]+Users[\\/]+[^\\/\s]+/gi, '<user>')
  .replace(/(?<![\w:\/.-])\/(?:home|Users)\/[^\/\s]+/g, '<user>')
  .replace(/(?<![A-Za-z])[A-Za-z]:[\\/](?:[^\\/\s:"']+[\\/])+/g, '<dir>/')
  .replace(/\b(?=[A-Za-z0-9_-]*\d)[A-Za-z0-9_-]{32,}\b/g, '***');
 return text.slice(0, max);
}
