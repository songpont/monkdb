-- ภาคสงฆ์ (ฝ่ายมหานิกาย 18 ภาค) ต่อจังหวัด + geo_level 'sangha' ใน fact_pop / fact_disease
-- ระดับอำเภอ (geo_level='amphur') ใน fact_pop: ค่า -1 = ถูกตัด (suppressed), n_deceased = -1 เสมอ, status = 'all' เท่านั้น
ALTER TABLE dim_province ADD COLUMN sangha_id INTEGER;
ALTER TABLE dim_province ADD COLUMN sangha_name TEXT;
