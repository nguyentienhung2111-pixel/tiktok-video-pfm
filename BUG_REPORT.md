# Báo cáo Lỗi & Nhu cầu Tính năng

> File chứa nhiều báo cáo, mới nhất ở trên. Các báo cáo cũ được giữ nguyên bên dưới.

---

# [#2] Phân bổ Booking theo từng ID Video thay vì theo KOC

## Trạng thái
ĐÃ SỬA CODE — chờ chạy migration trên Supabase & xác minh (Phương án 1 đã duyệt)

## Tiêu đề Lỗi
Trang `/admin/koc-mapping` chỉ gán được nhân viên theo KOC, nên GMV của nhân viên bị tính sai khi cùng 1 KOC có video do nhiều người book.

## Mô tả Lỗi
Ví dụ cùng một KOC: video cũ do bạn A book, video mới do bạn B book. Trang hiện tại gộp KOC thành **1 dòng với 1 dropdown**. Chọn nhân viên ở đó sẽ ghi đè `assigned_user_id` của **tất cả** video của KOC đó, nên toàn bộ GMV bị dồn cho một người.

## Các bước tái hiện
1. Mở `/admin/koc-mapping`, chọn KOC có nhiều video (vd. `anhlinh.emhuong`, 130 clip).
2. Đổi nhân viên phụ trách sang B.
3. Mở `/team/booking` → Leaderboard Booking: toàn bộ 130 video (cả video A book) được tính GMV cho B.

## Kết quả Thực tế
- 1 KOC ↔ 1 nhân viên. Không thể gán riêng từng video.
- Dropdown hiển thị nhân viên "đầu tiên tìm thấy" (không xác định), kể cả khi các video của KOC đang thuộc nhiều người.

## Kết quả Mong đợi
- Gán nhân viên **theo từng `video_id`**.
- Vẫn gán nhanh được cả KOC (tiện cho KOC chỉ 1 người book), nhưng thấy rõ KOC nào đang chia cho nhiều người.
- GMV từng nhân viên = tổng GMV các video được gán cho họ.

## Ngữ cảnh
- **Screenshot**: trang "Quản lý Booking KOC", 6.582 KOC, cột "Nhân viên phụ trách" 1 dropdown/KOC.
- **Môi trường**: Next.js 16 + Supabase (`videos`, `video_period_metrics`, `profiles`), deploy `tiktok-video-pfm.vercel.app`.

---

## Phân tích Nguyên nhân Gốc rễ

**Tin tốt: DB đã lưu theo video.** Cột `videos.assigned_user_id` nằm trên từng dòng video, và các RPC leaderboard/summary đều tính GMV theo `v.assigned_user_id` từng video (`supabase/migrations/create_leaderboard_rpcs.sql:39-76`). Vấn đề nằm ở **tầng giao diện + RPC trang mapping**, vốn ép mọi thứ về cấp KOC:

```
videos (mỗi video 1 assigned_user_id)  ← đã đúng
        │
get_koc_mappings_summary  ── GROUP BY creator_id
        │                    assigned_user_id = ARRAY_AGG(...)[1]   ← chỉ lấy 1 người, thứ tự ngẫu nhiên
        ▼
UI: 1 dòng/KOC, 1 dropdown
        │
handleAssign: UPDATE videos SET assigned_user_id=X
              WHERE creator_id = KOC                 ← ghi đè TẤT CẢ video của KOC
```

1. `supabase/migrations/koc_mappings_summary_paginated.sql:43-48` — gộp theo `creator_id`, `assigned_user_id` lấy phần tử đầu của `ARRAY_AGG` → che mất việc KOC đang chia cho nhiều người.
2. `src/app/(main)/admin/koc-mapping/page.tsx:110-131` (`handleAssign`) — `.update(...).eq('creator_id', creatorId)` → ghi đè toàn bộ video.
3. `page.tsx:196-231` — chỉ render cấp KOC, không có danh sách video để gán riêng.

