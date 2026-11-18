import { useEffect, useState } from 'react'
import { request } from '../api'

const url='/api/v1/crm/facebook/configuration/'
type Challenge={nonce:string;revision:string;public_key:string;actor:string;source:string}
export type TokenPermissions={can_configure:boolean;can_create?:boolean;source?:'shared'|'own'|null;shared_teams?:number}
const encode=(value:ArrayBuffer|Uint8Array)=>btoa(String.fromCharCode(...new Uint8Array(value)))

async function encrypt(token:string, challenge:Challenge) {
  const publicKey=await crypto.subtle.importKey('spki',Uint8Array.from(atob(challenge.public_key),c=>c.charCodeAt(0)),{name:'RSA-OAEP',hash:'SHA-256'},false,['encrypt'])
  const aes=await crypto.subtle.generateKey({name:'AES-GCM',length:256},true,['encrypt'])
  const iv=crypto.getRandomValues(new Uint8Array(12)), encoder=new TextEncoder()
  const ciphertext=await crypto.subtle.encrypt({name:'AES-GCM',iv,additionalData:encoder.encode(challenge.nonce)},aes,
    encoder.encode(JSON.stringify({token,revision:challenge.revision,actor:challenge.actor,source:challenge.source})))
  const key=await crypto.subtle.encrypt({name:'RSA-OAEP'},publicKey,await crypto.subtle.exportKey('raw',aes))
  return {nonce:challenge.nonce,key:encode(key),iv:encode(iv),ciphertext:encode(ciphertext)}
}

// ADR-0080 phase 2: `rotate` replaces the Team's current token; `create` gives the Team its own token.
// The server decides who may do either; `permissions` only hides what would be refused.
export function FacebookTokenConfiguration({team,mode='rotate',permissions,onSaved}:{team:string;mode?:'rotate'|'create';permissions?:TokenPermissions;onSaved?:()=>void}) {
  const [fetched,setFetched]=useState<TokenPermissions|null>(null), [token,setToken]=useState(''), [shown,setShown]=useState(false)
  const [busy,setBusy]=useState(false), [message,setMessage]=useState(''), [failed,setFailed]=useState(false)
  useEffect(()=>{
    if (permissions) return
    let active=true
    void request<TokenPermissions>(`${url}?${new URLSearchParams({team})}`).then(r=>{if(active)setFetched(r)}).catch(()=>{if(active)setFetched({can_configure:false})})
    return ()=>{active=false}
  },[team,permissions])
  const perms=permissions??fetched
  const allowed=mode==='create'?!!perms?.can_create:!!perms?.can_configure
  // The Team's own token (CPQC · Nguồn); the report screen keeps its plain "Token Facebook" field.
  const teamToken=mode==='create'||perms?.source==='own'
  async function save(reconcile=false) {
    setBusy(true);setMessage('');setFailed(false)
    let value=token.trim();setToken('');setShown(false)
    try {
      if (reconcile) await request(url,{method:'POST',body:JSON.stringify({team,action:'reconcile'})})
      else {
        if (!crypto.subtle) throw new Error('Mở bằng localhost hoặc HTTPS để lưu token.')
        const challenge=await request<Challenge>(url,{method:'POST',body:JSON.stringify(mode==='create'?{team,action:'challenge',mode}:{team,action:'challenge'})})
        const envelope=await encrypt(value,challenge);value=''
        await request(url,{method:'POST',body:JSON.stringify({team,action:'rotate',envelope,source:challenge.source})})
      }
      setMessage(teamToken?'Đã lưu token mới cho Team.':'Đã lưu kết nối.');setFailed(false)
      onSaved?.()
    } catch(e) {setMessage(e instanceof Error?e.message:'Chưa lưu được kết nối.');setFailed(true)}
    finally {value='';setBusy(false)}
  }
  if (!allowed) return null
  const shared=mode==='rotate'&&perms?.source==='shared'&&(perms.shared_teams??0)>1
  return <div className="facebook-token-configuration">
    <label htmlFor={`facebook-source-token-${mode}`}>{teamToken?'Token mới cho Team':'Token Facebook'}</label>
    {shared && <p className="cpqc-note" role="note">Token chung đang dùng cho {perms?.shared_teams} Team. Đổi token này ảnh hưởng tất cả các Team đó.</p>}
    <div className="facebook-token-input"><input id={`facebook-source-token-${mode}`} type={shown?'text':'password'} value={token} autoComplete="off" spellCheck={false} maxLength={8191} placeholder="Dán token mới" disabled={busy} onChange={e=>setToken(e.target.value)}/><button type="button" aria-pressed={shown} onClick={()=>setShown(!shown)}>{shown?'Ẩn':'Hiện'}</button></div>
    <button disabled={busy||!token.trim()} onClick={()=>void save()}>{busy?'Đang kiểm tra…':'Kiểm tra & lưu token'}</button>
    {message && <p role={failed?'alert':'status'}>{message}</p>}
    {failed && mode==='rotate' && <button disabled={busy} onClick={()=>void save(true)}>Kiểm tra lại kết nối đã lưu</button>}
    <details><summary>Hướng dẫn</summary><p>{mode==='create'
      ?'Dán token của tài khoản nguồn (tài khoản Facebook hoặc System User) có quyền ads_read và đã được cấp các tài khoản quảng cáo của Team. CRM tự lấy danh sách tài khoản theo quyền của token. Lưu token không tự lấy dữ liệu.'
      :'Dán token có quyền ads_read. Giữ quyền đọc các tài khoản đã cấp. Lưu token không tự lấy dữ liệu.'}</p></details>
  </div>
}
