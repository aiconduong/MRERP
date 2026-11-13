const form = document.querySelector('#apply');
const fields = form.querySelector('fieldset');
const message = document.querySelector('#message');
const submit = form.querySelector('[type=submit]');
const endpoint = `/api/v1/public/recruitment/openings/${encodeURIComponent(form.dataset.opening)}/`;
let available = false;
let sending = false;

function showMessage(text, error = false) {
  message.textContent = text;
  message.classList.toggle('error', error);
  message.setAttribute('role', error ? 'alert' : 'status');
}

async function checkOpening() {
  fields.disabled = true;
  showMessage('Đang kiểm tra tin tuyển dụng…');
  try {
    const response = await fetch(endpoint, { credentials:'same-origin', cache:'no-store', signal:AbortSignal.timeout(10000) });
    if (response.status === 404) {
      showMessage('Tin không còn nhận hồ sơ.');
      return;
    }
    if (!response.ok) throw new Error();
    const opening = await response.json();
    if (opening.slug !== form.dataset.opening) throw new Error();
    available = true;
    fields.disabled = false;
    showMessage('');
  } catch {
    showMessage('Chưa kiểm tra được tin tuyển dụng.', true);
    const retry = document.createElement('button');
    retry.type = 'button';
    retry.className = 'retry';
    retry.textContent = 'Thử lại';
    retry.addEventListener('click', checkOpening);
    message.append(retry);
  }
}

form.addEventListener('submit', async (event) => {
  event.preventDefault();
  if (!available || sending || !form.reportValidity()) return;
  const data = new FormData(form);
  const cv = data.get('cv');
  if (!(cv instanceof File) || !cv.size) return showMessage('Vui lòng chọn CV.', true);
  if (cv.size > 10 * 1024 * 1024) return showMessage('CV tối đa 10 MB.', true);
  if (!/\.(pdf|doc|docx)$/i.test(cv.name)) return showMessage('CV phải là PDF, DOC hoặc DOCX.', true);
  if (!String(data.get('full_name') || '').trim()) return showMessage('Vui lòng nhập họ tên.', true);
  sending = true;
  submit.disabled = true;
  submit.textContent = 'Đang gửi…';
  showMessage('');
  try {
    // No timeout/retry for POST: an interrupted response may already have saved a CV.
    const response = await fetch(`${endpoint}applications/`, { method:'POST', body:data, credentials:'same-origin' });
    const payload = await response.json().catch(() => ({}));
    if (!response.ok) {
      if (response.status === 404) {
        available = false;
        fields.disabled = true;
        throw new Error('Tin không còn nhận hồ sơ.');
      }
      const errors = payload.errors && typeof payload.errors === 'object' ? Object.values(payload.errors).flat(2).join(' ') : '';
      throw new Error(errors || payload.detail || (response.status === 429 ? 'Bạn đã gửi quá nhiều lần. Vui lòng thử lại sau.' : 'Không gửi được hồ sơ. Vui lòng thử lại.'));
    }
    form.hidden = true;
    document.querySelector('#apply-title').textContent = 'Đã nhận hồ sơ';
    showMessage('');
    document.querySelector('#application').focus();
  } catch (error) {
    showMessage(error instanceof Error && error.message !== 'Failed to fetch' ? error.message : 'Mất kết nối khi gửi. Vui lòng kiểm tra trước khi gửi lại.', true);
  } finally {
    sending = false;
    submit.disabled = false;
    submit.textContent = 'Gửi hồ sơ';
  }
});

void checkOpening();
