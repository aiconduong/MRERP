import { useEffect, useRef, useState } from "react";
import { request } from "../api";
import { AppIcon } from "../components/AppIcon";
import type { Page } from "../types";
import { cx } from "../ui/tw";

// Public careers page (local Dreams + Tailwind branch): same texts, fields and requests as before, new look only.
const primaryButton = "inline-flex h-11 cursor-pointer items-center justify-center gap-2 rounded-ctl! border border-primary bg-primary px-5 text-sm font-semibold text-white shadow-xs transition-[background,box-shadow] duration-150 hover:bg-primary-hover focus-visible:shadow-ring focus-visible:outline-none disabled:cursor-not-allowed disabled:opacity-60";
const ghostLink = "inline-flex items-center gap-1.5 text-sm font-medium text-ink-2 transition-colors hover:text-primary";
const fieldLabel = "grid min-w-0 gap-1.5 text-[13px] font-medium text-ink";
const input = "h-11 w-full rounded-ctl! border border-line-2 bg-surface px-3.5 text-[15px] text-ink shadow-xs outline-none transition-[border-color,box-shadow] duration-150 focus:border-primary focus:shadow-ring";

function JDText({ text }: { text: string }) {
  const parts: Array<{ heading: string; lines: string[] }> = [{ heading: '', lines: [] }];
  for (const line of text.split('\n')) {
    if (/^(?:\d+[.\s]+[A-ZÀ-Ỹ]|CÁC THÔNG TIN CẦN LƯU Ý|CÁCH THỨC ỨNG TUYỂN)/u.test(line.trim())) {
      parts.push({ heading: line, lines: [] });
    } else parts[parts.length - 1].lines.push(line);
  }
  return <div className="gap-10 md:columns-2">{parts.map((part, index) => <div className="mb-6 break-inside-avoid" key={index}>
    {part.heading && <h3 className="mb-3 text-[17px] leading-snug font-semibold text-ink">{part.heading}</h3>}
    <p className="text-[15px] leading-[1.7] whitespace-pre-line text-ink-2">{part.lines.join('\n')}</p>
  </div>)}</div>;
}

