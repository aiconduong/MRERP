import { useEffect, useState } from "react";
import { api, request } from "../api";
import { AppIcon } from "../components/AppIcon";
import type { HiringRequest } from "../types";
import { Button, Notice, control, surface } from "../ui/kit";
import { cx } from "../ui/tw";

const empty = {
  title: "",
  jd_document: "",
  headcount: 1,
  justification: "",
  utilization_plan: "",
  location: "",
  employment_type: "",
  description: "",
  requirements: "",
  benefits: "",
  deadline: "",
};
const label = "grid min-w-0 content-start gap-1.5 text-[13px] font-medium text-ink";
const status = "flex items-center gap-2 rounded-ctl border border-warning/25 bg-warning-transparent px-3 py-2 text-[13px] text-warning";

export function HiringEditor({
  teams,
  item,
  done,
  cancel,
}: {
  teams: Array<{ uuid: string; name: string }>;
  item: HiringRequest | null;
  done: () => Promise<void>;
  cancel: () => void;
}) {
  const [form, setForm] = useState(
    item ? { ...empty, ...item, deadline: item.deadline ?? "" } : empty,
  );
  const [team, setTeam] = useState(item?.team ?? teams[0]?.uuid ?? "");
  const [id] = useState(item?.uuid ?? "");
  const [positions, setPositions] = useState<Array<{uuid: string; title: string; url: string; content: string; static_ready?: boolean; preview_url?: string}>>([]);
  const [loadingPositions, setLoadingPositions] = useState(true);
  const [error, setError] = useState("");
  useEffect(() => { let active = true; api.recruitmentOptions().then(r => { if (active) setPositions(r.positions) }).catch(() => { if (active) setError('Không tải được danh sách JD. Đóng và mở lại form để thử lại.') }).finally(() => { if (active) setLoadingPositions(false) }); return () => { active = false } }, []);
  const selectedJD = positions.find(p => p.uuid === form.jd_document);
  // ADR-0153: no JD to pick (or "Vị trí khác") → the position is typed, and the request sends with its name alone.
  const [own, setOwn] = useState(!!item && !item.jd_document);
  const typing = own || (!loadingPositions && positions.length === 0);
  const jdUrl = selectedJD?.url || (form.jd_document ? item?.jd_url : '');
  const [preview, setPreview] = useState(false);
  const [busy, setBusy] = useState(false);
  async function save() {
    if (typing) { if (!form.title.trim() || !team) { setError("Nhập tên vị trí."); return; } }
    else {
      if (!selectedJD?.url || !team) { setError("Chọn vị trí có JD để gửi duyệt."); return; }
      if (!selectedJD.static_ready) { setError('JD chưa có bản tĩnh.'); return; }
    }
    const jd = typing ? null : form.jd_document, title = form.title.trim();
    setBusy(true);
    setError("");
    try {
      if (!id) {
        await api.createRecruitmentRequest({ team_uuid: team, jd_document: jd, title, headcount: form.headcount, submit: true });
      } else {
        await request(`/api/v1/recruitment/requests/${id}/`, { method: "PATCH", body: JSON.stringify(typing ? {jd_document: null, title, headcount: form.headcount} : {jd_document: form.jd_document, headcount: form.headcount}) });
        await request(`/api/v1/recruitment/requests/${id}/submit/`, {method:"POST"});
      }
      await done();
      cancel();
    } catch (e) {
      setError(e instanceof Error ? e.message : "Không lưu được yêu cầu.");
    } finally {
      setBusy(false);
    }
  }
  return (
    <form
      className={cx(surface, "grid min-w-0 animate-pop-in gap-4 p-5")}
      onSubmit={(e) => {
        e.preventDefault();
        void save();
      }}
    >
      <div className="flex items-center gap-3">
        <span className="grid size-9 place-items-center rounded-lg bg-primary-transparent text-primary"><AppIcon name="recruitment" size={18}/></span>
        <div className="grid"><h3 className="text-[15px] font-semibold text-ink">{item ? "Sửa bản nháp" : "Tạo yêu cầu tuyển"}</h3><p className="text-xs text-ink-3">Nội dung, địa điểm và hạn lấy từ JD đã chọn.</p></div>
      </div>
      {error && <Notice onClose={() => setError("")}>{error}</Notice>}
      <div className="grid gap-4 sm:grid-cols-[minmax(0,1fr)_120px]">
        <label className={cx(label, "sm:col-span-2")}>
          Team
          <select
            className={cx(control, "cursor-pointer")}
            required
            disabled={!!id || teams.length === 1}
            value={team}
            onChange={(e) => setTeam(e.target.value)}
          >
            {teams.map((t) => (
              <option key={t.uuid} value={t.uuid}>
                {t.name}
              </option>
            ))}
          </select>
        </label>
        <label className={label}>Vị trí
          {typing ? <input className={control} required maxLength={160} disabled={busy} placeholder="Tên vị trí" value={form.title} onChange={e => setForm({ ...form, jd_document: '', title: e.target.value })} />
          : <select className={cx(control, "cursor-pointer")} required disabled={busy || loadingPositions} value={form.jd_document ?? ''} onChange={e => { if (e.target.value === '__own') { setOwn(true); setForm({ ...form, jd_document: '', title: '' }); return } const jd = positions.find(p => p.uuid === e.target.value); setForm({ ...form, jd_document: e.target.value, title: jd?.title ?? '' }); }}>
            <option value="">{loadingPositions ? 'Đang tải JD…' : item && !form.jd_document ? item.title : 'Chọn vị trí'}</option>
            {form.jd_document && !selectedJD && <option value={form.jd_document}>{form.title} · JD cần kiểm tra</option>}
            {positions.map(p => <option key={p.uuid} value={p.uuid}>{p.title}</option>)}
            {!loadingPositions && <option value="__own">Vị trí khác (chưa có JD)</option>}
          </select>}
        </label>
        <label className={label}>
          Số lượng
          <input
            className={cx(control, "tabular-nums")}
            type="number"
            min="1"
            max="100"
            required
            value={form.headcount}
            onChange={(e) =>
              setForm({ ...form, headcount: Number(e.target.value) })
            }
          />
        </label>
      </div>
      {selectedJD && !selectedJD.static_ready && <p role="status" className={status}><AppIcon name="bell" size={15}/>JD chưa có bản tĩnh.</p>}
      {jdUrl && <p><a className="inline-flex items-center gap-1 text-[13px] font-medium text-primary hover:underline" href={jdUrl} target="_blank" rel="noopener noreferrer">JD nguồn của HR<AppIcon name="external" size={13}/></a></p>}
      <div className="flex flex-wrap items-center gap-2 border-t border-line pt-4">
        <Button type="submit" variant="primary" icon="upload" disabled={busy || (typing ? !form.title.trim() : (!selectedJD?.url || !selectedJD.static_ready))}>
          Gửi duyệt
        </Button>
        <Button
          disabled={busy}
          onClick={cancel}
        >
          Đóng
        </Button>
        <Button variant="ghost" className="ml-auto" icon="zoom" aria-expanded={preview} onClick={()=>setPreview(!preview)}>Xem trước tin tuyển</Button>
      </div>
      {preview && <section className="hiring-preview overflow-hidden rounded-card border border-line bg-surface-2" aria-label="Xem trước tin tuyển">{selectedJD?.static_ready && selectedJD.preview_url ? <iframe className="block h-[70vh] min-h-[420px] w-full border-0 bg-white" title={`JD ${form.title}`} src={selectedJD.preview_url} sandbox="allow-same-origin" referrerPolicy="no-referrer" /> : <p className="px-4 py-8 text-center text-[13px] text-ink-3">{selectedJD ? 'JD chưa có bản tĩnh.' : 'Chọn vị trí để xem JD.'}</p>}</section>}
    </form>
  );
}