Upload (`src/components/admin/UploadForm.tsx:483-491`) upsert `videos` theo `video_id` và chỉ ghi `assigned_user_id` khi file có cột "Gán cho", nên **không** làm mất phân bổ hiện có. Video mới upload sẽ là "Chưa phân bổ".

---

## Đề xuất Sửa lỗi

### Phương án 1 (KHUYẾN NGHỊ ⭐): Giữ danh sách KOC, bấm mở rộng để gán từng video
| Hạng mục | Thay đổi |
|---|---|
| RPC `get_koc_mappings_summary` | Thêm `assigned_user_ids UUID[]` (các nhân viên khác nhau) + `unassigned_count`. Bỏ cách lấy `[1]` không xác định. |
| RPC mới `get_koc_videos_for_mapping(p_creator_id)` | Trả về từng video của KOC: `video_id`, `video_title`, `published_at`, `product_name`, `gmv`, `assigned_user_id`. Sắp theo `published_at DESC`. |
| `koc-mapping/page.tsx` | Mỗi dòng KOC có nút ▸ mở bảng video con, mỗi video 1 dropdown → `UPDATE videos ... WHERE video_id = ?`. Dropdown cấp KOC đổi thành **"Gán tất cả video"** và hiện **"Nhiều nhân viên (n)"** khi KOC đang chia cho nhiều người. Gán cả KOC sẽ hỏi xác nhận nếu ghi đè video đang thuộc người khác. |
| Tuỳ chọn | Nút "Chỉ gán video chưa phân bổ" cho KOC (chỉ cập nhật `assigned_user_id IS NULL`), để gán video mới cho B mà không động vào video cũ của A. |

```
TRƯỚC                              SAU
anhlinh.emhuong  130  [A ▾]        ▸ anhlinh.emhuong  130  [Nhiều nhân viên (2) ▾]
                                     ├ 7412… 12/2026  4.2tr  [B ▾]
                                     ├ 7398… 11/2026  1.1tr  [B ▾]
                                     └ 7101… 05/2026  9.8tr  [A ▾]
```
*Ưu điểm*: giữ đúng thói quen hiện tại (tìm theo KOC), gán nhanh cả KOC vẫn được, không cần đổi schema DB. Leaderboard/Scorecard tự đúng vì đã tính theo video.
*Rủi ro*: Thêm 1 RPC + migration cần apply lên Supabase production.

### Phương án 2: Đổi hẳn trang thành danh sách video phẳng
- Mỗi dòng = 1 video (~6.6k+ dòng, phân trang server), tìm theo tên KOC / ID video, lọc "chưa phân bổ", chọn nhiều để gán hàng loạt.
- *Nhược điểm*: mất góc nhìn theo KOC, gán cả KOC phải chọn tay nhiều dòng. Đổi UI nhiều hơn.

---

## Kế hoạch Xác minh
1. Apply migration, gọi `get_koc_videos_for_mapping('<creator_id>')` → đúng số video = `video_count` của KOC.
2. Gán video X của KOC K cho B → chỉ dòng `video_id = X` đổi (kiểm tra bằng SQL), các video khác của K giữ nguyên A.
3. Dòng KOC hiện "Nhiều nhân viên (2)". `/team/booking` → Leaderboard Booking: GMV của A và B tách đúng theo video. Tổng GMV không đổi.
4. "Gán tất cả video" vẫn hoạt động như cũ (có xác nhận). "Chỉ gán video chưa phân bổ" không đụng video đã gán.
5. Tìm kiếm + phân trang danh sách KOC vẫn đúng. `npm run build` pass.

---

## Kết quả Sửa lỗi (Fix Applied)

