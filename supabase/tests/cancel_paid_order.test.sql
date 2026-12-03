-- cancel-paid-order: a buyer can cancel until the driver reaches the farm; the charge comes from ops_config, the rest is refunded, the farmer is told.
begin;
create extension if not exists pgtap with schema extensions;
select plan(10);

update public.ops_config set dispatch_start = '00:00', dispatch_end = '23:59:59', dispatch_wait_minutes = 0, detour_km = 25, pickup_tolerance_pct = 2, cancel_fee_pct = 10;
insert into auth.users (id, email) values
  ('00000000-0000-0000-0000-0000009c0f01', 'cancel-farmer@test.local'), ('00000000-0000-0000-0000-0000009c0b01', 'cancel-buyer@test.local'),
  ('00000000-0000-0000-0000-0000009c0d01', 'cancel-driver@test.local');
update public.profiles set role = 'driver' where id = '00000000-0000-0000-0000-0000009c0d01';
insert into public.buyers (id) values ('00000000-0000-0000-0000-0000009c0b01');
insert into public.farmers (id, address, latitude, longitude) values ('00000000-0000-0000-0000-0000009c0f01', 'Farm', 5.600, -0.200);
insert into public.drivers (id) values ('00000000-0000-0000-0000-0000009c0d01');
insert into public.trucks (plate, capacity_kg, driver_id) values ('CANCEL-1', 1000, '00000000-0000-0000-0000-0000009c0d01');
insert into public.driver_locations (driver_id, lat, lng) values ('00000000-0000-0000-0000-0000009c0d01', 5.600, -0.200);
insert into public.categories (id, name) values ('00000000-0000-0000-0000-0000009c0c01', 'Cancel Test Category');
insert into public.products (id, name, unit, active, category_id) values
  ('00000000-0000-0000-0000-0000009c0a01', 'Cancel Pepper', 'kg', true, '00000000-0000-0000-0000-0000009c0c01'),
  ('00000000-0000-0000-0000-0000009c0a02', 'Cancel Okra', 'kg', true, '00000000-0000-0000-0000-0000009c0c01');
insert into public.product_prices (product_id, price) values ('00000000-0000-0000-0000-0000009c0a01', 10), ('00000000-0000-0000-0000-0000009c0a02', 10);

select set_config('request.jwt.claims', '{"sub":"00000000-0000-0000-0000-0000009c0f01"}', true);
insert into public.produce_listings (farmer_id, product, unit, weight_kg, image_paths) values
  ('00000000-0000-0000-0000-0000009c0f01', 'Cancel Pepper', 'kg', 100, array['00000000-0000-0000-0000-0000009c0f01/a.jpg', '00000000-0000-0000-0000-0000009c0f01/b.jpg', '00000000-0000-0000-0000-0000009c0f01/c.jpg']),
  ('00000000-0000-0000-0000-0000009c0f01', 'Cancel Okra', 'kg', 100, array['00000000-0000-0000-0000-0000009c0f01/a.jpg', '00000000-0000-0000-0000-0000009c0f01/b.jpg', '00000000-0000-0000-0000-0000009c0f01/c.jpg']);

insert into public.orders (id, buyer_id, amount, state, delivery_address, delivery_lat, delivery_lng) values
  ('00000000-0000-0000-0000-0000009c0e01', '00000000-0000-0000-0000-0000009c0b01', 1200, 'paid', 'Buyer', 5.600, -0.190),
  ('00000000-0000-0000-0000-0000009c0e02', '00000000-0000-0000-0000-0000009c0b01', 1200, 'paid', 'Buyer', 5.600, -0.190);
insert into public.order_items (order_id, product_id, unit, kg, unit_price, line_total) values
  ('00000000-0000-0000-0000-0000009c0e01', '00000000-0000-0000-0000-0000009c0a01', 'kg', 100, 12, 1200),
  ('00000000-0000-0000-0000-0000009c0e02', '00000000-0000-0000-0000-0000009c0a02', 'kg', 100, 12, 1200);
insert into public.payments (order_id, reference, amount_pesewas, status, paid_at)
values ('00000000-0000-0000-0000-0000009c0e01', 'CANCEL-REF-1', 120000, 'success', now());
select private.allocate_order('00000000-0000-0000-0000-0000009c0e01');
select private.allocate_order('00000000-0000-0000-0000-0000009c0e02');

-- Order 2: the driver reaches the farm, so it can no longer be cancelled.
select set_config('request.jwt.claims', '{"sub":"00000000-0000-0000-0000-0000009c0d01"}', true);
set local role authenticated;
select public.driver_arrived(array(select id from public.delivery_stops where order_id = '00000000-0000-0000-0000-0000009c0e02' and kind = 'pickup'));

select set_config('request.jwt.claims', '{"sub":"00000000-0000-0000-0000-0000009c0b01"}', true);
select results_eq($$select allowed, fee, refund from public.order_cancel_quote('00000000-0000-0000-0000-0000009c0e01')$$,
  $$values (true, 120::numeric, 1080::numeric)$$, 'before arrival the quote is 10% charge, the rest refunded');
select results_eq($$select allowed from public.order_cancel_quote('00000000-0000-0000-0000-0000009c0e02')$$,
  $$values (false)$$, 'after the driver arrived it cannot be cancelled');
select throws_ok($$select public.cancel_paid_order('00000000-0000-0000-0000-0000009c0e02')$$, 'driver already at the farm', 'and cancelling is refused');

select lives_ok($$select public.cancel_paid_order('00000000-0000-0000-0000-0000009c0e01')$$, 'the early order cancels');
reset role;
select results_eq($$select state, cancel_fee from public.orders where id = '00000000-0000-0000-0000-0000009c0e01'$$,
  $$values ('cancelled', 120::numeric)$$, 'the order is cancelled with the charge recorded');
select results_eq($$select amount, status, payment_id is not null from public.refunds where order_id = '00000000-0000-0000-0000-0000009c0e01'$$,
  $$values (1080::numeric, 'requested', true)$$, 'the refund request is total minus the charge, against the online payment');
select is((select count(*)::int from public.order_allocations where order_id = '00000000-0000-0000-0000-0000009c0e01' and status in ('offered', 'accepted')), 0, 'the reservation is released');
select is((select count(*)::int from public.delivery_stops where order_id = '00000000-0000-0000-0000-0000009c0e01'), 0, 'its pickup and drop-off stops are gone');
select is((select count(*)::int from public.notifications where user_id = '00000000-0000-0000-0000-0000009c0f01' and title = 'Pickup cancelled'), 1, 'the farmer is told the pickup is off');
select is((select count(*)::int from public.sms_outbox where user_id = '00000000-0000-0000-0000-0000009c0f01' and body like '%cancelled%'), 1, 'and gets an SMS');

select * from finish();
rollback;
