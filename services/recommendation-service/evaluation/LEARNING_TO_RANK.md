# Learning to rank · Dữ liệu MÔ PHỎNG (SIMULATED)

Seed `21481`. 24 persona, mỗi persona nhận 12 quán mỗi tuần trong 8 tuần, với bốn nhóm sở thích ẩn.
Ở kịch bản Taste-driven, sở thích ẩn ảnh hưởng xác suất click và save. Kịch bản Random feedback
gán tương tác độc lập với các tín hiệu xếp hạng. Cả hai có dismiss và impression không phản hồi.
Script chạy cùng bộ gán nhãn, logistic regression, time split, scorer, MMR và quy tắc kích hoạt của dịch vụ.

Kích hoạt cần ít nhất 200 mẫu có nhãn, 25 mẫu dương, mức tăng NDCG@10 từ 0,005 và cận dưới 95% dương.
Bootstrap ghép cặp theo người dùng, lấy mẫu có hoàn lại 2.000 lần với seed `21486`.
Mỗi lần lấy trung bình chênh lệch đã ghép cặp. Cận dưới là phân vị 2,5% của các trung bình đó.
Ví dụ hai người có chênh lệch +0,10 và -0,02 cho mức tăng trung bình +0,04 và cận dưới -0,02.

Trọng số ứng viên là `alpha * trọng số học được + (1 - alpha) * trọng số mặc định`, với
`alpha = 0.8 * n_train / (n_train + 500)`. Mỗi tín hiệu giữ tối thiểu 20% trọng số mặc định.
Với 500 mẫu train và quality học được bằng 0, quality của ứng viên là `0.6 * 0.24 = 0.144`.

| Kịch bản | Mẫu có nhãn | Dương | Train | Holdout | NDCG@10 mặc định | NDCG@10 ứng viên | Chênh lệch | Cận dưới 95% | Kích hoạt |
| --- | ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: | --- |
| Taste-driven | 2304 | 566 | 1548 | 468 | 0.7297 | 0.7724 | +0.0426 | +0.0079 | Có |
| Random feedback | 2304 | 553 | 1548 | 468 | 0.5344 | 0.5725 | +0.0381 | -0.0013 | Không (`uncertain_ndcg_improvement`) |

## Taste-driven (SIMULATED)

| Tín hiệu | Mặc định | Ứng viên |
| --- | ---: | ---: |
| semantic | 0.2200 | 0.0870 |
| aspect | 0.3000 | 0.7170 |
| quality | 0.2400 | 0.0949 |
| distance | 0.1200 | 0.0474 |
| friends | 0.0900 | 0.0419 |
| novelty | 0.0300 | 0.0119 |

## Random feedback (SIMULATED)

| Tín hiệu | Mặc định | Ứng viên |
| --- | ---: | ---: |
| semantic | 0.2200 | 0.6917 |
| aspect | 0.3000 | 0.1186 |
| quality | 0.2400 | 0.0949 |
| distance | 0.1200 | 0.0474 |
| friends | 0.0900 | 0.0356 |
| novelty | 0.0300 | 0.0119 |

Các chỉ số đo lại thứ tự trong từng danh sách đã hiển thị. Kết quả phản ánh quy tắc sinh dữ liệu
và seed trên, chưa đo chất lượng với người dùng thật. Kịch bản ngẫu nhiên có thể dao động theo seed.

![Trọng số và NDCG@10 trên dữ liệu mô phỏng](learning-to-rank.png)

Chạy lại từ thư mục `services/recommendation-service`.

```bash
python -m pip install -r evaluation/requirements.txt
python -m evaluation.learning_to_rank
```