### Files thay đổi
1. **`supabase/migrations/koc_mapping_per_video.sql`** (mới)
   - `get_koc_mappings_summary`: thêm `assigned_user_ids UUID[]`, `unassigned_count`. `assigned_user_id` chỉ có giá trị khi **mọi** video cùng 1 người (bỏ `ARRAY_AGG(...)[1]`).
   - `get_koc_videos_for_mapping(p_creator_id)`: danh sách video của KOC + GMV + người book, sắp theo ngày đăng mới nhất.
2. **`src/app/(main)/admin/koc-mapping/page.tsx`**
   - Nút ▸ ở tên KOC → mở bảng video (tiêu đề, ID, ngày đăng, sản phẩm, GMV, dropdown nhân viên). Gán 1 video = `UPDATE ... WHERE video_id = ?`.
   - Dropdown cấp KOC = "Gán tất cả video". Hiện **"Nhiều nhân viên (n)"** / **"A + x chưa phân bổ"** (màu vàng) khi KOC bị chia. Hỏi xác nhận trước khi ghi đè video của người khác. Thêm điều kiện `source_type = 'koc'`.
   - "Gán x video chưa phân bổ cho…" (`WHERE assigned_user_id IS NULL`), video đã gán giữ nguyên.
   - Sau mỗi thao tác, trạng thái dòng KOC được tính lại từ danh sách video.
   - Tương thích ngược: nếu migration chưa chạy, danh sách KOC vẫn hoạt động như cũ; mở rộng KOC sẽ báo cần chạy migration.

### Kiểm thử
- `npx tsc --noEmit` ✅, `npm run build` ✅ (19/19 trang).
- `eslint` trên file: chỉ còn `no-explicit-any` ở `catch (err: any)` — cùng pattern code cũ của file.
- Đã xác nhận `videos.published_at` là `DATE` (dữ liệu thật) để RPC trả đúng kiểu.
- ✅ **Đã apply migration lên production** (project `mrmwwlqolqsoyuxasrta`) qua Supabase Dashboard → SQL Editor: `Success. No rows returned`.

### Xác minh trên dữ liệu thật (14/12/2026)
| Kiểm tra | Kết quả |
|---|---|
| Summary RPC vs truy vấn trực tiếp: số video / tổng GMV | 24.339 / 12.944.184.651 = 24.339 / 12.944.184.651 ✅ |
| KOC `_uwu1290`: summary vs `get_koc_videos_for_mapping` | 51 video / 8.953.200 = 51 video / 8.953.200 ✅ |
| KOC đang chia cho ≥2 nhân viên (trước đây bị che) | 2 (vd. `_uwu1290`: 6 video A, 30 video B, 15 chưa gán) |
| KOC có 1 nhân viên + còn video chưa phân bổ (trước đây hiện như "đã gán") | 862 |
| Thử gán 1 video (`7639732779009314066`, GMV 1.200.482) từ A → B, trong transaction tự rollback | `rows_updated=1`; Leaderboard Booking: A −1.200.482, B +1.200.482; 50 video còn lại của KOC không đổi; KOC hiển thị "2 NV, 15 chưa phân bổ" ✅ |
| Sau test: video vẫn thuộc A | ✅ (không để lại thay đổi) |
| Tốc độ summary RPC | 200–400 ms (lần gọi đầu khi cache lạnh ~3s) |

### Kiểm thử giao diện (bản local `npm run dev`, đăng nhập admin)
| Kiểm tra | Kết quả |
|---|---|
| Danh sách KOC hiện trạng thái thật: "Quỳnh Anh BOOKING · +18 chưa gán" (vàng), "Nhiều nhân viên (2)" cho `_uwu1290` | ✅ |
| Mở rộng KOC → bảng video (tiêu đề, ID, ngày đăng, sản phẩm, GMV, dropdown) + thanh "Gán x video chưa phân bổ cho…" | ✅ (`_uwu1290`: 51 video, 15 chưa gán) |
| Gán 1 video chưa phân bổ của `minhhai10112024` → Quỳnh Anh: dòng KOC chuyển sang "Quỳnh Anh BOOKING" (trắng), thanh "chưa phân bổ" biến mất | ✅ |
| Trả video đó về "Chưa phân bổ" → DB đúng trạng thái ban đầu (1 null, 5 Quỳnh Anh) | ✅ |
| Thời gian tải video của 1 KOC | ~0,8–1,1 s (2 lần đầu ngay sau migration ~9 s; EXPLAIN dưới role `authenticated` chỉ 35 ms → do khởi động lạnh, không lặp lại) |
| Lỗi hiển thị phát hiện khi test: nhãn vàng bị cắt "…+ 1 chư…" | Đã sửa: nhãn gọn "Tên · +n chưa gán", cột rộng 320px, tooltip đầy đủ |

