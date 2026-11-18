import type {Address} from './WebcakeReviewGroups'

const VN='Asia/Ho_Chi_Minh'
/** Day cell inside a reason: Hôm nay / Hôm qua, otherwise dd/mm (the year is the current window). */
export function shortDay(day:string){if(!/^\d{4}-\d{2}-\d{2}$/.test(day))return 'Chưa có ngày';const today=new Date().toLocaleDateString('en-CA',{timeZone:VN}),diff=Math.round((new Date(today+'T12:00:00+07:00').getTime()-new Date(day+'T12:00:00+07:00').getTime())/864e5);return diff===0?'Hôm nay':diff===1?'Hôm qua':day.slice(8,10)+'/'+day.slice(5,7)}
const PIN=<svg className="rr-pin" width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true"><path d="M12 21s-7-6.2-7-11a7 7 0 0 1 14 0c0 4.8-7 11-7 11z"/><circle cx="12" cy="10" r="2.5"/></svg>
/** Street, then Barangay · City · Province (names, never raw Webcake codes). */
export function AddressLine({address}:{address?:Address|null}){return address?.line||address?.area?<span className={`rr-addr${address.line?'':' rr-addr-none'}`}>{PIN}<span>{address.line||'Khách chưa ghi số nhà, đường'}{address.area?' · '+address.area:''}</span></span>:<span className="rr-addr rr-addr-none">{PIN}<span>Chưa có địa chỉ</span></span>}
