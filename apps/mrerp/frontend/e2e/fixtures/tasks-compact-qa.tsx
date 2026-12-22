import React from 'react'
import {createRoot} from 'react-dom/client'
import {TaskWorkspace} from '../../src/tasks/TaskWorkspace'
import '../../src/index.css'
import '../../src/App.css'
import '../../src/hr-demo.css'
import '../../src/theme/tailwind.css'
const staff = location.search.includes('staff')
const capabilities = ['task_domain.add_task', ...(!staff ? ['task_domain.view_team_tasks','task_domain.accept_task','task_domain.manage_goals','task_domain.manage_recurrences'] : [])]
createRoot(document.getElementById('root')!).render(<main style={{maxWidth:1100,margin:'0 auto',padding:20}}><h1>Giao việc &amp; Tiến độ</h1><TaskWorkspace session={{authenticated:true,employee_uuid:staff?'staff':'lead',display_name:'QA',capabilities} as any}/></main>)