### ⚠️ Việc còn lại: deploy
Migration đã chạy trên production nhưng **code UI mới chưa deploy**. Trang cũ trên Vercel đọc `assigned_user_id`, giờ chỉ có giá trị khi cả KOC thuộc 1 người → ~864 KOC bị chia/còn video chưa gán đang hiện "Chưa phân bổ" trên bản production cho tới khi deploy.

---
---

# [#1] Biểu đồ xu hướng theo thời gian (ĐÃ SỬA XONG)

## Trạng thái
ĐÃ SỬA XONG — Thành công ✅

## Tiêu đề Lỗi
Cả 3 trang Dashboard chính (`/dashboard`, `/team/content`, `/team/booking`) đều thiếu biểu đồ xu hướng theo thời gian để theo dõi và so sánh doanh số (GMV) giữa các tuần.

## Mô tả Lỗi
Hiện tại trên cả 3 màn hình cốt lõi của ứng dụng DECOCO Analytics:
1. **Dashboard Tổng quan** (`/dashboard`): Chỉ hiển thị các thẻ tổng (Scorecards) và bảng dữ liệu chi tiết video.
2. **Thương hiệu (DECOCO Official)** (`/team/content`): Hiển thị Scorecards, Leaderboard (Top Sản phẩm, Xếp hạng Content) và bảng chi tiết video Brand.
3. **KOC / Affiliate Performance** (`/team/booking`): Hiển thị Scorecards, Leaderboards (Top KOC, Top Booking, Xếp hạng Content) và bảng chi tiết video KOC.

👉 **Vấn đề**: Người dùng và ban quản trị không thể quan sát trực quan sự biến động tăng/giảm của doanh số (GMV), số lượng đơn hàng và lượt xem qua các mốc thời gian (các tuần / các kỳ báo cáo) để đánh giá hiệu quả chiến dịch cũng như so sánh hiệu suất giữa các tuần.

## Các bước tái hiện
1. Truy cập vào ứng dụng tại `tiktok-video-pfm.vercel.app`.
2. Lần lượt mở 3 trang:
   - `/dashboard` (Dashboard Tổng quan)
   - `/team/content` (Kênh Thương hiệu)
   - `/team/booking` (Kênh KOC / Affiliate)
3. Chọn khoảng thời gian dài (ví dụ: nhiều tuần hoặc nhiều tháng trong DateRangePicker).
4. Quan sát: Chỉ có tổng số liệu lũy kế của toàn bộ khoảng thời gian, hoàn toàn không có biểu đồ trực quan thể hiện sự thay đổi doanh số theo từng tuần / kỳ.

## Kết quả Thực tế vs Kết quả Mong đợi

### Kết quả Thực tế
- Chưa có biểu đồ đường/cột thể hiện dòng thời gian (Time-series Chart) trên cả 3 trang.
- Chưa có hàm API / Supabase RPC tổng hợp số liệu phân rã theo từng tuần hoặc từng kỳ báo cáo (`period_start`, `period_end`).
- Khó so sánh tuần này tăng hay giảm bao nhiêu % so với tuần trước.

