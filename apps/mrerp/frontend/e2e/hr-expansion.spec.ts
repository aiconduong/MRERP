import { expect, test } from "@playwright/test";
import fs from "node:fs";
const password = process.env.E2E_DEMO_PASSWORD ?? "Playwright-Only-1234!";
async function login(page: import("@playwright/test").Page, name: string) {
  await page.goto("/");
  await page.getByLabel("Tài khoản", { exact: true }).fill(name);
  await page.getByLabel("Mật khẩu", { exact: true }).fill(password);
  await page.getByRole("button", { name: "Đăng nhập MRERP" }).click();
  await expect(page.getByLabel("Xem theo vai trò debug")).toBeVisible();
}
async function persona(page: import("@playwright/test").Page, name: string) {
  await page.getByLabel("Xem theo vai trò debug").selectOption(name);
  await expect(page.getByLabel("Xem theo vai trò debug")).toHaveValue(name);
}
const screenshots = "../../../.impeccable/review";
test("Leader gửi tuyển → HR duyệt → ứng viên public → pipeline Team", async ({
  page,
  browser,
}) => {
  const title = 'Nhân viên Ads QA'; // JD from the E2E fixture; positions come from Documents.
  await login(page, "leader.demo");
  await page.getByRole("button", { name: "Tuyển dụng", exact: true }).click();
  await page.getByRole("tab", { name: /Tin tuyển/ }).click();
  await page.getByRole("button", {name:"Bản nháp & chờ duyệt"}).click();
  await page
    .getByRole("button", { name: "Tạo tin tuyển", exact: true })
    .click();
  await page.getByLabel("Vị trí").selectOption({ label: title });
  // Content, location and dates now come from the selected JD (no free-text fields).
  await page.getByRole('button', {name:'Xem trước tin tuyển'}).click();
  await expect(page.getByRole('region', {name:'Xem trước tin tuyển'})).toBeVisible();
  // A static JD previews as the published page in an iframe titled with the position.
  await expect(page.locator('.hiring-preview iframe')).toHaveAttribute('title', `JD ${title}`);
  await expect(page.locator('.hiring-preview')).not.toContainText('Lý do nội bộ bí mật');
  await expect(page.locator('.hiring-preview')).not.toContainText('Phụ trách kiểm thử nội bộ');
  await page.getByRole("button", { name: "Gửi duyệt", exact: true }).click();
  await expect(
    page.locator(".recruitment-request-row").filter({ hasText: title }),
  ).toContainText("Chờ duyệt");
  await persona(page, "hr.demo");
  await page.getByRole("button", { name: "Tuyển dụng", exact: true }).click();
  await page.getByRole("tab", { name: /Tin tuyển/ }).click();
  await page.getByRole("button", {name:"Bản nháp & chờ duyệt"}).click();
  await page
    .locator(".recruitment-request-row")
    .filter({ hasText: title })
    .getByRole("button", { name: "Duyệt", exact: true })
    .click();
  await page.getByRole("button", { name: "Tin đã duyệt" }).click();
  const href = await page
    .locator(".recruitment-request-row")
    .filter({ hasText: title })
    .getByRole("link", { name: "Xem tin tuyển dụng" })
    .getAttribute("href");
  // The public page is the static JD (served by the static careers middleware,
  // covered by careers-static*.spec). Apply as an anonymous candidate through the
  // same public endpoint its form posts to.
  const slug = new URL(href!, 'http://local').pathname.split('/').filter(Boolean).pop();
  const context = await browser.newContext({ baseURL: test.info().project.use.baseURL });
  const applied = await context.request.post(`/api/v1/public/recruitment/openings/${slug}/applications/`, {
    multipart: {
      full_name: "Phạm Thùy Linh",
      consent: "true",
      cv: { name: "cv.pdf", mimeType: "application/pdf", buffer: Buffer.from("%PDF-1.4 synthetic CV") },
    },
  });
  expect(applied.status(), await applied.text()).toBeLessThan(300);
  await context.close();
  await persona(page, "leader.demo");
  await page.getByRole("button", { name: "Tuyển dụng", exact: true }).click();
  await page.locator(".candidate-card").filter({ hasText: title }).click();
  await expect(
    page.locator('.candidate-inspector').getByRole('link', { name: 'cv.pdf' }),
  ).toBeVisible();
  await page.getByRole("button", { name: "Sàng lọc", exact: true }).click();
  await expect(page.locator(".candidate-inspector")).toContainText("Sàng lọc");
  await page.getByRole("button", {name:"Phỏng vấn", exact:true}).click();
  await expect(page.locator(".candidate-inspector")).toContainText("Phỏng vấn");
  await expect(page.getByRole("button", {name:"Đề nghị", exact:true})).toHaveCount(0);
  await page.getByRole("button", {name:"Đã tuyển", exact:true}).click();
  await expect(page.locator(".candidate-inspector")).toContainText("Đã tuyển");
});
test("KPI tháng → chốt → nhân sự xác nhận → HR mở lại", async ({ page }) => {
  await login(page, "leader.demo");
  await page.getByRole("button", { name: "Đánh giá & Đổi thưởng", exact: true }).click();
  await page
    .getByRole("button", { name: "Đánh giá nhân sự", exact: true })
    .click();
  await page.getByRole('button', { name: 'Phiếu đánh giá', exact: true }).click();
  const month = `${2100 + (Math.floor(Date.now() / 1000) % 7000)}-10`;
  await page.getByLabel("Tháng đánh giá").fill(month);
  const employeeRow = page.locator('.performance-person').filter({ hasText: 'Nguyễn Minh Anh' });
  await expect(employeeRow).toContainText('Chưa tạo');
  await employeeRow.click();
  await expect(page.getByLabel("Tên KPI 1", { exact: true })).toBeVisible();
  fs.mkdirSync(screenshots, { recursive: true });
  await page.setViewportSize({ width: 1440, height: 1000 });
  await page.evaluate(() => window.scrollTo(0, 0));
  await page.screenshot({ path: `${screenshots}/performance-entry-desktop.png`, fullPage: true });
  await page.setViewportSize({ width: 390, height: 844 });
  await page.evaluate(() => window.scrollTo(0, 0));
  await page.screenshot({ path: `${screenshots}/performance-entry-mobile.png`, fullPage: true });
  await page.setViewportSize({ width: 1440, height: 1000 });
  await page
    .getByLabel("Tên KPI 1", { exact: true })
    .fill("Chất lượng nội dung");
  await page.getByLabel("Hoàn thành KPI 1", { exact: true }).fill("85");
  await page.getByRole("tab", { name: "Tổng kết" }).click();
  await page
    .getByLabel("Nhận xét tổng kết", { exact: true })
    .fill("Đáp ứng mục tiêu tháng.");
  await page
    .getByRole("button", { name: "Chốt đánh giá", exact: true })
    .click();
  await expect(
    page.locator('.performance-person').filter({ hasText: "Nguyễn Minh Anh" }),
  ).toContainText("85");
  fs.mkdirSync(screenshots, { recursive: true });
  await page.setViewportSize({ width: 1440, height: 1000 });
  await page.evaluate(() => window.scrollTo(0, 0));
  await page.screenshot({
    path: `${screenshots}/performance-desktop.png`,
    fullPage: true,
  });
  await page.setViewportSize({ width: 390, height: 844 });
  await page.evaluate(() => window.scrollTo(0, 0));
  await page.screenshot({
    path: `${screenshots}/performance-mobile.png`,
    fullPage: true,
  });
  await page.setViewportSize({ width: 1440, height: 1000 });
  await persona(page, "staff.demo");
  await page.getByRole("button", { name: "Đánh giá & Đổi thưởng", exact: true }).click();
  await page
    .getByRole("button", { name: "Đánh giá nhân sự", exact: true })
    .click();
  await page.getByRole('button', { name: 'Phiếu đánh giá', exact: true }).click();
  await page.getByLabel("Tháng đánh giá").fill(month);
  await page.getByRole('button', {name:'Xem Nguyễn Minh Anh', exact:true}).click();
  await page.getByRole("tab", {name:"Tổng kết"}).click();
  await page.getByLabel("Phản hồi của tôi").fill("Đã đọc và ghi nhận.");
  await page.getByRole("button", { name: "Xác nhận đã đọc" }).click();
  await expect(page.locator('.performance-person').filter({hasText:'Nguyễn Minh Anh'})).toContainText("Đã xác nhận");
  await persona(page, "hr.demo");
  await page.getByRole("button", { name: "Đánh giá & Đổi thưởng", exact: true }).click();
  await page
    .getByRole("button", { name: "Đánh giá nhân sự", exact: true })
    .click();
  await page.getByRole('button', { name: 'Phiếu đánh giá', exact: true }).click();
  await page.getByLabel("Tháng đánh giá").fill(month);
  await page.getByRole('button', {name:'Xem Nguyễn Minh Anh', exact:true}).click();
  await page.getByRole("tab", {name:"Tổng kết"}).click();
  await page.getByLabel("Lý do mở lại").fill("Rà soát lại mức hoàn thành");
  await page.getByRole("button", { name: "Mở lại phiếu" }).click();
  await expect(page.locator('.performance-person').filter({hasText:'Nguyễn Minh Anh'})).toContainText("Nháp");
  await page.getByRole("tab", {name:"Tổng kết"}).click();
  await page.getByText(/Lịch sử chốt và mở lại/).click();
  await expect(page.locator(".review-revision").last()).toContainText(
    "Đã đọc và ghi nhận.",
  );
});
