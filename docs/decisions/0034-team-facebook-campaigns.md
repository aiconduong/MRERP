# ADR-0034 — Campaign Facebook theo Team

- Status: `Accepted`
- Date: `2026-10-14`
- Approval: Kế hoạch triển khai được người sở hữu sản phẩm phê duyệt trực tiếp trong task.

MRECRM bổ sung view campaign độc lập với AdCost, nguồn Sheet và connector CEO của ADR-0032. Mỗi Team có secret riêng phía server; chỉ ads_read và public_profile được chấp nhận. Leader quản lý kết nối Team, Ads chỉ đọc dữ liệu của mình, CEO xem cả dữ liệu chưa nhận diện. Kế toán không được mở API mới.

Campaign được nhận diện bằng mã ERP ở đầu tên, với ranh giới phân cách. Nhận diện ngày cũ được giữ nguyên; ngày quan sát đổi người chưa phân bổ, người mới có hiệu lực từ ngày tiếp theo theo múi giờ nguồn. Lần đầu gán lịch sử theo tên quan sát đầu tiên và hiển thị căn cứ này.

Worker chỉ dùng ID tác vụ và secret theo phiên bản, gọi GET allow-list. Kết quả hoàn chỉnh được lưu ở trạng thái `ready` riêng tư. Browser tự POST công bố sau khi ERP xác minh lại phiên, grant, employment và scope; không lưu cookie để worker giả phiên và không bổ sung cơ chế service authentication chưa chốt. Worker không tự công bố khi người yêu cầu đã mất quyền. Công bố kiểm tra phiên bản kết nối, nhận diện từ tham chiếu ERP hiện hành và thay coverage từng ngày trong một transaction. Trạng thái `ready` chưa được coi là hoàn tất.

Phạm vi đọc được lọc trước tổng hợp/đếm/phân trang. Nhân sự đổi Team không nhận lịch sử Team cũ. Snapshot lịch sử vẫn giữ nhưng không cộng dồn. Lỗi không trở thành 0; tổng tách tiền tệ, giữ ngày nguồn.

Nguồn: [contract](../architecture/facebook-campaigns-contract.md). Chỉ local; đối chiếu Meta thật được ghi nhận riêng, không suy từ fixture QA.