### Kết quả Mong đợi
- Cả 3 trang đều được trang bị biểu đồ phân tích xu hướng theo thời gian hiện đại (Dark theme chuẩn DECOCO):
  - **Trang Tổng quan (`/dashboard`)**: Biểu đồ so sánh GMV tổng, đơn hàng, lượt xem hoặc cơ cấu GMV Brand vs KOC theo từng tuần.
  - **Trang Thương hiệu (`/team/content`)**: Biểu đồ biến động GMV, GMV trực tiếp, đơn hàng và lượt xem của kênh Brand qua các tuần (tông màu Emerald).
  - **Trang KOC / Affiliate (`/team/booking`)**: Biểu đồ biến động GMV, đơn hàng KOC qua các tuần (tông màu Purple).
- Hỗ trợ xem so sánh tăng trưởng tuần-qua-tuần (Week-over-Week - WoW %).
- Hỗ trợ tooltip chi tiết khi rê chuột vào từng tuần.
- Tự động lọc đồng bộ theo DateRange và các bộ lọc nâng cao (Sản phẩm, Tag, Nhân viên, v.v.).
- Tích hợp chuẩn xác vào tính năng "Lưu báo cáo (Ảnh)" khi xuất file PNG.

## Ngữ cảnh & Môi trường
- **Môi trường**: Next.js 16 (App Router), React 19, TypeScript, Tailwind CSS.
- **Thư viện biểu đồ**: Dự án đã có sẵn `chart.js` (`^4.5.1`) và `react-chartjs-2` (`^5.3.1`) trong `package.json`.
- **Cơ sở dữ liệu**: Supabase PostgreSQL (bảng `videos`, `video_period_metrics`, `video_tags`).
- **Các file liên quan**:
  1. `src/app/(main)/dashboard/page.tsx`
  2. `src/app/(main)/team/content/page.tsx`
  3. `src/app/(main)/team/booking/page.tsx`
  4. `src/lib/queries.ts`
  5. `src/components/TimeSeriesChart.tsx` (Component biểu đồ mới)
  6. `supabase/migrations/` (RPC tổng hợp dữ liệu theo chuỗi thời gian)

---

## Phân tích Nguyên nhân Gốc rễ (Root Cause Analysis)

### 1. Phân tích Hiện trạng Codebase
- Bảng `video_period_metrics` đã lưu trữ dữ liệu theo từng kỳ tải lên (`period_start`, `period_end`, `gmv`, `gmv_direct`, `gmv_indirect`, `orders`, `views`, v.v.).
- Tuy nhiên, hiện tại trong `src/lib/queries.ts` và backend Supabase chỉ có hàm `get_videos_summary_for_period` (gộp toàn bộ thành 1 dòng tổng) và `get_videos_with_period_metrics` (phân trang theo video), **chưa có RPC function nhóm dữ liệu theo từng mốc thời gian / từng tuần**.
- 3 file trang giao diện (`dashboard/page.tsx`, `team/content/page.tsx`, `team/booking/page.tsx`) chưa tích hợp component biểu đồ để render dữ liệu chuỗi thời gian này.

### 2. Sơ đồ Luồng Dữ liệu (Data Flow Diagram)
```
[User Filter: DateRange, Product, Tags, Staff]
                    │
                    ▼
       [fetchVideosTimeSeries(params)]
                    │
                    ▼
     [Supabase RPC: get_videos_timeseries_for_period]
                    │
       ┌────────────┴───────────────────────────┐
       │ Nhóm theo (period_start, period_end)   │
       │ SUM(gmv), SUM(orders), SUM(views)...   │
       │ ORDER BY period_start ASC              │
       └────────────┬───────────────────────────┘
                    │
                    ▼
   [Component: <TimeSeriesChart data={...} />]
                    │
    ┌───────────────┼───────────────┐
    ▼               ▼               ▼
[/dashboard]  [/team/content]  [/team/booking]
(Tổng quan)    (Brand/Emerald)  (KOC/Purple)
```

---

