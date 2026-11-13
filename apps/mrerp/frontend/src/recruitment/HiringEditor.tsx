import { useEffect, useState } from "react";
import { api, request } from "../api";
import type { HiringRequest } from "../types";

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
  const jdUrl = selectedJD?.url || (form.jd_document ? item?.jd_url : '');
  const [preview, setPreview] = useState(false);
  const [busy, setBusy] = useState(false);
  async function save() {
    if (!selectedJD?.url || !team) { setError("Chọn vị trí có JD để gửi duyệt."); return; }
    if (!selectedJD.static_ready) { setError('JD chưa có bản tĩnh.'); return; }
    setBusy(true);
    setError("");
    try {
      if (!id) {
        await api.createRecruitmentRequest({ team_uuid: team, jd_document: form.jd_document, title: form.title, headcount: form.headcount, submit: true });
      } else {
        await request(`/api/v1/recruitment/requests/${id}/`, { method: "PATCH", body: JSON.stringify({jd_document: form.jd_document, headcount: form.headcount}) });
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
      className="phase3-form hiring-editor"
      onSubmit={(e) => {
        e.preventDefault();
        void save();
      }}
    >
      <h3>{item ? "Sửa bản nháp" : "Tạo yêu cầu tuyển"}</h3>
      {error && (
        <div className="alert alert--error" role="alert">
          {error}
        </div>
      )}
      <label>
        Team
        <select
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
      <label>Vị trí
        <select required disabled={busy || loadingPositions} value={form.jd_document ?? ''} onChange={e => { const jd = positions.find(p => p.uuid === e.target.value); setForm({ ...form, jd_document: e.target.value, title: jd?.title ?? '' }); }}>
          <option value="">{loadingPositions ? 'Đang tải JD…' : item && !form.jd_document ? item.title : 'Chọn vị trí'}</option>
          {form.jd_document && !selectedJD && <option value={form.jd_document}>{form.title} · JD cần kiểm tra</option>}
          {positions.map(p => <option key={p.uuid} value={p.uuid}>{p.title}</option>)}
        </select>
      </label>
      {selectedJD && !selectedJD.static_ready && <p role="status">JD chưa có bản tĩnh.</p>}
      {jdUrl && <p className="hiring-jd-link"><a href={jdUrl} target="_blank" rel="noopener noreferrer">JD nguồn của HR</a></p>}
      {!loadingPositions && positions.length === 0 && <p role="status">Chưa có JD khả dụng trong Tài liệu.</p>}
      <label>
        Số lượng
        <input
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
      <button type="button" className="secondary-button" aria-expanded={preview} onClick={()=>setPreview(!preview)}>Xem trước tin tuyển</button>
      <div className="row-actions">
        <button className="primary-button" disabled={busy || !selectedJD?.url || !selectedJD.static_ready}>
          Gửi duyệt
        </button>
        <button
          type="button"
          className="secondary-button"
          disabled={busy}
          onClick={cancel}
        >
          Đóng
        </button>
      </div>
      {preview && <section className="hiring-preview" aria-label="Xem trước tin tuyển">{selectedJD?.static_ready && selectedJD.preview_url ? <iframe className="career-original-frame" title={`JD ${form.title}`} src={selectedJD.preview_url} sandbox="allow-same-origin" referrerPolicy="no-referrer" /> : <p>{selectedJD ? 'JD chưa có bản tĩnh.' : 'Chọn vị trí để xem JD.'}</p>}</section>}
    </form>
  );
}
