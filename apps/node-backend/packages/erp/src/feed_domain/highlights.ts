// Port of feed_domain/highlights.py.
// User 03/12/2026 (ADR-0131): the Bảng tin side column — this month's birthdays and the last 30 days' newcomers.
// Since 04/12/2026 only the newest non-admin account of the last 30 days is greeted; since 16/12/2026 the two newest
// staff codes (MRE number highest) are shown, however long ago they joined.
// Names and Teams are already listed to every active employee by the audience picker. A birthday gives only day and
// month, never the year; people who are paused or have left are not listed.
import { currentDb, localDate, now } from '@mrerp/core'
import { title_sql } from '../people_domain/job_titles.js'

export const NEWCOMER_COUNT = 2
export const ACTIVE = ['probation', 'official']

interface Row {
  uuid: string
  display_name: string
  employee_code: string
  job_title: string
  team_name: string | null
  date_of_birth: string | null
  joined_on: string | null
}

export function _person(employee: Row) {
  return {
    employee_uuid: String(employee.uuid),
    display_name: employee.display_name || employee.employee_code,
    team_name: employee.team_name ?? null,
    job_title: employee.job_title || '',
  }
}

/** Python str ordering (code points), not the database collation: sorted() runs in Python. */
const pyCmp = (a: string, b: string) => {
  const x = Array.from(a), y = Array.from(b)
  for (let i = 0; i < Math.min(x.length, y.length); i++) {
    const d = x[i].codePointAt(0)! - y[i].codePointAt(0)!
    if (d) return d
  }
  return x.length - y.length
}

export async function feed_highlights() {
  const today = localDate(now())
  const [, month, day] = today.split('-').map(Number)
  const db = currentDb()
  const select = `SELECT e.uuid, e.display_name, e.employee_code, ${title_sql()} AS job_title, t.name AS team_name, e.date_of_birth::text AS date_of_birth,
      e.joined_on::text AS joined_on
    FROM people_domain_employee e LEFT JOIN people_domain_team t ON t.uuid = e.team_id
    LEFT JOIN auth_user u ON u.id = e.identity_user_id
    WHERE e.employment_status = ANY($1::text[])`
  const birthdays = (await db.query<Row>(`${select} AND EXTRACT(MONTH FROM e.date_of_birth) = $2`, [ACTIVE, month])).rows
  const dob = (r: Row) => Number(r.date_of_birth!.slice(8, 10))
  birthdays.sort((a, b) => (dob(a) - dob(b)) || pyCmp(a.display_name || a.employee_code, b.display_name || b.employee_code))
  // User 16/12/2026: "người mới luôn là 2 nhân sự mới nhất (mã số MRE00 càng cao)" — the two highest MRE codes among people
  // still working, never an admin account (04/12/2026). No time window any more.
  const newcomers = (await db.query<Row>(
    `${select} AND e.employee_code ~* '^MRE[0-9]+$'
       AND NOT COALESCE(u.is_superuser = true, false) AND NOT COALESCE(u.is_staff = true, false)
     ORDER BY substring(e.employee_code from 4)::bigint DESC, e.employee_code DESC LIMIT $2`,
    [ACTIVE, NEWCOMER_COUNT])).rows
  return {
    birthdays: birthdays.map(item => ({ ..._person(item), day: dob(item), month: Number(item.date_of_birth!.slice(5, 7)), is_today: dob(item) === day })),
    newcomers: newcomers.map(item => ({ ..._person(item), joined_on: item.joined_on })),
  }
}
