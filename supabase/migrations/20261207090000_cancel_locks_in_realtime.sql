-- The buyer cannot read delivery_stops, so the driver reaching the farm never reached their screen in realtime.
-- Stamp it on the order (which the buyer's app already watches) so the cancel button goes away at once.
alter table public.orders add column pickup_arrived_at timestamptz;

create function private.stop_arrival_marks_order()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  update public.orders set pickup_arrived_at = coalesce(pickup_arrived_at, new.arrived_at) where id = new.order_id;
  return new;
end;
$$;
create trigger delivery_stops_arrival after update of arrived_at on public.delivery_stops
for each row when (new.arrived_at is not null and old.arrived_at is null and new.kind = 'pickup')
execute function private.stop_arrival_marks_order();

update public.orders o set pickup_arrived_at = s.at
  from (select order_id, min(arrived_at) as at from public.delivery_stops
         where kind = 'pickup' and arrived_at is not null group by order_id) s
 where s.order_id = o.id;
