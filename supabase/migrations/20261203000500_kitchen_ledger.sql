begin;
-- Separate namespace prevents a legacy menu request from masquerading as a kitchen retry.
create table shiyu_private.kitchen_requests (
 user_id uuid not null references auth.users(id),request_id uuid not null,
 household_id uuid not null references public.households(id) on delete cascade,
 payload jsonb not null,result jsonb not null,primary key(user_id,request_id)
);
alter table shiyu_private.kitchen_requests enable row level security;
revoke all on shiyu_private.kitchen_requests from public,anon,authenticated;
create function public.kitchen_apply_v1(p_household uuid,p_request uuid,p_mode text,p_dishes jsonb,p_cooked_on date default null,p_notes text default '',p_inventory_changes jsonb default '[]') returns jsonb
language plpgsql security definer set search_path='' as $$
declare payload jsonb:=jsonb_build_array('kitchen-v1',p_mode,p_dishes,p_cooked_on,p_notes,p_inventory_changes);
 prev shiyu_private.kitchen_requests%rowtype; result jsonb; inventory_ids jsonb:='[]';
begin
 -- Same membership/household/menu locks and order as menu_apply_v2. Inventory locks
 -- are taken only afterwards, in inventory_apply_changes' established order.
 perform shiyu_private.menu_v2_lock(p_household,p_request);
 select * into prev from shiyu_private.kitchen_requests where user_id=auth.uid() and request_id=p_request;
 if found then
  if prev.household_id<>p_household or prev.payload<>payload then raise exception 'request payload changed' using errcode='22023'; end if;
  return prev.result;
 end if;
 if p_mode is null or p_mode not in ('record','cook') or p_notes is null or length(p_notes)>500
 or jsonb_typeof(p_dishes) is distinct from 'array' or jsonb_typeof(p_inventory_changes) is distinct from 'array' then raise exception 'invalid kitchen plan' using errcode='22023'; end if;
 if jsonb_array_length(p_dishes)>20 or jsonb_array_length(p_inventory_changes)>100 or octet_length(payload::text)>100000
 or (p_dishes='[]'::jsonb and p_inventory_changes='[]'::jsonb) then raise exception 'invalid kitchen size' using errcode='22023'; end if;
 if p_mode='record' and (p_dishes='[]'::jsonb or p_inventory_changes<>'[]'::jsonb) then raise exception 'record requires dishes and no inventory changes' using errcode='22023'; end if;
 result:=jsonb_build_object('log_id',null,'dish_ids','[]'::jsonb);
 if p_dishes<>'[]'::jsonb then
  result:=public.menu_apply_v2(p_household,gen_random_uuid(),p_mode,p_dishes,p_cooked_on,p_notes,'[]'::jsonb);
 end if;
 if p_inventory_changes<>'[]'::jsonb then
  inventory_ids:=public.inventory_apply_changes(p_household,gen_random_uuid(),p_inventory_changes);
 end if;
 if result->>'log_id' is not null then
  update public.cooking_logs set inventory_changes=p_inventory_changes where id=(result->>'log_id')::uuid and household_id=p_household;
 end if;
 result:=result||jsonb_build_object('inventory_ids',inventory_ids);
 insert into shiyu_private.kitchen_requests values(auth.uid(),p_request,p_household,payload,result);
 return result;
end $$;
revoke all on function public.kitchen_apply_v1(uuid,uuid,text,jsonb,date,text,jsonb) from public,anon,authenticated;
grant execute on function public.kitchen_apply_v1(uuid,uuid,text,jsonb,date,text,jsonb) to authenticated;
commit;
