import { useEffect, useState } from 'react'
import { request } from '../api'

const url='/api/v1/crm/facebook/configuration/'
type Challenge={nonce:string;revision:string;public_key:string;actor:string;source:string}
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

export function FacebookTokenConfiguration({team}:{team:string}) {
  const [allowed,setAllowed]=useState(false), [token,setToken]=useState(''), [shown,setShown]=useState(false)
  const [busy,setBusy]=useState(false), [message,setMessage]=useState(''), [failed,setFailed]=useState(false)
  useEffect(()=>{
    let active=true
    void request<{can_configure:boolean}>(`${url}?${new URLSearchParams({team})}`).then(r=>{if(active)setAllowed(r.can_configure)}).catch(()=>{if(active)setAllowed(false)})
    return ()=>{active=false}
  },[team])
  async function save(reconcile=false) {
    setBusy(true);setMessage('');setFailed(false)
    let value=token.trim();setToken('');setShown(false)
    try {
      if (reconcile) await request(url,{method:'POST',body:JSON.stringify({team,action:'reconcile'})})
      else {
        if (!crypto.subtle) throw new Error('Mở bằng localhost hoặc HTTPS để lưu token.')
        const challenge=await request<Challenge>(url,{method:'POST',body:JSON.stringify({team,action:'challenge'})})
        const envelope=await encrypt(value,challenge);value=''
        await request(url,{method:'POST',body:JSON.stringify({team,action:'rotate',envelope})})
      }
      setMessage('Đã lưu kết nối.');setFailed(false)
    } catch(e) {setMessage(e instanceof Error?e.message:'Chưa lưu được kết nối.');setFailed(true)}
    finally {value='';setBusy(false)}
  }
  if (!allowed) return null
  return <div className="facebook-token-configuration">
    <label htmlFor="facebook-source-token">Token Facebook</label>
    <div className="facebook-token-input"><input id="facebook-source-token" type={shown?'text':'password'} value={token} autoComplete="off" spellCheck={false} maxLength={8191} placeholder="Dán token mới" disabled={busy} onChange={e=>setToken(e.target.value)}/><button type="button" aria-pressed={shown} onClick={()=>setShown(!shown)}>{shown?'Ẩn':'Hiện'}</button></div>
    <button disabled={busy||!token.trim()} onClick={()=>void save()}>{busy?'Đang kiểm tra…':'Kiểm tra & lưu token'}</button>
    {message && <p role={failed?'alert':'status'}>{message}</p>}
    {failed && <button disabled={busy} onClick={()=>void save(true)}>Kiểm tra lại kết nối đã lưu</button>}
    <details><summary>Hướng dẫn</summary><p>Dán token có quyền ads_read. Giữ quyền đọc các tài khoản đã cấp. Lưu token không tự lấy dữ liệu.</p></details>
  </div>
}
