// Ban jayt-data dang chay (trien khai 10/11, tai nguyen tu Cloudflare 09/12) + cua noi bo GomDeal. src/index.js trong kho lech ban chay, dung trien khai thang.
import {WorkerEntrypoint} from 'cloudflare:workers';
import live from './jayt-data-live.js';
import {run} from './gom-deal.js';
export default live;
// Chi Worker cung tai khoan goi duoc (service binding), khong co duong web.
export class GomDeal extends WorkerEntrypoint {
 async gom(now) { const o = await run({db: this.env.JAYT_DATA_DB, token: this.env.ACCESSTRADE_API_TOKEN, now}); return o.rec; }
}