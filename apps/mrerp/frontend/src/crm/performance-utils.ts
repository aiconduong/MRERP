export const currentMonth = () => { const d = new Date(); return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}` }
export const performanceFields = [['personal_sales', 'Doanh số cá nhân'], ['clearance_target', 'Doanh số xả tồn tối thiểu'], ['clearance_sales', 'Doanh số xả tồn'], ['clearance_profit', 'Lợi nhuận gộp xả tồn'], ['clearance_cost', 'Giá vốn xả tồn']] as const
