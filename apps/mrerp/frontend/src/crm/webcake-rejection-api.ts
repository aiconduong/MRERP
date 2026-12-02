import type {Brief} from './review-detail'
// ADR-0105: shapes and helpers of the "Nhật ký nhận đơn" API, shared by the tab and the Team header.
export type RejectionRow={id:string;reason:'too_large'|'bad_key'|'invalid_request';status:number;code:string;size:number;page_id:string|null;page_name:string;location?:string;display_id:string;placed_at:string;seen_at:string;last_seen_at?:string;attempts:number;team_known:boolean;team_name?:string;workspace?:string;organization_id?:string;ads_code?:string;ads_name?:string;campaign?:string;campaign_id?:string;ad_id?:string;key_hint?:string;key_config?:string;fields?:string[];recovered_at:string|null;recovered_by:'webhook'|'history'|null;state?:GapState|'';state_label?:string;note?:string}
export type GapState='missing'|'pulling'|'paused'|'added'|'processing'|'held'|'excluded'|'other_team'|'test'|'not_found'|'failed'
export type GapRow={display_id:string;from:string|null;to:string|null;recovered_at:string|null;recovered_by:'webhook'|'history'|null;state?:GapState|'';state_label?:string;note?:string;ads_code?:string;ads_name?:string;before?:Brief|null;after?:Brief|null}
export type Workspace={organization_id:string;name:string}
export type RejectionLog={date:string;received:number;held:number;rejected:number;missing:number;recovered:number;limit:number;results:RejectionRow[];webcake_total?:number;webcake_received?:number;gap_missing?:number;gaps?:GapRow[];workspace?:Workspace;can_name_workspace?:boolean;pull?:PullStatus}
/** 23/11: the Team's open pull run. reading = every order of the day on Webcake; importing = the chosen orders. */
export type PullRun={uuid:string;state:'queued'|'scanning'|'importing'|'paused';date:string;count:number;phase:'reading'|'importing';done:number;total:number|null}
export type PullStatus={configured:boolean;active:boolean;paused?:boolean;run?:PullRun|null}
export const rejectionsPath='/api/v1/crm/webcake/manage/rejections/'
export const workspacesPath='/api/v1/crm/webcake/manage/workspaces/'
export const pullPath='/api/v1/crm/webcake/manage/rejections/pull/'
export const historyPath='/api/v1/crm/webcake/manage/history/'
/** Orders of the day that are not in the CRM: skipped numbers when Webcake numbering is known, else refusals. */
export const missingCount=(r:RejectionLog)=>r.webcake_total?(r.gap_missing??0):r.missing
