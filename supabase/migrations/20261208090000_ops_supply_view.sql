-- Ops supply page, computed in the database: listings grouped by product and unit, with stock-health counts, search,
-- health filter, sort and paging, so the browser holds one page of products instead of every listing.
-- Health mirrors the old client rule: nothing left = out, under 25% of what was listed still unsold = low.

create or replace function public.ops_supply_view(
  p_q text default null, p_show text default 'all', p_sort text default 'left',
  p_limit int default 6, p_offset int default 0
)
returns jsonb
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
  -- Every word must appear somewhere in the product's name, unit, farmers, towns or collection points.
  words text[] := array_remove(regexp_split_to_array(lower(btrim(coalesce(p_q, ''))), '\s+'), '');
begin
  if not (select private.is_ops()) then
    raise exception 'not allowed' using errcode = '42501';
  end if;
  p_limit := least(greatest(coalesce(p_limit, 6), 1), 100);
  p_offset := greatest(coalesce(p_offset, 0), 0);
  return (
    with ls as (
      select l.id, l.product, l.unit, l.weight_kg, l.image_paths, l.created_at, l.farmer_id,
             coalesce(s.remaining_kg, l.weight_kg) as remaining,
             coalesce(p.display_name, 'Unnamed farmer') as farmer, coalesce(f.locality, '') as locality,
             coalesce(cp.name, '') as point
        from public.produce_listings l
        left join public.listing_stock s on s.listing_id = l.id
        left join public.farmers f on f.id = l.farmer_id
        left join public.profiles p on p.id = l.farmer_id
        left join public.collection_points cp on cp.id = l.collection_point_id
    ), g as (
      select product || '|' || unit as key, product, unit,
             sum(weight_kg) as kg, sum(remaining) as remaining,
             count(*) as listings, count(distinct farmer_id) as farmers, max(created_at) as latest,
             (array_agg(image_paths[1] order by created_at desc)
                filter (where cardinality(image_paths) > 0))[1] as image,
             lower(concat_ws(' ', product, unit, string_agg(concat_ws(' ', farmer, locality, point), ' '))) as hay
        from ls group by product, unit
    ), h as (
      select g.*,
             case when g.remaining <= 0 then 'out'
                  when g.kg <= 0 or g.remaining * 100 / g.kg < 25 then 'low'
                  else 'plenty' end as health,
             case when g.kg > 0 then g.remaining / g.kg else 0 end as share
        from g
    ), found as (
      select h.*, row_number() over (order by
               case when p_sort = 'low' then h.share end asc,
               case when p_sort = 'new' then h.latest end desc,
               case when p_sort = 'name' then lower(h.product) end asc,
               h.remaining desc, h.key) as rank
        from h
       where (coalesce(p_show, 'all') = 'all' or h.health = p_show)
         and not exists (select 1 from unnest(words) w where position(w in h.hay) = 0)
    )
    select jsonb_build_object(
      'total', (select count(*) from found),
      'counts', (select jsonb_build_object(
                   'all', count(*),
                   'plenty', count(*) filter (where health = 'plenty'),
                   'low', count(*) filter (where health = 'low'),
                   'out', count(*) filter (where health = 'out')) from h),
      'listings', (select count(*) from ls),
      'farmers', (select count(distinct farmer_id) from ls),
      'rows', (
        select coalesce(jsonb_agg(jsonb_build_object('key', pg.key, 'product', pg.product, 'unit', pg.unit,
                 'kg', pg.kg, 'left', pg.remaining, 'listings', pg.listings, 'farmers', pg.farmers,
                 'latest', pg.latest, 'image', pg.image) order by pg.rank), '[]'::jsonb)
          from (select * from found order by rank limit p_limit offset p_offset) pg
      ),
      'newest', (
        select coalesce(jsonb_agg(jsonb_build_object('id', n.id, 'product', n.product, 'unit', n.unit,
                 'weightKg', n.weight_kg, 'farmer', n.farmer, 'locality', n.locality, 'createdAt', n.created_at,
                 'image', n.image_paths[1]) order by n.created_at desc), '[]'::jsonb)
          from (select * from ls order by created_at desc limit 8) n
      )
    )
  );
end;
$$;

revoke all on function public.ops_supply_view(text, text, text, int, int) from public, anon;
grant execute on function public.ops_supply_view(text, text, text, int, int) to authenticated;
