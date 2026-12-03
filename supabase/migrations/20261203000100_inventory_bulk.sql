begin;
create table shiyu_private.inventory_batch_requests (
 user_id uuid not null references auth.users(id), request_id uuid not null,
 household_id uuid not null references public.households(id) on delete cascade, payload jsonb not null, result jsonb not null,
 primary key(user_id,request_id)
);
create table shiyu_private.inventory_parse_limits (
 user_id uuid not null references auth.users(id), day date not null, minute timestamptz not null,
 minute_count integer not null, day_count integer not null, primary key(user_id,day)
);
alter table shiyu_private.inventory_batch_requests enable row level security;
alter table shiyu_private.inventory_parse_limits enable row level security;
revoke all on shiyu_private.inventory_batch_requests,shiyu_private.inventory_parse_limits from public,anon,authenticated;
create function public.inventory_parse_allow(p_user uuid,p_household uuid) returns boolean
language plpgsql security definer set search_path='' as $$
declare h uuid; d date:=(clock_timestamp() at time zone 'Asia/Shanghai')::date;
 m timestamptz:=date_trunc('minute',clock_timestamp()); r shiyu_private.inventory_parse_limits%rowtype;
begin
 select household_id into h from public.household_members where user_id=p_user for key share;
 if h is null or h<>p_household then raise exception 'membership required' using errcode='42501'; end if;
 perform pg_advisory_xact_lock(hashtextextended('inventory-parse:'||p_user::text,0));
 select * into r from shiyu_private.inventory_parse_limits where user_id=p_user and day=d for update;
 if found then
  if r.day_count>=30 or (r.minute=m and r.minute_count>=3) then return false; end if;
  update shiyu_private.inventory_parse_limits set minute=m, minute_count=case when minute=m then minute_count+1 else 1 end,day_count=day_count+1 where user_id=p_user and day=d;
 else insert into shiyu_private.inventory_parse_limits values(p_user,d,m,1,1); end if;
 delete from shiyu_private.inventory_parse_limits where user_id=p_user and day<d;
 return true;
end $$;
revoke all on function public.inventory_parse_allow(uuid,uuid) from public,anon,authenticated;
grant execute on function public.inventory_parse_allow(uuid,uuid) to service_role;
create function public.inventory_add_batch(p_household uuid,p_request uuid,p_items jsonb) returns jsonb
language plpgsql security definer set search_path='' as $$
declare u uuid:=auth.uid(); h uuid; prev shiyu_private.inventory_batch_requests%rowtype;
 row jsonb; result jsonb:='[]'; item uuid;
begin
 if u is null then raise exception 'authentication required' using errcode='42501'; end if;
 select household_id into h from public.household_members where user_id=u for key share;
 if h is null or h<>p_household then raise exception 'membership required' using errcode='42501'; end if;
 if p_request is null or jsonb_typeof(p_items) is distinct from 'array' or jsonb_array_length(p_items) not between 1 and 20 or octet_length(p_items::text)>16384 then raise exception 'invalid batch' using errcode='22023'; end if;
 perform pg_advisory_xact_lock(hashtextextended('inventory-batch:'||u::text,0));
 select * into prev from shiyu_private.inventory_batch_requests where user_id=u and request_id=p_request;
 if found then
  if prev.household_id<>h or prev.payload<>p_items then raise exception 'request payload changed' using errcode='22023'; end if;
  return prev.result;
 end if;
 for row in select value from jsonb_array_elements(p_items) loop
  if jsonb_typeof(row) is distinct from 'object' or jsonb_typeof(row->'name') is distinct from 'string' or jsonb_typeof(row->'quantity') is distinct from 'number' or jsonb_typeof(row->'unit') is distinct from 'string' or not(row ? 'expires_on') or jsonb_typeof(row->'expires_on') not in ('string','null') then raise exception 'invalid batch row' using errcode='22023'; end if;
  item:=public.inventory_write(p_action=>'add',p_name=>row->>'name',p_quantity=>(row->>'quantity')::numeric,p_unit=>row->>'unit',p_request=>gen_random_uuid(),p_expires_on=>row->>'expires_on');
  result:=result||jsonb_build_array(item);
 end loop;
 insert into shiyu_private.inventory_batch_requests values(u,p_request,h,p_items,result);
 return result;
end $$;
revoke all on function public.inventory_add_batch(uuid,uuid,jsonb) from public,anon,authenticated;
grant execute on function public.inventory_add_batch(uuid,uuid,jsonb) to authenticated;
commit;