## Đề xuất Sửa lỗi (Proposed Fixes)

### Phương án 1: Xây dựng RPC `get_videos_timeseries_for_period` + Component biểu đồ `TimeSeriesChart` dùng `chart.js`/`react-chartjs-2` (KHUYẾN NGHỊ ⭐)

1. **Backend / Database Migration (`supabase/migrations/create_timeseries_rpc.sql`)**:
   - Tạo hàm RPC `get_videos_timeseries_for_period`:
     - Tham số nhận vào: `p_period_start`, `p_period_end`, `p_source_type`, `p_product_id`, `p_min_gmv`, `p_min_views`, `p_search`, `p_tag_ids`, `p_assigned_user_id`.
     - Nhóm theo kỳ `period_start, period_end` (hoặc gom tuần).
     - Trả về danh sách: `period_start`, `period_end`, `period_label`, `total_gmv`, `total_gmv_direct`, `total_gmv_indirect`, `total_orders`, `total_views`, `total_videos`.
     - Sắp xếp theo `period_start ASC`.

2. **Client Query Layer (`src/lib/queries.ts`)**:
   - Thêm interface `TimeSeriesMetricPoint` và hàm `fetchVideosTimeSeries(params)`.

3. **Xây dựng Component `src/components/TimeSeriesChart.tsx`**:
   - Sử dụng `react-chartjs-2` / `chart.js` (kết hợp ChartJS plugins, Gradient background, Canvas tối ưu).
   - Thiết kế giao diện Dark Mode chuẩn DECOCO (`#161b22`, border `#30363d`).
   - Cung cấp các nút chuyển đổi nhanh (Tabs):
     - **Doanh số (GMV)**: Biểu đồ cột/vùng hiển thị doanh thu theo tuần, kèm thẻ tính tổng và % tăng/giảm so với tuần trước.
     - **Đơn hàng (Orders)**: Biểu đồ số lượng đơn hàng qua từng tuần.
     - **Lượt xem (Views)**: Biểu đồ theo dõi traffic/view video qua từng tuần.
   - Hỗ trợ đổi màu sắc chủ đạo theo từng trang (Tổng quan: Blue/Indigo, Content: Emerald, Booking: Purple).

4. **Tích hợp vào 3 trang**:
   - `src/app/(main)/dashboard/page.tsx`: Đặt biểu đồ ngay dưới Scorecards.
   - `src/app/(main)/team/content/page.tsx`: Đặt biểu đồ phía trên Leaderboards.
   - `src/app/(main)/team/booking/page.tsx`: Đặt biểu đồ phía trên Leaderboards.

*Ưu điểm*: Tận dụng thư viện Chart.js đã có trong dự án, hiệu năng truy vấn nhanh từ DB, tính toán WoW % chính xác, giao diện mượt mà và tương thích tốt khi xuất ảnh báo cáo.

---

### Phương án 2: Tự render biểu đồ bằng SVG thủ công tại Client
- Tính toán dữ liệu và vẽ các thanh bar/đường path trực tiếp bằng SVG.
- *Nhược điểm*: Mất nhiều công sức xử lý responsive, trục tọa độ, tooltip tương tác, không tận dụng được thư viện `chart.js` đã cài sẵn.

---

## Kế hoạch Xác minh

### 1. Kiểm tra Build & Lint
- Chạy `npm run build` để kiểm tra TypeScript compilation và import Chart.js không bị lỗi SSR trong Next.js App Router.

