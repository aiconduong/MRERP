import type { Employee } from '../types'

export type Job = 'all' | 'google' | 'facebook' | 'test' | 'other'
const JOBS: Record<string, Job> = { 'Ads Google': 'google', 'Ads Facebook': 'facebook', Test: 'test' }
/** ADR-0168: someone on Ads + Test is on both cards. */
export const jobsOf = (e: Employee): Job[] => [...new Set([e.job_title, e.second_job_title].filter(Boolean).map(title => JOBS[title!] ?? 'other'))].concat(e.job_title ? [] : ['other'])
