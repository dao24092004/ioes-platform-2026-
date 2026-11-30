# Báo cáo kết quả đánh giá RAG (2026-11-29)

Tóm tắt kết quả thực nghiệm trên pipeline RAG của `ml-worker`. Số liệu lấy từ [stats.md](stats.md),
sinh từ [raw.jsonl](raw.jsonl) và [ragas.jsonl](ragas.jsonl). Cách tái lập và cấu hình đầy đủ nằm ở [README.md](README.md).

## 1. Thiết lập

| Mục | Giá trị |
|---|---|
| Mô hình sinh và judge | `deepseek-v4.1-flash-1017` (proxy Anthropic-compatible) |
| Nhúng | `intfloat/multilingual-e5-small`, CPU |
| Truy xuất | top_k = 8, ngưỡng 0,70, mở rộng truy vấn + RRF |
| Corpus | 96 tài liệu, 2292 đoạn |
| Bộ câu hỏi | 24 câu: 20 trong phạm vi, 4 ngoài phạm vi; hai biến thể có dấu và không dấu |
| Số lượt | 48 (mỗi truy vấn chạy 1 lần) |
| RAGAS | 0.4.4: Faithfulness, ResponseRelevancy, LLMContextPrecisionWithoutReference |

## 2. Kết quả (20 câu trong phạm vi, Mean ± SD)

| Chỉ số | Có dấu | Không dấu |
|---|---|---|
| Hit (có tài liệu đúng trong ngữ cảnh) | 1.000 | 1.000 |
| MRR | 0.681 ± 0.309 | 0.597 ± 0.349 |
| Context recall (mức tài liệu) | 0.892 ± 0.197 | 0.892 ± 0.197 |
| Context precision (mức tài liệu) | 0.190 ± 0.106 | 0.157 ± 0.085 |
| Tỉ lệ trả lời (grounded) | 0.950 | 0.950 |
| RAGAS Faithfulness (n=19) | 0.966 ± 0.105 | 0.935 ± 0.115 |
| RAGAS Answer Relevancy (n=19) | 0.907 ± 0.022 | 0.862 ± 0.034 |
| RAGAS Context Precision (n=19) | 0.475 ± 0.186 | 0.390 ± 0.157 |
| Độ trễ mỗi câu (ms) | 8922 ± 3368 | 9631 ± 2091 |
| Token mỗi câu | 2202 ± 272 | 2527 ± 477 |

Câu ngoài phạm vi: từ chối đúng **4/4** ở cả hai biến thể.

## 3. So sánh cặp: có dấu − không dấu (20 câu chung)

| Chỉ số | Chênh lệch | t-test p | Wilcoxon p | Cohen's d_z |
|---|---|---|---|---|
| MRR | +0.085 | 0.0532 | 0.0373 | +0.46 |
| Context precision (mức tài liệu) | +0.033 | 0.0033 | 0.0031 | +0.75 |
| Độ trễ (ms) | −709 | 0.4109 | 0.3683 | −0.19 |
| Token mỗi câu | −326 | 0.0002 | 0.0006 | −1.00 |

Hit, context recall và tỉ lệ trả lời không chênh lệch giữa hai biến thể.

## 4. Nhận xét

- Bản không dấu vẫn tìm đúng tài liệu ở cả 20 câu (Hit = 1.000). Bước mở rộng truy vấn bù được việc mất dấu,
  nhưng thứ hạng kém hơn một chút (MRR và precision thấp hơn có ý nghĩa thống kê ở mức thô).
- Số 1.000 này trái với README `ml-worker` (ghi 0,650 cho bản không dấu). Chưa tìm ra nguyên nhân, cần kiểm tra
  trước khi viết bài (có thể do mô hình LLM hoặc cách mở rộng truy vấn khác lúc đo cũ).
- Câu **q06** "Mảng trong JavaScript có những phương thức nào?" bị mô hình từ chối ở cả hai biến thể dù tài liệu
  `arrays` đã nằm trong ngữ cảnh. Đây là lỗi bỏ sót của bước phán đoán bằng LLM, không phải lỗi truy xuất.