type Opening = {
  slug: string;
  title: string;
  team_name: string;
  location: string;
  employment_type: string;
  jd_url?: string;
  jd_content?: string;
  jd_view_url?: string;
  description: string;
  requirements: string;
  benefits: string;
  deadline: string | null;
  headcount: number;
};
export function Careers() {
  const applicationSection = useRef<HTMLElement>(null);
  const slug = window.location.pathname.split("/").filter(Boolean)[1];
  const [jobs, setJobs] = useState<Opening[]>([]);
  const [job, setJob] = useState<Opening | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  const [sent, setSent] = useState(false);
  const [next, setNext] = useState<string | null>(null);
  const originalJD = !!(job?.jd_url || job?.jd_content);
  function showApplication() {
    applicationSection.current?.focus({ preventScroll: true });
    applicationSection.current?.scrollIntoView({ behavior: window.matchMedia('(prefers-reduced-motion: reduce)').matches ? 'instant' : 'smooth', block: 'start' });
  }
  useEffect(() => {
    let live = true;
    const go = async () => {
      try {
        if (slug) {
          const j = await request<Opening>(
            `/api/v1/public/recruitment/openings/${encodeURIComponent(slug)}/`,
          );
          if (live) setJob(j);
        } else {
          const p = await request<Page<Opening>>(
            "/api/v1/public/recruitment/openings/",
          );
          if (live) {
            setJobs(p.results);
            setNext(p.next);
          }
        }
      } catch (e) {
        if (live)
          setError(e instanceof Error ? e.message : "Không tải được tin.");
      } finally {
        if (live) setLoading(false);
      }
    };
    void go();
    return () => {
      live = false;
    };
  }, [slug]);
  async function apply(e: React.FormEvent<HTMLFormElement>) {
    e.preventDefault();
    const form = new FormData(e.currentTarget);
    const cv = form.get("cv") as File;
    if (!(cv instanceof File) || !cv.size) {
      setError("Vui lòng chọn CV.");
      return;
    }
    if (cv.size > 10 * 1024 * 1024) {
      setError("CV tối đa 10 MB.");
      return;
    }
    setBusy(true);
    setError("");
    try {
      await request(
        `/api/v1/public/recruitment/openings/${encodeURIComponent(slug)}/applications/`,
        { method: "POST", body: form },
      );
      setSent(true);
    } catch (e) {
      setError(e instanceof Error ? e.message : "Không gửi được hồ sơ.");
    } finally {
      setBusy(false);
    }
  }
  const meta = (parts: Array<string | null | undefined | false>) => parts.filter(Boolean) as string[];
  return (
    <main className="tw relative min-h-dvh overflow-x-clip bg-canvas text-ink">
      <div aria-hidden="true" className="pointer-events-none absolute inset-x-0 top-0 h-[420px] bg-[radial-gradient(60%_80%_at_15%_0%,color-mix(in_srgb,var(--color-primary)_14%,transparent),transparent_70%),radial-gradient(50%_70%_at_95%_10%,color-mix(in_srgb,var(--color-info)_10%,transparent),transparent_70%)]"/>
      {!originalJD && <header className="sticky top-0 z-20 border-b border-line/70 bg-canvas/80 backdrop-blur-md">
        <div className="mx-auto flex h-16 max-w-6xl items-center justify-between gap-4 px-5 sm:px-8">
          <a href="/careers" className="inline-flex items-center">
            <img src="/brand/mr-ecom-logo.png" alt="MR ECOM" className="h-8 w-auto" />
          </a>
          <a href="/" className={cx(ghostLink, "rounded-ctl border border-line-2 bg-surface px-3.5 py-2 shadow-xs hover:border-primary/40")}>Đăng nhập nội bộ</a>
        </div>
      </header>}
      <div className="relative mx-auto max-w-6xl px-5 pb-24 sm:px-8">
      {error && !job && (
        <div role="alert" className="mt-8 rounded-card border border-danger/20 bg-danger-transparent px-4 py-3 text-sm text-danger">
          {error}
        </div>
      )}
      {loading ? (
        <p role="status" className="flex items-center gap-2 py-24 text-sm text-ink-3"><span className="size-4 animate-spin rounded-full border-2 border-line-2 border-t-primary" aria-hidden="true"/>Đang tải tin tuyển dụng…</p>
      ) : !slug ? (
        <>
          <div className="grid max-w-3xl gap-4 pt-16 pb-10 sm:pt-24">
            <h1 className="text-[40px] leading-[1.05] font-semibold tracking-[-0.025em] text-balance text-ink sm:text-[56px]">Cơ hội tại MR ECOM</h1>
            <p className="max-w-xl text-[17px] leading-relaxed text-pretty text-ink-2">
              Tìm vị trí phù hợp và gửi hồ sơ trực tiếp cho đội ngũ tuyển dụng.
            </p>
          </div>
          <section className="grid gap-3">
            {jobs.length === 0 && (
              <p className="rounded-card border border-dashed border-line-2 bg-surface px-6 py-12 text-center text-[15px] text-ink-2">
                Hiện chưa có vị trí đang nhận hồ sơ. Bạn có thể quay lại sau.
              </p>
            )}
            {jobs.map((j) => (
              <a
                key={j.slug}
                className="group grid gap-3 rounded-2xl border border-line bg-surface px-6 py-5 shadow-card transition-[border-color,box-shadow,transform] duration-200 hover:-translate-y-0.5 hover:border-primary/40 hover:shadow-pop focus-visible:shadow-ring focus-visible:outline-none sm:grid-cols-[minmax(0,1fr)_auto] sm:items-center sm:gap-6"
                href={`/careers/${j.slug}`}
              >
                <div className="grid min-w-0 gap-1.5">
                  <h2 className="text-lg leading-snug font-semibold text-ink transition-colors group-hover:text-primary">{j.title}</h2>
                  <p className="flex flex-wrap gap-x-2 gap-y-1 text-sm text-ink-3">
                    {meta([j.team_name, j.location, j.employment_type]).join(' · ')}
                  </p>
                </div>
                <span className="flex items-center justify-between gap-4 sm:justify-end">
                  <span className="inline-flex h-7 items-center rounded-full bg-primary-transparent px-3 text-[13px] font-medium text-primary tabular-nums">{j.deadline ? `Nhận hồ sơ đến ${j.deadline}` : "Đang nhận hồ sơ"}</span>
                  <span aria-hidden="true" className="grid size-9 place-items-center rounded-full border border-line text-ink-3 transition-[background,color,border-color,transform] duration-200 group-hover:translate-x-0.5 group-hover:border-primary group-hover:bg-primary group-hover:text-white"><AppIcon name="chevronRight" size={16}/></span>
                </span>
              </a>
            ))}
          </section>
          {next && (
            <button
              className={cx(primaryButton, "mt-8 border-line-2 bg-surface text-ink hover:bg-surface-2")}
              disabled={busy}
              onClick={async () => {
                setBusy(true);
                try {
                  const u = new URL(next, location.origin);
                  const p = await request<Page<Opening>>(u.pathname + u.search);
                  setJobs([...jobs, ...p.results]);
                  setNext(p.next);
                } catch {
                  setError("Không tải được trang tiếp theo.");
                } finally {
                  setBusy(false);
                }
              }}
            >
              Xem thêm vị trí
            </button>
          )}
        </>
      ) : job ? (
        <>
          {originalJD ? <>
            <nav className="sticky top-0 z-20 -mx-5 flex items-center justify-between gap-4 border-b border-line/70 bg-canvas/85 px-5 py-3 backdrop-blur-md sm:-mx-8 sm:px-8" aria-label="Tin tuyển dụng">
              <a href="/careers" className={ghostLink}><AppIcon name="chevronLeft" size={16}/>Tất cả vị trí</a>
              <div>
                {!sent && <button type="button" className={cx(primaryButton, "h-10")} onClick={showApplication}>Ứng tuyển</button>}
              </div>
            </nav>
            <h1 className="sr-only">{job.title}</h1>
          </> : <div className="grid gap-4 pt-10 pb-8 sm:pt-14">
          <a href="/careers" className={cx(ghostLink, "w-max")}><AppIcon name="chevronLeft" size={16}/>Tất cả vị trí</a>
          <h1 className="max-w-4xl text-[34px] leading-[1.1] font-semibold tracking-[-0.02em] text-balance text-ink sm:text-[46px]">{job.title}</h1>
          <p className="text-[15px] text-ink-2 tabular-nums">
            {[job.location, job.employment_type, `${job.headcount} vị trí`].filter(Boolean).join(' · ')} ·
            {job.deadline ? `Hạn ${job.deadline}` : "Đang nhận hồ sơ"}
          </p>
          {!sent && <button type="button" className={cx(primaryButton, "mt-2 w-max")} onClick={showApplication}>Ứng tuyển ngay<AppIcon name="chevronRight" size={16}/></button>}
          </div>}
          <div className={cx("grid items-start gap-8", originalJD ? "pt-8" : "border-t border-line pt-10", "lg:grid-cols-[minmax(0,1fr)_380px] lg:gap-12")}>
            {originalJD ? <section className="grid min-h-60 place-items-center rounded-2xl border border-dashed border-line-2 bg-surface px-6 py-16 text-center" aria-label="JD gốc">
              <p role="status" className="max-w-sm text-[15px] text-ink-2">JD chưa có bản tĩnh. Vui lòng thử lại sau.</p>
            </section> : <article className="grid min-w-0 gap-10" aria-label="Nội dung tin tuyển dụng">
              {(["description", "requirements", "benefits"] as const).map(
                (key, i) => (
                  job[key] ? <section key={key} className="grid gap-5">
                    <h2 className="flex items-center gap-3 text-[22px] font-semibold tracking-[-0.01em] text-ink"><span aria-hidden="true" className="h-6 w-1 rounded-full bg-primary"/>
                      {["Mô tả công việc", "Yêu cầu ứng viên", "Quyền lợi"][i]}
                    </h2>
                    <JDText text={job[key]} />
                  </section> : null
                ),
              )}
            </article>}
            <section className="scroll-mt-24 rounded-2xl border border-line bg-surface p-6 shadow-card outline-none focus-visible:shadow-ring lg:sticky lg:top-24" ref={applicationSection} tabIndex={-1} aria-label="Form ứng tuyển">
              {sent ? (
                <div role="status" className="grid justify-items-center gap-3 py-8 text-center">
                  <span aria-hidden="true" className="grid size-14 place-items-center rounded-full bg-success-transparent text-success ring-8 ring-success-transparent/50"><AppIcon name="check" size={26}/></span>
                  <h2 className="text-xl font-semibold text-ink">Đã nhận hồ sơ</h2>
                </div>
              ) : (
                <form className="grid gap-5" onSubmit={apply}>
                  <h2 className="text-xl font-semibold tracking-[-0.01em] text-ink">Ứng tuyển</h2>
                  <label className={fieldLabel}>
                    Họ tên
                    <input
                      className={input}
                      name="full_name"
                      required
                      maxLength={160}
                      autoComplete="name"
                    />
                  </label>
                  <label className={fieldLabel}>
                    CV
                    <input
                      className="block w-full cursor-pointer rounded-ctl! border border-dashed border-line-2 bg-surface-2 p-2 text-sm text-ink-2 transition-colors hover:border-primary/50 file:mr-3 file:h-9 file:cursor-pointer file:rounded-ctl file:border-0 file:bg-primary-transparent file:px-4 file:text-sm file:font-semibold file:text-primary"
                      name="cv"
                      aria-label="CV"
                      type="file"
                      accept=".pdf,.doc,.docx"
                      required
                      aria-describedby="career-cv-help"
                    />
                    <small id="career-cv-help" className="text-xs font-normal text-ink-3">PDF, DOC, DOCX · Tối đa 10 MB</small>
                  </label>
                  <label className="flex cursor-pointer items-start gap-3 rounded-card border border-line p-3.5 text-[13px] leading-relaxed text-ink-2 transition-colors has-[:checked]:border-primary/40 has-[:checked]:bg-primary-transparent">
                    <input
                      className="mt-0.5 size-4 shrink-0 accent-primary"
                      type="checkbox"
                      name="consent"
                      value="true"
                      required
                    />
                    Tôi đồng ý để MR ECOM lưu và xử lý hồ sơ tuyển dụng.
                  </label>
                  <div aria-live="polite">
                    {error && (
                      <p role="alert" className="rounded-ctl border border-danger/20 bg-danger-transparent px-3.5 py-2.5 text-sm text-danger">
                        {error}
                      </p>
                    )}
                  </div>
                  <button className={cx(primaryButton, "w-full")} disabled={busy}>
                    {busy ? "Đang gửi…" : "Gửi hồ sơ"}
                  </button>
                </form>
              )}
            </section>
          </div>
        </>
      ) : (
        <p className="py-24 text-[15px] text-ink-2">
          Tin không còn nhận hồ sơ. <a className="font-medium text-primary hover:underline" href="/careers">Xem vị trí khác</a>
        </p>
      )}
      </div>
    </main>
  );
}
