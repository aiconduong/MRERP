import {useState, type CSSProperties} from 'react'
import { Select } from '../ui/kit'

export type Sheet = {name:string;rows:string[][];truncated:boolean;style_ids?:number[][];styles?:CSSProperties[];merges?:number[][];column_widths?:number[];row_heights?:Record<string,number>}
const PAGE_SIZE=100

export function StyledSheet({sheet,zoom}:{sheet:Sheet;zoom:number}) {
 const [page,setPage]=useState(0)
 const start=page*PAGE_SIZE, end=Math.min(start+PAGE_SIZE,sheet.rows.length)
 const count=Math.max(1,Math.ceil(sheet.rows.length/PAGE_SIZE))
 const merged=new Map<string,{top:number;left:number;rowSpan:number;colSpan:number}>(), covered=new Set<string>()
 for(const [top,left,bottom,right] of sheet.merges??[]) {
  if(bottom<start||top>=end)continue
  const first=Math.max(top,start), last=Math.min(bottom,end-1)
  merged.set(`${first}:${left}`,{top,left,rowSpan:last-first+1,colSpan:right-left+1})
  for(let r=first;r<=last;r++)for(let c=left;c<=right;c++)if(r!==first||c!==left)covered.add(`${r}:${c}`)
 }
 const widths=sheet.column_widths??sheet.rows[0]?.map(()=>89)??[]
 const move=(value:number)=>{setPage(value)}
 const pager='inline-flex h-8 cursor-pointer items-center gap-1 rounded-ctl! border border-line-2 bg-surface px-2.5 text-[13px] font-medium text-ink shadow-xs hover:enabled:bg-surface-2 disabled:cursor-not-allowed disabled:opacity-50 focus-visible:shadow-ring focus-visible:outline-none'
 return <>
  <div className="team-sheet-pagination flex flex-wrap items-center justify-between gap-2 border-b border-line px-3 py-2 text-xs text-ink-3 tabular-nums"><span role="status">Dòng {sheet.rows.length?start+1:0}–{end} / {sheet.rows.length.toLocaleString('vi-VN')}</span><div className="flex flex-wrap items-center gap-1.5"><button type="button" className={pager} aria-label="Trang bảng công trước" disabled={page===0} onClick={()=>move(page-1)}>← Trước</button><label className="flex items-center gap-1.5 font-medium text-ink-2">Trang<Select className="h-8 cursor-pointer rounded-ctl! border border-line-2! bg-surface px-2 text-[13px] text-ink outline-none! focus:border-primary! focus:shadow-ring" aria-label="Trang bảng công" value={page} onChange={e=>move(Number(e.target.value))}>{Array.from({length:count},(_,i)=><option key={i} value={i}>{i+1} / {count}</option>)}</Select></label><button type="button" className={pager} aria-label="Trang bảng công tiếp" disabled={page+1>=count} onClick={()=>move(page+1)}>Tiếp →</button></div></div>
  {/* The sheet keeps the workbook's own look (cell styles come from the file), so it sits on white paper in both themes. */}
  <div className="team-board-sheet team-board-sheet--formatted max-h-[620px] overflow-auto bg-surface-2 p-3 focus-visible:shadow-[inset_0_0_0_2px_var(--color-primary)] focus-visible:outline-none max-sm:p-1.5" role="region" aria-label="Nội dung Excel bảng công" tabIndex={0} key={page}>
   <table className="table-fixed border-collapse bg-white text-[13px] text-black shadow-card" style={{width:widths.reduce((sum,w)=>sum+w,42),zoom:zoom/100}}><colgroup><col style={{width:42}}/>{widths.map((width,i)=><col key={i} style={{width}}/>)}</colgroup><tbody>{sheet.rows.slice(start,end).map((row,index)=>{
    const r=start+index
    return <tr key={r} style={{height:sheet.row_heights?.[String(r)]??24}}><th scope="row" className="sticky left-0 z-[1] border border-black/15 bg-neutral-100 px-1.5 py-0.5 text-right text-[11px] font-normal text-black/55 tabular-nums">{r+1}</th>{row.map((cell,c)=>{
     if(covered.has(`${r}:${c}`))return null
     const merge=merged.get(`${r}:${c}`), sourceRow=merge?.top??r, sourceCol=merge?.left??c
     return <td key={c} rowSpan={merge?.rowSpan} colSpan={merge?.colSpan} className="overflow-hidden border border-black/10 px-1.5 py-0.5 text-left whitespace-pre-wrap [overflow-wrap:anywhere]" style={sheet.styles?.[sheet.style_ids?.[sourceRow]?.[sourceCol]??0]}>{merge?sheet.rows[sourceRow]?.[sourceCol]:cell}</td>
    })}</tr>
   })}</tbody></table>
  </div>
 </>
}
