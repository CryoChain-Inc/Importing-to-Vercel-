-- Cold-truck bookings come in two kinds: "distance" (point A to point B, priced by the
-- per-km or per-mile rate operations sets) and "hourly" (a 4, 8 or 12 hour package at one
-- location). The old transfer / pick-up purpose was the same trip, so buyers no longer choose it.

alter table public.truck_bookings
  add column if not exists booking_type text not null default 'hourly'
    check (booking_type in ('distance', 'hourly')),
  add column if not exists distance_unit text not null default 'km'
    check (distance_unit in ('km', 'mi'));

-- Every existing booking was an hour package.
alter table public.truck_bookings alter column booked_hours drop not null;
alter table public.truck_bookings alter column hourly_price drop not null;
-- An hourly booking stays at one place, so its distance is 0.
alter table public.truck_bookings drop constraint if exists truck_bookings_distance_km_check;
alter table public.truck_bookings add constraint truck_bookings_distance_km_check check (distance_km >= 0);
alter table public.truck_bookings drop constraint if exists truck_bookings_type_shape_check;
alter table public.truck_bookings add constraint truck_bookings_type_shape_check check (
  (booking_type = 'hourly' and booked_hours is not null and hourly_price is not null)
  or (booking_type = 'distance' and distance_km > 0)
);

-- truck_rates.price_per_km is the price for ONE distance_unit (a km or a mile), whichever ops chose.
alter table public.truck_rates
  add column if not exists distance_unit text not null default 'km'
    check (distance_unit in ('km', 'mi'));
comment on column public.truck_rates.price_per_km is 'Price for one distance_unit (km or mile). Name kept from the first version.';

create or replace function public.truck_distance_rate()
returns table (price numeric, unit text)
language plpgsql
stable
security definer
set search_path = ''
as $$
begin
  if (select auth.uid()) is null then
    raise exception 'not signed in';
  end if;
  return query select r.price_per_km, r.distance_unit from public.truck_rates r where r.id = 1;
end;
$$;

create or replace function public.set_truck_distance_rate(p_price numeric, p_unit text)
returns void
language plpgsql
security definer
set search_path = ''
as $$
begin
  if not (select private.is_ops()) then
    raise exception 'ops only';
  end if;
  if p_price is null or p_price <= 0 or p_price > 100000 then
    raise exception 'enter a price for each distance';
  end if;
  if p_unit not in ('km', 'mi') then
    raise exception 'choose kilometres or miles';
  end if;
  insert into public.truck_rates (id, price_per_km, distance_unit)
  values (1, round(p_price, 2), p_unit)
  on conflict (id) do update
    set price_per_km = excluded.price_per_km,
        distance_unit = excluded.distance_unit,
        updated_at = now();
end;
$$;

-- One place computes the distance fare, so the quote the buyer sees is the amount booked.
create or replace function private.distance_fare(
  p_plat numeric, p_plng numeric, p_dlat numeric, p_dlng numeric,
  out km numeric, out unit text, out dist numeric, out price numeric, out amount numeric
)
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
  rate public.truck_rates;
begin
  select * into rate from public.truck_rates r where r.id = 1;
  if not found then
    raise exception 'distance pricing is not available';
  end if;
  km := private.trip_km(p_plat, p_plng, p_dlat, p_dlng);
  if km < 0.5 then
    raise exception 'choose two different places';
  end if;
  unit := rate.distance_unit;
  dist := case when unit = 'mi' then round(km / 1.609344, 1) else km end;
  price := rate.price_per_km;
  amount := round(dist * price, 2);
end;
$$;

create or replace function public.truck_distance_quote(
  p_plat numeric, p_plng numeric, p_dlat numeric, p_dlng numeric
)
returns table (distance_km numeric, unit text, distance numeric, price numeric, amount numeric)
language plpgsql
stable
security definer
set search_path = ''
as $$
begin
  if (select auth.uid()) is null then
    raise exception 'not signed in';
  end if;
  return query select f.km, f.unit, f.dist, f.price, f.amount
    from private.distance_fare(p_plat, p_plng, p_dlat, p_dlng) f;
end;
$$;

drop function if exists public.book_truck(text, text, numeric, numeric, text, numeric, numeric, timestamptz, int);