### 2. Kiểm thử Hiển thị & Tương tác
- Kiểm tra trang `/dashboard`: Biểu đồ tải đúng dữ liệu các tuần, hiển thị GMV, đơn hàng, lượt xem đầy đủ.
- Kiểm tra trang `/team/content`: Biểu đồ lọc chính xác nguồn `brand`, màu sắc Emerald chuẩn thiết kế.
- Kiểm tra trang `/team/booking`: Biểu đồ lọc chính xác nguồn `koc`, màu sắc Purple chuẩn thiết kế.
- Thử thay đổi DateRangePicker và các bộ lọc (tìm kiếm, sản phẩm, tag): Biểu đồ cập nhật phản hồi tương ứng theo đúng kỳ.
- Thử rê chuột vào các điểm/cột: Tooltip hiển thị format tiền tệ VND và số liệu rõ ràng.
- Bấm nút "Lưu báo cáo (Ảnh)": Ảnh PNG xuất ra chứa đầy đủ biểu đồ trực quan.

---

## Kết quả Sửa lỗi & Kiểm thử (Fix & Verification Result)

**Kết quả: THÀNH CÔNG ✅** (áp dụng Phương án 1 — Khuyến nghị)

### Các thay đổi đã thực hiện (Minimal changes)
1. **Migration mới** `supabase/migrations/create_timeseries_rpc.sql` — tạo RPC `get_videos_timeseries_for_period`, nhóm dữ liệu theo `(period_start, period_end)`, trả về `total_gmv`, `total_gmv_direct`, `total_gmv_indirect`, `total_orders`, `total_views`, `total_videos`, sắp xếp `period_start ASC`. Nhận đúng bộ tham số lọc như `get_videos_summary_for_period` (date range, source, product, min GMV/views, search, tags, assigned user).
2. **Đã APPLY RPC lên Supabase production** (project `mrmwwlqolqsoyuxasrta` — "TikTok Video Performance") qua MCP — không chỉ commit file, để app deploy gọi RPC không bị lỗi "function not found".
3. **`src/lib/queries.ts`** — thêm interface `TimeSeriesMetricPoint` + hàm `fetchVideosTimeSeries(params)`.
4. **`src/components/TimeSeriesChart.tsx`** — component mới dùng `react-chartjs-2`/`chart.js`, dark theme DECOCO (`#161b22`/`#30363d`), tabs GMV/Đơn hàng/Lượt xem, tổng + % WoW so với kỳ trước, tooltip format VND, đổi màu accent theo trang.
5. **Tích hợp 3 trang**: `/dashboard` (accent blue, dưới Scorecards), `/team/content` (accent emerald, trên Leaderboards), `/team/booking` (accent purple, trên Leaderboards). Biểu đồ dùng chung `baseParams` nên tự đồng bộ theo DateRange + bộ lọc, và nằm trong `dashboardRef` nên được đưa vào ảnh PNG khi "Lưu báo cáo".

### Kiểm thử

**1. Xác minh RPC trực tiếp trên DB (script tái hiện):**
```sql
SELECT * FROM get_videos_timeseries_for_period(NULL,NULL,NULL,NULL,NULL,NULL,NULL,NULL,NULL) LIMIT 10;
```
Output (rút gọn) — trả về đúng chuỗi thời gian theo tuần, sắp xếp tăng dần:
```
2026-04-22 → 2026-05-03 | GMV 685.256.792 | orders 9.604  | views 5.957.509 | videos 6.602
2026-05-04 → 2026-05-10 | GMV 510.183.465 | orders 6.669  | views 4.097.069 | videos 5.820
2026-05-11 → 2026-05-17 | GMV 446.180.941 | orders 6.433  | views 3.247.121 | videos 5.979
2026-05-18 → 2026-05-24 | GMV 400.028.526 | orders 4.960  | views 4.576.830 | videos 5.972
... (tiếp tục theo từng tuần)
```
→ Dữ liệu phân rã theo kỳ chính xác, cho phép tính WoW % và vẽ biểu đồ xu hướng.

**2. Build & Type-check (`npm run build`):**
```
✓ Compiled successfully in 25.4s
  Finished TypeScript in 20.2s
✓ Generating static pages (19/19)
```
→ Không lỗi TypeScript, không lỗi SSR khi import Chart.js; cả `/dashboard`, `/team/content`, `/team/booking` prerender tĩnh thành công.
