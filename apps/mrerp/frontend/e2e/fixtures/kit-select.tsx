import { useState } from 'react'
import { createRoot } from 'react-dom/client'
import { Select } from '../../src/ui/kit'
import '../../src/theme/tailwind.css'

export function Fixture() {
  const [value, setValue] = useState<string | number>(-1)
  const [change, setChange] = useState('')
  return <dialog ref={node => { if (node && !node.open) node.showModal() }} aria-label="Bộ lọc">
    <div className="tw grid gap-3 p-3">
      <label>Kỳ báo cáo
        <Select id="period" title="Đổi kỳ báo cáo" className="max-w-28" value={value}
          onChange={({ target, currentTarget }) => {
            setValue(target.value)
            setChange(JSON.stringify([target.value, currentTarget.value]))
          }}>
          <option>Khoảng thời gian dài đang được chọn</option>
          <>
            {value === 'optional' && <option>Đã ẩn</option>}
            {null}
            <option value={2} disabled>Tháng {2}</option>
            {[3, 4].map(month => <option key={month} value={month}>Tháng {month}</option>)}
            <option value={3}>Kỳ tháng 3</option>
          </>
        </Select>
      </label>
      <Select disabled aria-label="Bộ lọc bị khóa" value="" onChange={() => {}}>
        <option value="">Không khả dụng</option>
      </Select>
      <output aria-label="Dữ liệu thay đổi">{change}</output>
    </div>
  </dialog>
}

createRoot(document.getElementById('root')!).render(<Fixture/>)
