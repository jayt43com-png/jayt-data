export async function checkImages(deals, headFn, {concurrency = 6, timeoutMs = 6000} = {}) {
 if (!Number.isInteger(concurrency) || concurrency < 1 || !Number.isFinite(timeoutMs) || timeoutMs <= 0) throw new RangeError('Invalid image check limits');
 const images = deals.flatMap(deal => {
  const url = [deal?.image, deal?.image_url, deal?.imageUrl, deal?.media?.src].find(value => typeof value === 'string' && value.trim());
  return url ? [{id: deal.item_id ?? deal.itemId ?? deal.id, url}] : [];
 });
 const results = new Array(images.length);
 let next = 0;
 async function worker() {
  while (next < images.length) {
   const index = next++, {id, url} = images[index], controller = new AbortController();
   let timer;
   try {
    const timeout = new Promise((_, reject) => { timer = setTimeout(() => { controller.abort(); reject(new Error('timeout')); }, timeoutMs); });
    const response = await Promise.race([Promise.resolve().then(() => headFn(url, {method: 'HEAD', redirect: 'follow', signal: controller.signal})), timeout]);
    results[index] = response.status >= 200 && response.status < 300 ? null : {id, url, status: response.status};
   } catch (error) {
    results[index] = {id, url, status: controller.signal.aborted ? 'timeout' : 'error'};
   } finally { clearTimeout(timer); }
  }
 }
 await Promise.all(Array.from({length: Math.min(concurrency, images.length)}, worker));
 const dead = results.filter(Boolean), total = images.length;
 return {total, alive: total - dead.length, dead, deadRate: total ? dead.length / total : 0};
}
