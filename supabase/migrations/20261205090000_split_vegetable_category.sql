-- Grains, pulses and starchy roots were all filed under Vegetables. Give each its own category.
insert into public.categories (name) values ('Grains & Cereals'), ('Pulses & Legumes'), ('Roots & Tubers')
on conflict (lower(btrim(name))) do nothing;

update public.products p set category_id = c.id
from (values
  ('Maize', 'Grains & Cereals'), ('Millet', 'Grains & Cereals'), ('Rice', 'Grains & Cereals'), ('Sorghum', 'Grains & Cereals'),
  ('Cowpea', 'Pulses & Legumes'), ('Groundnut', 'Pulses & Legumes'), ('Soybean', 'Pulses & Legumes'),
  ('Cassava', 'Roots & Tubers'), ('Cocoyam', 'Roots & Tubers'), ('Gari', 'Roots & Tubers'),
  ('Sweet Potato', 'Roots & Tubers'), ('Yam', 'Roots & Tubers')
) as m(product, category)
join public.categories c on lower(c.name) = lower(m.category)
where p.name = m.product;
