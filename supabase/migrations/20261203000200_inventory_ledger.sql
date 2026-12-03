begin;
create function public.inventory_apply_changes(p_household uuid,p_request uuid,p_changes jsonb) returns jsonb
language plpgsql security definer set search_path='' as $$
declare u uuid:=auth.uid(); h uuid; prev shiyu_private.inventory_batch_requests%rowtype;
 c jsonb; item public.inventory_items%rowtype; target uuid; ids uuid[]:='{}'; result jsonb:='[]'; action text; n numeric; expiry text; expiry_date date;
begin
 if u is null then raise exception 'authentication required' using errcode='42501'; end if;
 select household_id into h from public.household_members where user_id=u for key share;
 if h is null or h<>p_household then raise exception 'membership required' using errcode='42501'; end if;
 if p_request is null or jsonb_typeof(p_changes) is distinct from 'array' or jsonb_array_length(p_changes) not between 1 and 100 or octet_length(p_changes::text)>65536 then raise exception 'invalid plan' using errcode='22023'; end if;
 perform pg_advisory_xact_lock(hashtextextended('inventory-batch:'||u::text,0));
 select * into prev from shiyu_private.inventory_batch_requests where user_id=u and request_id=p_request;
 if found then
  if prev.household_id<>h or prev.payload<>jsonb_build_object('ledger',p_changes) then raise exception 'request payload changed' using errcode='22023'; end if;
  return prev.result;
 end if;
 perform pg_advisory_xact_lock(hashtextextended('inventory:'||h::text,0));
 for c in select value from jsonb_array_elements(p_changes) loop
  action:=c->>'action';
  if jsonb_typeof(c)<>'object' or action is null or action not in ('add','consume','clear','delete') or jsonb_typeof(c->'name') is distinct from 'string' or jsonb_typeof(c->'unit') is distinct from 'string' or not(c ? 'expires_on') or jsonb_typeof(c->'expires_on') not in ('string','null') then raise exception 'invalid change' using errcode='22023'; end if;
  expiry:=c->>'expires_on';
  if expiry is not null then
   if expiry !~ '^[0-9]{4}-[0-9]{2}-[0-9]{2}$' then raise exception 'invalid expiry' using errcode='22023'; end if;
   begin expiry_date:=expiry::date; exception when datetime_field_overflow or invalid_datetime_format then raise exception 'invalid expiry' using errcode='22023'; end;
   if not isfinite(expiry_date) or expiry_date::text<>expiry then raise exception 'invalid expiry' using errcode='22023'; end if;
  end if;
  if action='add' then
   expiry:=c->>'expires_on';
   select * into item from public.inventory_items where household_id=h and name_key=lower(btrim(c->>'name')) and expires_on::text is not distinct from expiry for update;
   if found then
    if c->>'id' is distinct from item.id::text or (c->>'version')::bigint is distinct from item.version or (c->>'before')::numeric is distinct from item.quantity then raise exception 'inventory changed' using errcode='P1001'; end if;
   elsif c->>'id' is not null or c->>'before' is not null or c->>'version' is not null then raise exception 'inventory changed' using errcode='P1001'; end if;
   if jsonb_typeof(c->'quantity') is distinct from 'number' or jsonb_typeof(c->'after') is distinct from 'number' or (c->>'after')::numeric is distinct from coalesce(item.quantity,0)+(c->>'quantity')::numeric then raise exception 'invalid addition' using errcode='22023'; end if;
   target:=public.inventory_write(p_action=>'add',p_name=>c->>'name',p_quantity=>(c->>'quantity')::numeric,p_unit=>c->>'unit',p_request=>gen_random_uuid(),p_expires_on=>expiry);
  else
   select * into item from public.inventory_items where id=(c->>'id')::uuid and household_id=h for update;
   if not found or (c->>'version')::bigint is distinct from item.version or (c->>'before')::numeric is distinct from item.quantity or c->>'name' is distinct from item.name or c->>'unit' is distinct from item.unit or c->>'expires_on' is distinct from item.expires_on::text then raise exception 'inventory changed' using errcode='P1001'; end if;
   target:=item.id;
   if action='delete' then
    if not(c ? 'after') or jsonb_typeof(c->'after') is distinct from 'null' then raise exception 'invalid delete' using errcode='22023'; end if;
    perform public.inventory_write(p_action=>'delete',p_item=>target,p_version=>item.version);
   else
    if jsonb_typeof(c->'after') is distinct from 'number' then raise exception 'invalid quantity' using errcode='22023'; end if;
    n:=(c->>'after')::numeric;
    if (action='clear' and n<>0) or (action='consume' and (n<0 or n>=item.quantity)) then raise exception 'invalid reduction' using errcode='22023'; end if;
    perform public.inventory_write(p_action=>'update',p_name=>item.name,p_quantity=>n,p_unit=>item.unit,p_item=>target,p_version=>item.version,p_expires_on=>item.expires_on::text);
   end if;
  end if;
  if target=any(ids) then raise exception 'duplicate target; split plan' using errcode='22023'; end if;
  ids:=array_append(ids,target); result:=result||jsonb_build_array(target);
 end loop;
 insert into shiyu_private.inventory_batch_requests values(u,p_request,h,jsonb_build_object('ledger',p_changes),result);
 return result;
end $$;
revoke all on function public.inventory_apply_changes(uuid,uuid,jsonb) from public,anon,authenticated;
grant execute on function public.inventory_apply_changes(uuid,uuid,jsonb) to authenticated;
commit;
