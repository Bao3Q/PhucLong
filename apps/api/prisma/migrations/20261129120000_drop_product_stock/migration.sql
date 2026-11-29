-- Bỏ Product.stock (bộ đếm "số ly bán được") và Product.version (optimistic lock
-- chỉ phục vụ việc trừ stock). Khả năng bán giờ tính hoàn toàn từ Cup + RecipeItem
-- + Ingredient, nên hai cột này là nguồn dữ liệu thứ hai không còn được dùng và
-- từng gây "hết hàng" dù nguyên liệu vẫn còn.
ALTER TABLE "Product" DROP COLUMN IF EXISTS "stock";
ALTER TABLE "Product" DROP COLUMN IF EXISTS "version";
