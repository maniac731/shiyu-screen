begin;
-- Pure helper works on one captured inventory snapshot, never a later table read.
create function shiyu_private.menu_device_dish(d jsonb,stock jsonb,day date) returns jsonb
language sql immutable set search_path='' as $$
 select jsonb_build_object('id',d->'id','name',d->'name','version',d->'version','notes',d->'notes',
 'ingredients',coalesce((select jsonb_agg(jsonb_build_object('name',i->'name','quantity',i->'quantity','unit',i->'unit',
  'available',q.total>0 and (i->>'quantity' is null or i->>'unit' is null or q.total>=(i->>'quantity')::numeric),
  'expiring',q.soon and q.total>0 and (i->>'quantity' is null or i->>'unit' is null or q.total>=(i->>'quantity')::numeric)) order by ord)
 from jsonb_array_elements(d->'ingredient_defaults') with ordinality r(i,ord)
 cross join lateral (select coalesce(sum((s->>'quantity')::numeric),0) total,
  coalesce(bool_or(s->>'expires_on' is not null and (s->>'expires_on')::date between day and day+3),false) soon
  from jsonb_array_elements(stock) t(s)
  where lower(btrim(s->>'name'))=lower(btrim(i->>'name')) and (s->>'quantity')::numeric>0
   and (s->>'expires_on' is null or (s->>'expires_on')::date>=day)
   and (i->>'unit' is null or s->>'unit'=i->>'unit')) q),'[]'::jsonb))
$$;
revoke all on function shiyu_private.menu_device_dish(jsonb,jsonb,date) from public,anon,authenticated;

create function public.device_menu(p_device uuid,p_hash text,p_known text default '',p_recipe uuid default null) returns jsonb
language plpgsql security definer set search_path='' as $$
declare device shiyu_private.devices%rowtype; stock jsonb; dishes jsonb; inventory_revision text; revision text;
 day date:=(clock_timestamp() at time zone 'Asia/Shanghai')::date; d jsonb; detail jsonb; all_details jsonb:='[]'; summaries jsonb:='[]'; recommendations jsonb; result jsonb;
 ingredients integer; available integer; expiring integer;
begin
 select * into device from shiyu_private.devices where id=p_device for share;
 if not found or device.secret_hash is distinct from p_hash or device.revoked_at is not null or device.household_id is null then
  raise exception 'device unavailable' using errcode='42501'; end if;
 -- A single statement captures dishes + inventory at the same MVCC snapshot.
 select
  (select coalesce(jsonb_agg(jsonb_build_object('id',id,'name',name,'quantity',quantity::text,'unit',unit,'expires_on',expires_on)
    order by expires_on asc nulls last,name_key,id),'[]'::jsonb) from public.inventory_items where household_id=device.household_id),
  (select coalesce(jsonb_agg(jsonb_build_object('id',id,'name',name,'notes',notes,'version',version,'ingredient_defaults',ingredient_defaults)
    order by name_key,id),'[]'::jsonb) from public.dishes where household_id=device.household_id and not archived)
 into stock,dishes;
 if jsonb_array_length(stock)>100 or jsonb_array_length(dishes)>200 then raise exception 'device data limit' using errcode='54000'; end if;
 inventory_revision:=encode(sha256(convert_to(device.household_id::text||stock::text,'UTF8')),'hex');
 revision:=encode(sha256(convert_to(device.household_id::text||dishes::text||stock::text||day::text,'UTF8')),'hex');
 result:=jsonb_build_object('schema',1,'household_id',device.household_id,'revision',revision,'inventory_revision',inventory_revision,'generated_on',day);
 if p_recipe is not null then
  select value into d from jsonb_array_elements(dishes) where value->>'id'=p_recipe::text;
  if d is null then raise exception 'recipe unavailable' using errcode='P0002'; end if;
  result:=result||jsonb_build_object('state','menu_detail','dish',shiyu_private.menu_device_dish(d,stock,day));
  if octet_length(result::text)>=24576 then raise exception 'detail limit' using errcode='54000'; end if;
  return result;
 end if;
 if revision=p_known then return result||jsonb_build_object('state','unchanged'); end if;
 for d in select value from jsonb_array_elements(dishes) loop
  detail:=shiyu_private.menu_device_dish(d,stock,day);
  select count(*),count(*) filter(where (i->>'available')::boolean),count(*) filter(where (i->>'expiring')::boolean)
  into ingredients,available,expiring from jsonb_array_elements(detail->'ingredients') t(i);
  summaries:=summaries||jsonb_build_array(jsonb_build_object('id',detail->'id','name',detail->'name',
    'ingredient_count',ingredients,'available_count',available,'expiring_count',expiring));
  if ingredients>0 and available=ingredients then
   all_details:=all_details||jsonb_build_array(jsonb_build_object('dish',detail,'expiring',expiring));
  end if;
 end loop;
 select coalesce(jsonb_agg(x->'dish' order by (x->>'expiring')::int desc,lower(x->'dish'->>'name'),x->'dish'->>'id'),'[]'::jsonb)
 into recommendations from (select value x from jsonb_array_elements(all_details)
  order by (value->>'expiring')::int desc,lower(value->'dish'->>'name'),value->'dish'->>'id' limit 2) ranked;
 result:=result||jsonb_build_object('state','menu','items',summaries,'recommendations',recommendations);
 if octet_length(result::text)>=131072 then raise exception 'menu limit' using errcode='54000'; end if;
 return result;
end $$;
revoke all on function public.device_menu(uuid,text,text,uuid) from public,anon,authenticated;
grant execute on function public.device_menu(uuid,text,text,uuid) to service_role;
commit;
