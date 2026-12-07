// 07/12 TĐH (Chủ tịch: AccessTrade ghi 228.213 lượt bấm trong 30 ngày, 99,8% Chrome máy tính, nguồn "(not set)").
// Mỗi lần máy dò một link go.isclix.com là MỘT lượt bấm thật trên AccessTrade. Bằng chứng chỉ sống 24 giờ bắt máy bấm lại
// toàn bộ ~6.900 link mỗi ngày (redirect-verified-local.json: 6.931 mục, giờ dò trùng các đỉnh lượt bấm trên AccessTrade).
// Link affiliate cố định theo sản phẩm (cùng aff_link -> cùng chuỗi chuyển), nên bằng chứng PASS sống 7 ngày, bằng cửa sổ
// redirectEvidenceWarnings đã dùng. Món vẫn phải còn trong feed 72 giờ; link lạ, đổi đích, đổi bằng chứng thì dò lại ngay.
export const REDIRECT_PROOF_TTL_MS = 7 * 86400000;
// Làm mới khi còn dưới 1 ngày để bước snapshot chậm không gặp bằng chứng vừa hết hạn.
export const REDIRECT_PROOF_RENEW_MS = 6 * 86400000;