- Context precision mức tài liệu thấp (≈ 0,16–0,19) vì truy xuất trả nhiều đoạn (hợp nhiều bể truy vấn) trong khi
  mỗi câu chỉ có 1–3 tài liệu đúng. Đây là đặc điểm thiết kế, không phải lỗi.

## 5. Giới hạn (phải nêu trong bài)

1. **20 câu trong phạm vi, không phải 30.** Bộ 30 kịch bản tự luận của bài báo chưa có trong repo.
2. **Mỗi truy vấn chạy 1 lần**, chưa đo độ biến thiên do lấy mẫu của LLM.
3. **Judge trùng mô hình sinh**, nên có thiên lệch tự chấm.
4. **Không có `context_recall` của RAGAS**: chỉ số này cần câu trả lời tham chiếu do người viết, repo chỉ có
   ground-truth mức tài liệu. Dùng recall/precision mức tài liệu thay thế, không so trực tiếp với số RAGAS.
5. **Chưa hiệu chỉnh đa phép thử** cho các p-value ở mục 3.
6. **Chưa có Kappa (RQ2)**: chưa có điểm chuyên gia. `scripts/irr_kappa.py` chỉ tính từ CSV điểm thật.

## 6. Việc còn lại để thành bài đầy đủ

- Cung cấp bộ 30 kịch bản tự luận rồi chạy lại cùng quy trình.
- Mời 2–3 chuyên gia chấm độc lập theo rubric, lưu CSV (`item, criterion, rater, score`), chạy `irr_kappa.py`.
- Lặp mỗi truy vấn nhiều lần (hoặc cố định seed/temperature) để đo độ biến thiên.
- Dùng judge khác mô hình sinh để giảm thiên lệch tự chấm.
- Kiểm tra trùng lặp (Turnitin) và đối chiếu mục 7.5 với bài kiến trúc vi dịch vụ IOES: các bước này cần bản thảo và công cụ ngoài repo.

## 7. Khuyến nghị Lộ trình Nâng cấp & Hoàn thiện Bài báo (Actionable Roadmap)

Để nâng tầm bài báo từ dạng "Protocol & Audit" thành một "Full Research Paper" đủ sức chinh phục các Hội nghị CORE A/B quốc tế, chúng tôi đề xuất lộ trình 4 bước hành động cụ thể:

- **Bước 1: Chạy thực nghiệm thu thập dữ liệu (RQ1 & RQ3):** Chạy thực thi đầy đủ 30 kịch bản truy vấn (queries) đã thiết lập trong Workbook. Thu thập các chỉ số đánh giá RAGAS tự động: Context Precision, Context Recall, Faithfulness, Answer Relevance.
- **Bước 2: Đánh giá chuyên gia và tính độ tin cậy Inter-Rater Reliability (RQ2):** Mời ít nhất 2 đến 3 chuyên gia giảng dạy (Reviewers) đánh giá độc lập 30 bộ câu hỏi tự luận và đáp án theo 5 tiêu chí của Rubric (Bảng 4). Tính toán chỉ số đồng thuận giữa các chuyên gia bằng hệ số Cohen's Kappa (đối với 2 chuyên gia) hoặc Fleiss' Kappa (đối me 3 chuyên gia trở lên).
- **Bước 3: Hoàn thiện dữ liệu thống kê & Viết lại phần Results & Discussion:** Cập nhật các Bảng 2, 5, 8 từ trạng thái 'Not run' sang các con số thống kê thực (Mean, Standard Deviation, p-value, Cohen's d effect size). Xóa bỏ hoàn toàn các câu disclaimers mang tính miễn trừ trách nhiệm lặp đi lặp lại.
- **Bước 4: Rà soát trùng lặp & Chuẩn hóa định dạng nộp bài:** Kiểm tra sự độc lập về mặt prose và biểu đồ giữa bài báo này và bài báo về kiến trúc vi dịch vụ IOES (Section 7.5). Chạy kiểm tra Turnitin để đảm bảo chỉ số trùng lặp dưới 12%.

## 8. Kết quả chi tiết theo từng câu

Cột: **Hạng** = vị trí tài liệu đúng đầu tiên trong danh sách truy xuất (0 = không có); **Rec/Prec** = recall/precision mức tài liệu; **Faith/Rel/CP** = RAGAS Faithfulness / Answer Relevancy / Context Precision (– = câu bị từ chối nên không chấm); **Tok** = tổng token sinh trả lời. Sinh tự động từ `raw.jsonl` và `ragas.jsonl`.


### 8.1 Biến thể Có dấu

| ID | Câu hỏi | Tài liệu đúng | Hạng | Rec | Prec | Trả lời | Faith | Rel | CP | ms | Tok |
|---|---|---|---|---|---|---|---|---|---|---|---|
| q01 | Box model gồm những lớp nào? | box-model | 1 | 1.00 | 0.17 | có | 1.00 | 0.94 | 0.54 | 18048 | 2504 |
| q02 | Flexbox khác Grid thế nào? | flexbox, grids, vi-html-css | 2 | 0.67 | 0.29 | có | 1.00 | 0.92 | 0.30 | 9384 | 2030 |
| q03 | position absolute và relative khác nhau ra sao? | positioning, practical-positioning-examples | 1 | 0.50 | 0.17 | có | 1.00 | 0.90 | 0.48 | 10819 | 1996 |
| q04 | Media query dùng để làm gì? | media-queries, responsive-design | 1 | 1.00 | 0.50 | có | 0.75 | 0.91 | 0.90 | 8460 | 2075 |
| q05 | Làm sao bắt sự kiện click trong JavaScript? | events, event-bubbling, dom-scripting | 8 | 0.67 | 0.20 | có | 1.00 | 0.87 | 0.48 | 6375 | 2576 |
| q06 | Mảng trong JavaScript có những phương thức nào? | arrays | 3 | 1.00 | 0.10 | **từ chối** | – | – | – | 5322 | 2442 |
| q07 | Cách nối chuỗi trong JavaScript? | strings, useful-string-methods | 2 | 0.50 | 0.12 | có | 1.00 | 0.92 | 0.50 | 13542 | 2294 |
| q08 | Hàm trả về giá trị như thế nào? | return-values, functions | 2 | 0.50 | 0.12 | có | 1.00 | 0.92 | 0.34 | 11012 | 1998 |
| q09 | Thẻ form trong HTML dùng ra sao? | html-forms, forms-challenge | 1 | 1.00 | 0.25 | có | 0.60 | 0.89 | 0.09 | 12667 | 2047 |
| q10 | WAI-ARIA là gì? | wai-aria-basics | 1 | 1.00 | 0.33 | có | 1.00 | 0.91 | 0.70 | 10477 | 1587 |
| q11 | Chèn ảnh vào HTML bằng thẻ nào? | html-images | 2 | 1.00 | 0.17 | có | 1.00 | 0.95 | 0.38 | 7612 | 2223 |
| q12 | Vòng lặp for hoạt động thế nào? | loops | 1 | 1.00 | 0.11 | có | 1.00 | 0.90 | 0.29 | 11301 | 2442 |
| q13 | Rebase khác merge thế nào? | vi-git | 1 | 1.00 | 0.10 | có | 1.00 | 0.90 | 0.61 | 5526 | 1911 |
| q14 | useEffect trong React dùng khi nào? | vi-react | 3 | 1.00 | 0.12 | có | 1.00 | 0.87 | 0.32 | 5721 | 2151 |
| q15 | Middleware trong Express là gì? | vi-nodejs | 1 | 1.00 | 0.14 | có | 1.00 | 0.91 | 0.70 | 5498 | 1962 |
| q16 | Vấn đề N cộng một trong cơ sở dữ liệu là gì? | vi-database | 2 | 1.00 | 0.08 | có | 1.00 | 0.92 | 0.50 | 6987 | 2315 |
| q17 | REST API nên dùng mã trạng thái nào? | vi-rest-api | 2 | 1.00 | 0.12 | có | 1.00 | 0.92 | 0.58 | 8515 | 2767 |
| q18 | Kim tự tháp kiểm thử gồm những tầng nào? | vi-testing | 2 | 1.00 | 0.11 | có | 1.00 | 0.90 | 0.50 | 5276 | 2201 |
| q19 | Biến let và const khác nhau chỗ nào? | variables, vi-javascript | 1 | 1.00 | 0.25 | có | 1.00 | 0.87 | 0.52 | 6131 | 2395 |
| q20 | CSS selector theo class viết thế nào? | basic-selectors, what-is-css | 3 | 1.00 | 0.33 | có | 1.00 | 0.92 | 0.28 | 9763 | 2116 |
| q21 | Cách nấu phở bò Hà Nội? | *(ngoài phạm vi)* | – | – | – | từ chối (đúng) | – | – | – | 5103 | 1413 |
| q22 | Giá vàng hôm nay bao nhiêu? | *(ngoài phạm vi)* | – | – | – | từ chối (đúng) | – | – | – | 8383 | 1878 |
| q23 | Đội tuyển Việt Nam đá với ai tối nay? | *(ngoài phạm vi)* | – | – | – | từ chối (đúng) | – | – | – | 9382 | 1159 |
| q24 | Thủ tục làm hộ chiếu gồm những gì? | *(ngoài phạm vi)* | – | – | – | từ chối (đúng) | – | – | – | 5128 | 1362 |

### 8.2 Biến thể Không dấu

| ID | Câu hỏi | Tài liệu đúng | Hạng | Rec | Prec | Trả lời | Faith | Rel | CP | ms | Tok |
|---|---|---|---|---|---|---|---|---|---|---|---|
| q01 | Box model gom nhung lop nao? | box-model | 1 | 1.00 | 0.09 | có | 0.67 | 0.90 | 0.34 | 12429 | 2874 |
| q02 | Flexbox khac Grid the nao? | flexbox, grids, vi-html-css | 2 | 0.67 | 0.22 | có | 0.80 | 0.88 | 0.51 | 10131 | 2293 |
| q03 | position absolute va relative khac nhau ra sao? | positioning, practical-positioning-examples | 1 | 0.50 | 0.17 | có | 1.00 | 0.88 | 0.34 | 14544 | 1900 |
| q04 | Media query dung de lam gi? | media-queries, responsive-design | 1 | 1.00 | 0.33 | có | 1.00 | 0.84 | 0.73 | 10283 | 1869 |
| q05 | Lam sao bat su kien click trong JavaScript? | events, event-bubbling, dom-scripting | 5 | 0.67 | 0.18 | có | 1.00 | 0.84 | 0.55 | 7933 | 3128 |
| q06 | Mang trong JavaScript co nhung phuong thuc nao? | arrays | 4 | 1.00 | 0.09 | **từ chối** | – | – | – | 12889 | 3447 |
| q07 | Cach noi chuoi trong JavaScript? | strings, useful-string-methods | 3 | 0.50 | 0.12 | có | 1.00 | 0.86 | 0.27 | 6214 | 2625 |
| q08 | Ham tra ve gia tri nhu the nao? | return-values, functions | 5 | 0.50 | 0.10 | có | 0.75 | 0.83 | 0.19 | 8129 | 2604 |
| q09 | The form trong HTML dung ra sao? | html-forms, forms-challenge | 1 | 1.00 | 0.29 | có | 1.00 | 0.89 | 0.35 | 8871 | 2016 |
| q10 | WAI-ARIA la gi? | wai-aria-basics | 1 | 1.00 | 0.33 | có | 1.00 | 0.91 | 0.65 | 8150 | 1588 |
| q11 | Chen anh vao HTML bang the nao? | html-images | 4 | 1.00 | 0.10 | có | 1.00 | 0.86 | 0.28 | 10131 | 2846 |
| q12 | Vong lap for hoat dong the nao? | loops | 1 | 1.00 | 0.11 | có | 1.00 | 0.82 | 0.27 | 11360 | 2305 |
| q13 | Rebase khac merge the nao? | vi-git | 3 | 1.00 | 0.10 | có | 1.00 | 0.82 | 0.33 | 7674 | 1981 |
| q14 | useEffect trong React dung khi nao? | vi-react | 3 | 1.00 | 0.11 | có | 1.00 | 0.89 | 0.29 | 9282 | 2417 |
| q15 | Middleware trong Express la gi? | vi-nodejs | 1 | 1.00 | 0.10 | có | 0.75 | 0.90 | 0.67 | 7504 | 2624 |
| q16 | Van de N cong mot trong co so du lieu la gi? | vi-database | 5 | 1.00 | 0.07 | có | 1.00 | 0.83 | 0.19 | 8642 | 2905 |
| q17 | REST API nen dung ma trang thai nao? | vi-rest-api | 2 | 1.00 | 0.10 | có | 0.80 | 0.91 | 0.39 | 8790 | 2897 |
| q18 | Kim tu thap kiem thu gom nhung tang nao? | vi-testing | 3 | 1.00 | 0.08 | có | 1.00 | 0.80 | 0.29 | 11371 | 2599 |
| q19 | Bien let va const khac nhau cho nao? | variables, vi-javascript | 1 | 1.00 | 0.18 | có | 1.00 | 0.86 | 0.42 | 10437 | 2941 |
| q20 | CSS selector theo class viet the nao? | basic-selectors, what-is-css | 2 | 1.00 | 0.25 | có | 1.00 | 0.89 | 0.35 | 7861 | 2683 |
| q21 | Cach nau pho bo Ha Noi? | *(ngoài phạm vi)* | – | – | – | từ chối (đúng) | – | – | – | 9091 | 1416 |
| q22 | Gia vang hom nay bao nhieu? | *(ngoài phạm vi)* | – | – | – | từ chối (đúng) | – | – | – | 8507 | 2176 |
| q23 | Doi tuyen Viet Nam da voi ai toi nay? | *(ngoài phạm vi)* | – | – | – | từ chối (đúng) | – | – | – | 7610 | 1526 |
| q24 | Thu tuc lam ho chieu gom nhung gi? | *(ngoài phạm vi)* | – | – | – | từ chối (đúng) | – | – | – | 7792 | 2571 |

### 8.3 Phân phối hạng tài liệu đúng đầu tiên (20 câu trong phạm vi)

| Hạng | Có dấu | Không dấu |
|---|---|---|
| 1 | 9 | 8 |
| 2 | 7 | 3 |
| 3 | 3 | 4 |
| 4 | 0 | 2 |
| 5 | 0 | 3 |
| 8 | 1 | 0 |
| Hạng 1 (top-1) | 9/20 | 8/20 |

### 8.4 Câu có thứ hạng khác nhau giữa hai biến thể

| ID | Câu hỏi (có dấu) | Hạng có dấu | Hạng không dấu |
|---|---|---|---|
| q05 | Làm sao bắt sự kiện click trong JavaScript? | 8 | 5 |
| q06 | Mảng trong JavaScript có những phương thức nào? | 3 | 4 |
| q07 | Cách nối chuỗi trong JavaScript? | 2 | 3 |
| q08 | Hàm trả về giá trị như thế nào? | 2 | 5 |
| q11 | Chèn ảnh vào HTML bằng thẻ nào? | 2 | 4 |
| q13 | Rebase khác merge thế nào? | 1 | 3 |
| q16 | Vấn đề N cộng một trong cơ sở dữ liệu là gì? | 2 | 5 |
| q18 | Kim tự tháp kiểm thử gồm những tầng nào? | 2 | 3 |
| q20 | CSS selector theo class viết thế nào? | 3 | 2 |
