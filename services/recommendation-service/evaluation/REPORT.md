# Đánh giá trên dữ liệu MÔ PHỎNG (SIMULATED)

Seed `21481`. Bộ dữ liệu trong bộ nhớ có 80 người dùng thuộc bốn nhóm sở thích,
90 địa điểm thuộc ba danh mục và 1230 lượt thích giữ lại từ các lượt ghé giả lập.
Điểm thuộc tính quan sát và hồ sơ đánh giá được tạo trước. Nhãn lượt thích sau này dùng luồng
ngẫu nhiên riêng, nằm ngoài dữ liệu chấm điểm. Cấu hình xếp hạng lấy trực tiếp từ ứng dụng.

| Ranker | NDCG@10 | Recall@10 |
| --- | ---: | ---: |
| Popular | 0.3791 | 0.2207 |
| Statistics-only | 0.4274 | 0.2762 |
| AI | 0.5878 | 0.3659 |

Popular sắp theo R rồi số lượt đánh giá. Statistics-only dùng điểm thuộc tính chính thức.
AI dùng thêm cảm xúc theo khía cạnh và embedding tổng hợp. Hai ranker cá nhân hóa dùng
cùng hàm chấm điểm và MMR. Cảm xúc và embedding trong phép thử này là tín hiệu tổng hợp
có nhiễu. Vị trí, bạn bè và lượt bỏ qua đều vắng mặt trong dữ liệu mô phỏng.

AI đạt kết quả cao nhất ở cả NDCG@10 và Recall@10.
So với Statistics-only, AI chênh +0.1604 NDCG@10 và
+0.0897 Recall@10. Kết quả phản ánh các giả định sinh dữ liệu
và cần được kiểm chứng thêm bằng lượt ghé hoặc lượt thích thực tế.

![NDCG@10 và Recall@10 của ba ranker trên dữ liệu mô phỏng](ranking-metrics.png)

Từ `services/recommendation-service`, cài thư viện và chạy lại:

```bash
python -m pip install -r evaluation/requirements.txt
python -m evaluation.run
```
