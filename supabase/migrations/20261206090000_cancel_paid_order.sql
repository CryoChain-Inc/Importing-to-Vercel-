-- Buyer cancels a paid order, up to the moment a driver reaches the first farm.
--   * The driver's arrival is recorded on the pickup stop (delivery_stops.arrived_at): by the "I'm at the farm" button,
--     or at the latest when the pickup reading is saved. Once any pickup has arrived or been collected, no cancelling.
--   * The service charge is ops_config.cancel_fee_pct of the order total. The rest goes back through the normal refund
--     path (a 'requested' refund that ops approve, then Paystack), so nothing new talks to the payment provider.
--   * Farmers whose produce was reserved are told, the reservation is released and the pickup stops disappear.

alter table public.ops_config
  add column cancel_fee_pct numeric(5, 2) not null default 10 check (cancel_fee_pct between 0 and 100);

alter table public.delivery_stops add column arrived_at timestamptz;

alter table public.orders
  add column cancel_fee numeric(12, 2) check (cancel_fee is null or cancel_fee >= 0),
  add column cancelled_at timestamptz;

-- ── Arrival ─────────────────────────────────────────────────────────────────
-- p_stops: every pickup line at the place the driver reached. Only the driver's own pending pickups change.
create function public.driver_arrived(p_stops uuid[])
returns void
language sql
security definer
set search_path = ''
as $$
  update public.delivery_stops
     set arrived_at = coalesce(arrived_at, now())
   where id = any (p_stops) and driver_id = (select auth.uid()) and kind = 'pickup' and state = 'pending';
$$;
revoke all on function public.driver_arrived(uuid[]) from public, anon;
grant execute on function public.driver_arrived(uuid[]) to authenticated;

-- Saving a pickup reading proves the driver is there, whichever screen they used to get to it.
create function private.handover_marks_arrival()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  update public.delivery_stops set arrived_at = coalesce(arrived_at, now()) where id = new.stop_id and kind = 'pickup';
  return new;
end;
$$;
create trigger delivery_handovers_arrival after insert on public.delivery_handovers
for each row execute function private.handover_marks_arrival();

-- ── Can this order still be cancelled? ──────────────────────────────────────
create function private.cancel_blocked(p_order uuid)
returns boolean
language sql
stable
security definer
set search_path = ''
as $$
  select exists (select 1 from public.delivery_stops s
                  where s.order_id = p_order and s.kind = 'pickup' and (s.arrived_at is not null or s.state = 'done'))
      or exists (select 1 from public.order_allocations a where a.order_id = p_order and a.status = 'collected');
$$;
revoke all on function private.cancel_blocked(uuid) from public, anon, authenticated;

-- What the buyer sees before confirming: whether they can cancel, the charge and what comes back.
create function public.order_cancel_quote(p_order uuid)
returns table (allowed boolean, fee_pct numeric, fee numeric, refund numeric)
language sql
stable
security definer
set search_path = ''
as $$
  select o.state = 'paid' and not private.cancel_blocked(o.id),
         c.cancel_fee_pct,
         round(o.amount * c.cancel_fee_pct / 100, 2),
         o.amount - round(o.amount * c.cancel_fee_pct / 100, 2)
    from public.orders o cross join public.ops_config c
   where o.id = p_order and o.buyer_id = (select auth.uid());
$$;
revoke all on function public.order_cancel_quote(uuid) from public, anon;
grant execute on function public.order_cancel_quote(uuid) to authenticated;

-- ── Cancel ──────────────────────────────────────────────────────────────────
create function public.cancel_paid_order(p_order_id uuid)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  uid uuid := (select auth.uid());
  ord public.orders;
  pct numeric;
  v_fee numeric(12, 2);
  settled numeric;
  v_refund numeric(12, 2);
  pay uuid;
begin
  if uid is null then
    raise exception 'not signed in';
  end if;
  select * into ord from public.orders where id = p_order_id and buyer_id = uid for update;
  if not found or ord.state <> 'paid' then
    raise exception 'order cannot be cancelled';
  end if;
  -- Lock the stops so a driver arriving at the same moment is either seen here or waits for this to finish.
  perform 1 from public.delivery_stops where order_id = ord.id for update;
  if private.cancel_blocked(ord.id) then
    raise exception 'driver already at the farm';
  end if;
  if exists (select 1 from public.refunds r where r.order_id = ord.id and r.status in ('sending', 'sent')) then
    raise exception 'refund in progress';
  end if;

  select cancel_fee_pct into pct from public.ops_config where id;
  v_fee := round(ord.amount * pct / 100, 2);
  select coalesce(sum(r.amount), 0) into settled from public.refunds r where r.order_id = ord.id and r.status = 'refunded';
  v_refund := ord.amount - v_fee - settled;

  update public.orders set state = 'cancelled', cancel_fee = v_fee, cancelled_at = now() where id = ord.id;
  update public.supply_holds set state = 'released' where order_id = ord.id and state <> 'released';

  -- Farmers: release the reservation and tell them (app notice and SMS), same as when a pickup was reserved.
  with c as (
    update public.order_allocations set status = 'cancelled', responded_at = now()
     where order_id = ord.id and status in ('offered', 'accepted')
    returning id, farmer_id, product_id, kg, unit
  ), agg as (
    select c.farmer_id, min(c.id::text)::uuid as alloc,
           string_agg(format('%s %s of your %s', c.kg, c.unit, p.name), ', ') as what
      from c join public.products p on p.id = c.product_id group by c.farmer_id
  ), n as (
    insert into public.notifications (user_id, title, body)
    select farmer_id, 'Pickup cancelled',
           format('The buyer cancelled the order, so the pickup of %s is off. It is back on sale and nothing is needed from you.', what)
      from agg
    returning 1
  )
  insert into public.sms_outbox (user_id, allocation_id, phone, body, status, error)
  select a.farmer_id, a.alloc, pr.phone,
         format('CryoChain: the buyer cancelled the order, so the pickup of %s is cancelled. It is back on sale. Nothing is needed from you.', a.what),
         case when pr.phone is null then 'failed' else 'pending' end,
         case when pr.phone is null then 'Farmer has no phone number' end
    from agg a join public.profiles pr on pr.id = a.farmer_id;

  update public.ops_decisions
     set status = 'resolved', resolution = 'Resolved automatically: the buyer cancelled the order.', resolved_at = now()
   where order_id = ord.id and status = 'open';

  -- Refund through the usual path: ops approve it, then Paystack (or by hand for bank transfers).
  delete from public.refunds where order_id = ord.id and status in ('requested', 'failed');
  if v_refund > 0 then
    select p.id into pay from public.payments p where p.order_id = ord.id and p.status = 'success' order by p.paid_at desc limit 1;
    insert into public.refunds (order_id, payment_id, amount, reason)
    values (ord.id, pay, v_refund, format('Order cancelled by the buyer. Service charge GH₵ %s (%s%%) kept.', to_char(v_fee, 'FM999G999G990D00'), pct));
  end if;

  insert into public.notifications (user_id, title, body)
  values (ord.buyer_id, 'Order cancelled',
    format('Order %s is cancelled. A service charge of GH₵ %s was kept; GH₵ %s is being refunded to the account you paid with.',
      ord.code, to_char(v_fee, 'FM999G999G990D00'), to_char(greatest(v_refund, 0), 'FM999G999G990D00')));

  -- Pickup and drop-off stops for this order are no longer needed.
  perform private.plan_routes();
end;
$$;
revoke all on function public.cancel_paid_order(uuid) from public, anon;
grant execute on function public.cancel_paid_order(uuid) to authenticated;
