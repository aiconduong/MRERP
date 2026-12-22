import { projectStatus, type ProgressTone } from '../projectStatus'
import { Badge, Card, StatCard, surface } from '../ui/kit'
import { cx } from '../ui/tw'
import { ScreenHeader } from '../settings/ui'

const badgeTone: Record<ProgressTone, string> = { done: 'official', active: 'primary', planned: 'neutral', blocked: 'terminated', prototype: 'probation' }
const barTone: Record<ProgressTone, string> = { done: 'bg-success', active: 'bg-primary', planned: 'bg-ink-3', blocked: 'bg-danger', prototype: 'bg-warning' }

function Bar({ percent, tone = 'active', className }: { percent: number; tone?: ProgressTone; className?: string }) {
  return <span className={cx('block h-1.5 overflow-hidden rounded-full bg-surface-2 ring-1 ring-line ring-inset', className)} aria-hidden="true"><span className={cx('block h-full rounded-full', barTone[tone])} style={{ width: `${percent}%` }}/></span>
}

export function ProjectProgress() {
  const completedModules = projectStatus.modules.filter((module) => module.percent === 100).length
  const overall = projectStatus.overallPercent
  return <div className="tw grid gap-5 pb-12">
    <section className={cx(surface, 'grid items-center gap-6 p-6 md:grid-cols-[minmax(0,1fr)_auto] max-sm:p-4')}>
      <div className="grid gap-3">
        <ScreenHeader eyebrow={<>Project delivery · Cập nhật <span className="tabular-nums">{projectStatus.updatedAt}</span></>} title="MRERP đang được xây đến đâu?" description="Tiến độ được đối chiếu với roadmap, story, code và bằng chứng kiểm thử. Prototype không được tính như một tính năng production đã hoàn thành."/>
        <span className="inline-flex w-max max-w-full items-center gap-2 rounded-full bg-primary-transparent px-3 py-1 text-[13px] font-medium text-primary"><span className="size-1.5 animate-pulse rounded-full bg-primary" aria-hidden="true"/>{projectStatus.currentPhase} · {projectStatus.currentPhaseName}</span>
      </div>
      <div className="relative grid size-36 place-items-center justify-self-center rounded-full max-sm:size-28" style={{ background: `conic-gradient(var(--color-primary) ${overall * 3.6}deg, var(--color-surface-2) 0)` }}>
        <div className="grid size-[calc(100%-18px)] place-content-center rounded-full bg-surface text-center ring-1 ring-line">
          <strong className="text-3xl leading-none font-semibold tracking-tight text-ink tabular-nums max-sm:text-2xl">{overall}%</strong>
          <span className="mt-1 text-xs text-ink-3">toàn dự án</span>
        </div>
      </div>
    </section>

    <section className="grid grid-cols-2 gap-3 lg:grid-cols-4" aria-label="Tóm tắt">
      <StatCard icon="kanban" tone="primary" label="Modules theo kế hoạch" value={projectStatus.modules.length} share={completedModules / projectStatus.modules.length} hint={`${completedModules} module hoàn tất 100%`}/>
      <StatCard icon="check" tone="success" label="Quyết định đã giải quyết" value={projectStatus.decisions.resolved} share={projectStatus.decisions.resolved / (projectStatus.decisions.resolved + projectStatus.decisions.open)} hint={`${projectStatus.decisions.open} open decisions còn lại`}/>
      <StatCard icon="shield" tone="info" label="Backend tests tự động" value={projectStatus.automatedTestCount} hint="6 luồng E2E chạy riêng trên Chromium"/>
      <StatCard icon="lock" tone="warning" label="Ưu tiên quyết định" value="OD-13" hint="Policy công, phép và lương vẫn mở"/>
    </section>

    <Card title="Tiến độ theo phase" description={projectStatus.calculation} bodyClassName="grid gap-3 sm:grid-cols-2 xl:grid-cols-6">
      {projectStatus.phases.map((phase) => <article key={phase.id} className="grid content-start gap-2 rounded-lg border border-line bg-surface-2 p-3.5">
        <div className="flex items-center justify-between gap-2"><span className="rounded-md bg-surface px-1.5 py-0.5 text-[11px] font-semibold text-ink-2 ring-1 ring-line">{phase.id}</span><b className="text-sm font-semibold text-ink tabular-nums">{phase.percent}%</b></div>
        <strong className="text-[13px] font-semibold text-ink">{phase.name}</strong>
        <Bar percent={phase.percent} tone={phase.tone}/>
        <small className="text-xs text-ink-3">{phase.state}</small>
      </article>)}
    </Card>

    <div className="grid items-start gap-5 xl:grid-cols-[minmax(0,1fr)_360px]">
      <Card title="Bản đồ hoàn thiện" description={`${projectStatus.modules.length} modules`} actions={<span className="flex items-center gap-3 text-xs text-ink-3"><span className="inline-flex items-center gap-1.5"><i className="size-2 rounded-full bg-primary"/>Production slice</span><span className="inline-flex items-center gap-1.5"><i className="size-2 rounded-full bg-ink-3"/>Prototype/kế hoạch</span></span>} bodyClassName="grid gap-3 sm:grid-cols-2 2xl:grid-cols-3">
        {projectStatus.modules.map((module) => <article key={module.name} className="grid content-start gap-2 rounded-lg border border-line p-3.5 transition-colors hover:border-line-2">
          <div className="flex items-center justify-between gap-2"><Badge tone={badgeTone[module.tone]} className="max-w-[80%] truncate">{module.state}</Badge><b className="text-sm font-semibold text-ink tabular-nums">{module.percent}%</b></div>
          <h3 className="text-sm font-semibold text-ink">{module.name}</h3>
          <small className="-mt-1 text-xs text-ink-3">{module.phase}</small>
          <Bar percent={module.percent} tone={module.tone}/>
          <p className="text-xs text-ink-2">{module.next}</p>
        </article>)}
      </Card>
      <aside className="grid gap-5">
        <Card title="Bằng chứng hiện tại" description="Quality signals" bodyClassName="grid gap-3.5">
          {projectStatus.quality.map((item) => <div key={item.label} className="grid gap-1.5">
            <div className="flex items-baseline justify-between gap-3"><span className="grid min-w-0"><b className="text-[13px] font-medium text-ink">{item.label}</b><em className="text-xs not-italic text-ink-3">{item.state}</em></span><strong className="text-[13px] font-semibold text-ink tabular-nums">{item.value}%</strong></div>
            <Bar percent={item.value} tone={item.value === 100 ? 'done' : item.value === 0 ? 'blocked' : 'active'}/>
          </div>)}
        </Card>
        <Card title="Việc cần làm tiếp" description="Next gates" bodyClassName="grid gap-4">
          <ol className="grid gap-2.5">{projectStatus.nextGates.map((gate, index) => <li key={gate} className="flex gap-2.5 text-[13px] text-ink-2"><span className="grid size-5 shrink-0 place-items-center rounded-full bg-surface-2 text-[11px] font-semibold text-ink-2 ring-1 ring-line tabular-nums">{index + 1}</span><span>{gate}</span></li>)}</ol>
          <div className="grid gap-0.5 rounded-lg border border-warning/25 bg-warning-transparent px-3.5 py-2.5"><span className="text-xs text-warning">Decision debt ưu tiên</span><strong className="text-[13px] font-semibold text-ink">{projectStatus.decisions.priority}</strong></div>
        </Card>
      </aside>
    </div>
    <p className="text-center text-xs text-ink-3">Màn hình Tiến độ là công cụ quản trị tạm thời và sẽ tự ẩn khi tổng tiến độ đạt 100%.</p>
  </div>
}
