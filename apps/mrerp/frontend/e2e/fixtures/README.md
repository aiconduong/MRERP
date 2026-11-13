# Fixture kiểm thử demo HR

`hr_demo.py` chỉ tạo KPI tháng trước và ứng viên giả cho `hr-demo-upgrade.spec.ts`. Guard chung từ chối database đang dùng: SQLite phải nằm trong `tmp/`; PostgreSQL phải có `MRERP_ENV=test`, tên bắt đầu `mrerp_qa_` và khớp chính xác `MRERP_QA_DATABASE`. Không chạy fixture hoặc `seed_demo` trên database local/demo.

Để chạy toàn bộ E2E, dùng `python scripts/qa_e2e.py --output tmp/qa-e2e` sau khi migrate và khởi động backend/frontend QA. Đặt `DJANGO_SETTINGS_MODULE=config.settings`, `PYTHONPATH=apps/mrerp/backend`, `E2E_DEMO_PASSWORD`, `E2E_BASE_URL` là URL loopback trên cổng QA riêng. Runner từ chối cổng local 4173 và demo 4180; reset dữ liệu mỗi file spec, seed dữ liệu giả và sinh workbook 60 người bằng `source_workbook.py`. Các test trong cùng spec vẫn dùng luồng fixture riêng của spec. Worker/Beat nên dừng trong lượt reset E2E; kiểm tra phục hồi queue chạy riêng.

Workbook sinh tại thư mục bằng chứng trong `tmp/`, không đọc file HR thật và không cần file ngoài máy. `python scripts/test_qa_guards.py` kiểm tra guard từ chối local/demo/production, sai tên database và đường dẫn SQLite thoát `tmp/`.

Từ root repository, dùng Python virtualenv đã cài `apps/mrerp/backend/requirements.txt`. Chuẩn bị trong một cửa sổ PowerShell riêng:

```powershell
$env:MRERP_DB_ENGINE = 'sqlite'
$taskDbName = 'hr-e2e-' + [guid]::NewGuid().ToString('N') + '.sqlite3'
$env:MRERP_SQLITE_PATH = Join-Path $PWD "tmp/$taskDbName"
$env:MRERP_MEDIA_ROOT = Join-Path $PWD "tmp/$taskDbName-media"
$env:MRERP_CSRF_TRUSTED_ORIGINS = 'http://127.0.0.1:4177'
$env:DJANGO_SETTINGS_MODULE = 'config.settings'
$env:PYTHONPATH = Join-Path $PWD 'apps/mrerp/backend'
.venv/Scripts/python.exe apps/mrerp/backend/manage.py migrate --noinput
.venv/Scripts/python.exe apps/mrerp/backend/manage.py seed_demo --password Playwright-Only-1234!
.venv/Scripts/python.exe apps/mrerp/frontend/e2e/fixtures/hr_demo.py
.venv/Scripts/python.exe apps/mrerp/backend/manage.py runserver 127.0.0.1:8007 --noreload
```

Mật khẩu trên chỉ dành cho tài khoản giả trong DB test. Mở cửa sổ PowerShell thứ hai tại root:

```powershell
$env:VITE_API_PROXY_TARGET = 'http://127.0.0.1:8007'
npm --prefix apps/mrerp/frontend run dev -- --host 127.0.0.1 --port 4177 --strictPort
```

Sau khi hai server sẵn sàng, cửa sổ thứ ba:

```powershell
$env:E2E_BASE_URL = 'http://127.0.0.1:4177'
npm --prefix apps/mrerp/frontend run e2e -- hr-demo-upgrade.spec.ts
```

Dừng hai server bằng Ctrl+C sau kiểm thử. Các file test/media nằm trong `tmp/` bị Git ignore; không thay database/media của Docker local. Bài test kiểm ba luồng KPI, phỏng vấn/pipeline và nghỉ nửa ngày thứ Bảy; không phải seed demo nghiệp vụ thật hay đánh giá tải production.