create or replace function public.book_truck(
  p_type text,
  p_pickup_label text,
  p_pickup_lat numeric,
  p_pickup_lng numeric,
  p_dropoff_label text,
  p_dropoff_lat numeric,
  p_dropoff_lng numeric,
  p_pickup_at timestamptz,
  p_hours int default null
)
returns uuid
language plpgsql
security definer
set search_path = ''
as $$
declare
  uid uuid := (select auth.uid());
  rate public.truck_hour_rates;
  fare record;
  bname text;
  bphone text;
  new_id uuid;
begin
  if not (select private.is_buyer()) then
    raise exception 'buyers only';
  end if;
  if p_type not in ('distance', 'hourly') then
    raise exception 'choose a trip or an hour package';
  end if;
  if p_pickup_at < now() - interval '10 minutes' then
    raise exception 'pickup time must be in the future';
  end if;
  p_pickup_label := left(btrim(p_pickup_label), 160);
  if p_type = 'hourly' then
    p_dropoff_label := p_pickup_label;
    p_dropoff_lat := p_pickup_lat;
    p_dropoff_lng := p_pickup_lng;
  else
    p_dropoff_label := left(btrim(p_dropoff_label), 160);
  end if;
  if char_length(p_pickup_label) not between 2 and 160
     or char_length(p_dropoff_label) not between 2 and 160 then
    raise exception 'enter both places';
  end if;

  select left(coalesce(nullif(btrim(p.display_name), ''), 'Buyer'), 80), nullif(left(btrim(p.phone), 32), '')
    into bname, bphone
    from public.profiles p
   where p.id = uid;

  if p_type = 'hourly' then
    if p_hours is null or p_hours < 1 then
      raise exception 'choose the number of hours';
    end if;
    select * into rate from public.truck_hour_rates r where r.hours = p_hours;
    if not found then
      raise exception 'that hour package is not available';
    end if;
    insert into public.truck_bookings (
      buyer_id, buyer_name, buyer_phone, purpose, booking_type, pickup_label, pickup_lat, pickup_lng,
      dropoff_label, dropoff_lat, dropoff_lng, distance_km, price_per_km, amount, pickup_at,
      booked_hours, hourly_price, rate_id
    ) values (
      uid, bname, bphone, 'transfer', 'hourly', p_pickup_label, p_pickup_lat, p_pickup_lng,
      p_dropoff_label, p_dropoff_lat, p_dropoff_lng, 0, 0, rate.price, p_pickup_at,
      rate.hours, rate.price, rate.id
    ) returning id into new_id;
  else
    select * into fare from private.distance_fare(p_pickup_lat, p_pickup_lng, p_dropoff_lat, p_dropoff_lng);
    if fare.amount is null or fare.amount <= 0 then
      raise exception 'distance pricing is not available';
    end if;
    insert into public.truck_bookings (
      buyer_id, buyer_name, buyer_phone, purpose, booking_type, pickup_label, pickup_lat, pickup_lng,
      dropoff_label, dropoff_lat, dropoff_lng, distance_km, distance_unit, price_per_km, amount, pickup_at
    ) values (
      uid, bname, bphone, 'transfer', 'distance', p_pickup_label, p_pickup_lat, p_pickup_lng,
      p_dropoff_label, p_dropoff_lat, p_dropoff_lng, fare.km, fare.unit, fare.price, fare.amount, p_pickup_at
    ) returning id into new_id;
  end if;
  return new_id;
end;
$$;

revoke all on function public.truck_distance_rate(), public.set_truck_distance_rate(numeric, text),
  public.truck_distance_quote(numeric, numeric, numeric, numeric),
  public.book_truck(text, text, numeric, numeric, text, numeric, numeric, timestamptz, int)
  from public, anon;
grant execute on function public.truck_distance_rate(), public.set_truck_distance_rate(numeric, text),
  public.truck_distance_quote(numeric, numeric, numeric, numeric),
  public.book_truck(text, text, numeric, numeric, text, numeric, numeric, timestamptz, int)
  to authenticated;
revoke all on function private.distance_fare(numeric, numeric, numeric, numeric) from public, anon, authenticated;

comment on column public.truck_bookings.booking_type is 'distance: point A to B at the per-km/mile rate. hourly: an hour package at one place.';
