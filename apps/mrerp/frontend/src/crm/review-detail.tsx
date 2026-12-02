import type {ReactNode} from 'react'
import {nativeMoney} from './ComboPrice'
import './review-detail.css'

/** 26/11/2026 (user: "làm thật theo mockup"): one order in a line, as the API sends it (review_detail.brief). */
export type Brief={display_id:string;ordered_at:string;page_name:string;ads_code:string;name:string;phone:string;product:string;amount:string|null;currency:string;state:string;click?:string;choice?:string;link?:string}

export const dot=(...parts:(string|null|undefined|false)[])=>parts.filter(Boolean).join(' · ')
/** "2026-11-26 08:12:00" or an ISO time -> "08:12". */
export const hhmm=(value?:string|null)=>{if(!value)return '';const m=/(\d{2}):(\d{2})/.exec(value.includes('T')?new Date(value).toLocaleTimeString('vi-VN',{hour:'2-digit',minute:'2-digit',hour12:false,timeZone:'Asia/Ho_Chi_Minh'}):value.slice(11));return m?`${m[1]}:${m[2]}`:''}
export const money=(b:{amount:string|null;currency:string})=>b.amount==null?'':nativeMoney(b.amount,b.currency)
export const briefLine=(b:Brief,name=false)=>dot('#'+b.display_id,hhmm(b.ordered_at),b.page_name,b.ads_code,name&&b.name,b.phone,b.product,money(b))

/** The opened row: a few "label · value" lines, nothing else. Empty lines are dropped. */
/** User 01/12/2026: the page the customer ordered on, clickable, as in "Đã ghi nhận". */
export function LandingLink({url}:{url?:string}){
 if(!url||!/^https?:\/\//i.test(url))return null
 return <a className="rd-link" href={url} target="_blank" rel="noopener noreferrer" title={url} onClick={e=>e.stopPropagation()}>{url.replace(/^https?:\/\/(www\.)?/i,'')}</a>
}

export function DetailLines({lines}:{lines:[string,ReactNode][]}){
 return <div className="rd">{lines.filter(([,v])=>v).map(([k,v])=><p key={k}><span>{k}</span><span>{v}</span></p>)}</div>
}
