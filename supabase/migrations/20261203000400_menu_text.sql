begin;
create or replace function public.menu_dish_write(p_household uuid,p_action text,p_id uuid default null,p_version bigint default null,
 p_name text default null,p_ingredients text[] default null,p_notes text default null,p_request uuid default null) returns uuid
language plpgsql security definer set search_path='' as $$
declare u uuid:=auth.uid(); h uuid; d public.dishes%rowtype; prev shiyu_private.menu_requests%rowtype; payload jsonb;
begin
 if u is null then raise exception 'authentication required' using errcode='42501'; end if;
 select household_id into h from public.household_members where user_id=u for key share;
 if h is null or p_household is distinct from h then raise exception 'membership required' using errcode='42501'; end if;
 perform 1 from public.households where id=h for key share;
 perform pg_advisory_xact_lock(hashtextextended('menu-request:'||u::text,0));
 perform pg_advisory_xact_lock(hashtextextended('menu:'||h::text,0));
 if p_request is null or p_action is null or p_action not in ('add','update','archive','restore') then raise exception 'invalid action or request' using errcode='22023'; end if;
 payload:=jsonb_build_array('dish',p_action,p_id,p_version,p_name,p_ingredients,p_notes);
 select * into prev from shiyu_private.menu_requests where user_id=u and request_id=p_request;
 if found then
  if prev.household_id<>h or prev.payload<>payload then raise exception 'request payload changed' using errcode='22023'; end if;
  return prev.result;
 end if;
 if p_action in ('add','update') then
  p_name:=btrim(p_name); p_notes:=coalesce(p_notes,'');
  if p_name is null or length(p_name) not between 1 and 60 or octet_length(p_name)>180 or p_name ~ '[[:cntrl:]]'
   or length(p_notes)>500 or p_ingredients is null or cardinality(p_ingredients) not between 0 and 30
   or array_ndims(p_ingredients)<>1 or exists(select 1 from unnest(p_ingredients) s where s is null or length(btrim(s)) not between 1 and 40 or octet_length(s)>120 or s ~ '[[:cntrl:]]') then
   raise exception 'invalid dish fields' using errcode='22023'; end if;
  select coalesce(array_agg(btrim(s) order by ord),array[]::text[]) into p_ingredients from unnest(p_ingredients) with ordinality t(s,ord);
 end if;
 if p_action='add' then
  if (select count(*) from public.dishes where household_id=h)>=200 then raise exception 'dish limit reached' using errcode='P1003'; end if;
  insert into public.dishes(household_id,name,ingredients,notes) values(h,p_name,p_ingredients,p_notes) returning * into d;
 else
  select * into d from public.dishes where id=p_id and household_id=h for update;
  if not found or p_version is distinct from d.version then raise exception 'dish changed; refresh' using errcode='P1001'; end if;
  if p_action='update' then
   update public.dishes set name=p_name,ingredients=p_ingredients,notes=p_notes,version=version+1,updated_at=clock_timestamp() where id=d.id;
  else
   update public.dishes set archived=(p_action='archive'),version=version+1,updated_at=clock_timestamp() where id=d.id;
  end if;
 end if;
 insert into shiyu_private.menu_requests values(u,p_request,h,payload,d.id);
 return d.id;
end $$;

alter table public.cooking_logs add column inventory_changes jsonb not null default '[]' check(jsonb_typeof(inventory_changes)='array');
alter table public.dishes add column ingredient_defaults jsonb not null default '[]', add column tag_ids uuid[] not null default '{}';
update public.dishes set ingredient_defaults=(select coalesce(jsonb_agg(jsonb_build_object('name',x,'quantity',null,'unit',null)),'[]') from unnest(ingredients) x);
-- Keep the legacy names-only RPC coherent without inventing quantities.
create function shiyu_private.menu_legacy_defaults() returns trigger language plpgsql set search_path='' as $$
begin
 if (TG_OP='INSERT' and NEW.ingredient_defaults='[]'::jsonb and cardinality(NEW.ingredients)>0)
 or (TG_OP='UPDATE' and NEW.ingredients is distinct from OLD.ingredients and NEW.ingredient_defaults is not distinct from OLD.ingredient_defaults) then
  NEW.ingredient_defaults:=(select coalesce(jsonb_agg(jsonb_build_object('name',x,'quantity',null,'unit',null) order by ord),'[]') from unnest(NEW.ingredients) with ordinality t(x,ord));
 end if;
 return NEW;
end $$;
create trigger dishes_legacy_defaults before insert or update on public.dishes for each row execute function shiyu_private.menu_legacy_defaults();
revoke all on function shiyu_private.menu_legacy_defaults() from public,anon,authenticated;
create table public.menu_tags (
 id uuid primary key default gen_random_uuid(), household_id uuid not null references public.households(id) on delete restrict,
 name text not null check(name=btrim(name) and length(name) between 1 and 20 and name !~ '[[:cntrl:]]'),
 name_key text generated always as(lower(btrim(name))) stored, version bigint not null default 1, unique(household_id,name_key)
);
alter table public.menu_tags enable row level security;
revoke all on public.menu_tags from public,anon,authenticated;
grant select on public.menu_tags to authenticated;
create policy menu_tags_read on public.menu_tags for select to authenticated using(household_id=(select shiyu_private.current_household_id()));
create table shiyu_private.menu_v2_requests (
 user_id uuid not null references auth.users(id),request_id uuid not null,household_id uuid not null references public.households(id) on delete cascade,
 payload jsonb not null,result jsonb not null,primary key(user_id,request_id)
);
alter table shiyu_private.menu_v2_requests enable row level security;
revoke all on shiyu_private.menu_v2_requests from public,anon,authenticated;
create function shiyu_private.menu_v2_lock(h uuid,r uuid) returns void language plpgsql security definer set search_path='' as $$
begin
 if auth.uid() is null or not exists(select 1 from public.household_members where user_id=auth.uid() and household_id=h for key share) then raise exception 'membership required' using errcode='42501'; end if;
 if r is null then raise exception 'request required' using errcode='22023'; end if;
 perform 1 from public.households where id=h for key share;
 perform pg_advisory_xact_lock(hashtextextended('menu-request:'||auth.uid()::text,0));
 perform pg_advisory_xact_lock(hashtextextended('menu:'||h::text,0));
end $$;
create function shiyu_private.menu_defaults_valid(v jsonb) returns boolean language plpgsql immutable set search_path='' as $$
declare x jsonb; seen text[]:='{}'; n text;
begin
 if jsonb_typeof(v) is distinct from 'array' then return false; end if;
 if jsonb_array_length(v)>30 then return false; end if;
 for x in select value from jsonb_array_elements(v) loop
  if jsonb_typeof(x) is distinct from 'object' or jsonb_typeof(x->'name') is distinct from 'string' or not(x ? 'quantity') or not(x ? 'unit') then return false; end if;
  n:=x->>'name';
  if n<>btrim(n) or length(n) not between 1 and 40 or octet_length(n)>120 or n ~ '[[:cntrl:]]' or lower(n)=any(seen) then return false; end if;
  seen:=array_append(seen,lower(n));
  if jsonb_typeof(x->'quantity') not in ('number','null') or jsonb_typeof(x->'unit') not in ('string','null') then return false; end if;
  if x->>'quantity' is not null and ((x->>'quantity')::numeric<=0 or (x->>'quantity')::numeric>100000) then return false; end if;
  if x->>'unit' is not null and ((x->>'unit')<>btrim(x->>'unit') or length(x->>'unit') not between 1 and 10 or x->>'unit' ~ '[[:cntrl:]]') then return false; end if;
 end loop;
 return true;
end $$;
create function shiyu_private.menu_tags_valid(h uuid,t uuid[]) returns boolean language sql stable set search_path='' as $$
 select t is not null and cardinality(t)<=30 and (cardinality(t)=0 or array_ndims(t)=1)
 and (select count(distinct x) from unnest(t) x)=cardinality(t)
 and not exists(select 1 from unnest(t) x where not exists(select 1 from public.menu_tags where id=x and household_id=h))
$$;
create function public.menu_tag_write(p_household uuid,p_request uuid,p_action text,p_id uuid default null,p_version bigint default null,p_name text default null) returns uuid
language plpgsql security definer set search_path='' as $$
declare payload jsonb:=jsonb_build_array('tag-v2',p_action,p_id,p_version,p_name); prev shiyu_private.menu_v2_requests%rowtype; t public.menu_tags%rowtype; result uuid;
begin
 perform shiyu_private.menu_v2_lock(p_household,p_request);
 select * into prev from shiyu_private.menu_v2_requests where user_id=auth.uid() and request_id=p_request;
 if found then
  if prev.household_id<>p_household or prev.payload<>payload then raise exception 'request payload changed' using errcode='22023'; end if;
  return (prev.result#>>'{}')::uuid;
 end if;
 if p_action is null or p_action not in ('add','update','delete') then raise exception 'invalid action' using errcode='22023'; end if;
 if p_action<>'delete' and (p_name is null or p_name<>btrim(p_name) or length(p_name) not between 1 and 20 or p_name ~ '[[:cntrl:]]') then raise exception 'invalid tag' using errcode='22023'; end if;
 if p_action='add' then
  if (select count(*) from public.menu_tags where household_id=p_household)>=30 then raise exception 'tag limit reached' using errcode='P1003'; end if;
  insert into public.menu_tags(household_id,name) values(p_household,p_name) returning id into result;
 else
  select * into t from public.menu_tags where id=p_id and household_id=p_household for update;
  if not found or t.version is distinct from p_version then raise exception 'tag changed; refresh' using errcode='P1001'; end if;
  result:=t.id;
  if p_action='delete' then
   update public.dishes set tag_ids=array_remove(tag_ids,t.id),version=version+1,updated_at=clock_timestamp() where household_id=p_household and t.id=any(tag_ids);
   delete from public.menu_tags where id=t.id;
  else update public.menu_tags set name=p_name,version=version+1 where id=t.id; end if;
 end if;
 insert into shiyu_private.menu_v2_requests values(auth.uid(),p_request,p_household,payload,to_jsonb(result));
 return result;
end $$;
create function public.menu_dish_save_v2(p_household uuid,p_request uuid,p_id uuid,p_version bigint,p_name text,p_ingredient_defaults jsonb,p_notes text,p_tag_ids uuid[]) returns uuid
language plpgsql security definer set search_path='' as $$
declare payload jsonb:=jsonb_build_array('dish-v2',p_id,p_version,p_name,p_ingredient_defaults,p_notes,p_tag_ids); prev shiyu_private.menu_v2_requests%rowtype; d public.dishes%rowtype; names text[]; result uuid;
begin
 perform shiyu_private.menu_v2_lock(p_household,p_request);
 select * into prev from shiyu_private.menu_v2_requests where user_id=auth.uid() and request_id=p_request;
 if found then
  if prev.household_id<>p_household or prev.payload<>payload then raise exception 'request payload changed' using errcode='22023'; end if;
  return (prev.result#>>'{}')::uuid;
 end if;
 if p_name is null or p_name<>btrim(p_name) or length(p_name) not between 1 and 60 or octet_length(p_name)>180 or p_name ~ '[[:cntrl:]]' or p_notes is null or length(p_notes)>500 or not shiyu_private.menu_defaults_valid(p_ingredient_defaults) or not shiyu_private.menu_tags_valid(p_household,p_tag_ids) then raise exception 'invalid dish fields' using errcode='22023'; end if;
 select coalesce(array_agg(x->>'name' order by ord),'{}') into names from jsonb_array_elements(p_ingredient_defaults) with ordinality t(x,ord);
 if p_id is null then
  if (select count(*) from public.dishes where household_id=p_household)>=200 then raise exception 'dish limit reached' using errcode='P1003'; end if;
  insert into public.dishes(household_id,name,ingredients,ingredient_defaults,notes,tag_ids) values(p_household,p_name,names,p_ingredient_defaults,p_notes,p_tag_ids) returning id into result;
 else
  select * into d from public.dishes where id=p_id and household_id=p_household for update;
  if not found or d.archived or d.version is distinct from p_version then raise exception 'dish changed; refresh' using errcode='P1001'; end if;
  update public.dishes set name=p_name,ingredients=names,ingredient_defaults=p_ingredient_defaults,notes=p_notes,tag_ids=p_tag_ids,version=version+1,updated_at=clock_timestamp() where id=d.id;
  result:=d.id;
 end if;
 insert into shiyu_private.menu_v2_requests values(auth.uid(),p_request,p_household,payload,to_jsonb(result));
 return result;
end $$;
create function public.menu_apply_v2(p_household uuid,p_request uuid,p_mode text,p_dishes jsonb,p_cooked_on date default null,p_notes text default '',p_inventory_changes jsonb default '[]') returns jsonb
language plpgsql security definer set search_path='' as $$
declare payload jsonb:=jsonb_build_array('apply-v2',p_mode,p_dishes,p_cooked_on,p_notes,p_inventory_changes); prev shiyu_private.menu_v2_requests%rowtype; x jsonb; d public.dishes%rowtype; nm text; nt text; defaults jsonb; tags uuid[]; ids jsonb:='[]'; snapshot jsonb:='[]'; seen text[]:='{}'; result jsonb; log_id uuid; dish_id uuid; names text[];
begin
 perform shiyu_private.menu_v2_lock(p_household,p_request);
 select * into prev from shiyu_private.menu_v2_requests where user_id=auth.uid() and request_id=p_request;
 if found then
  if prev.household_id<>p_household or prev.payload<>payload then raise exception 'request payload changed' using errcode='22023'; end if;
  return prev.result;
 end if;
 if p_mode is null or p_mode not in ('record','cook') or p_notes is null or length(p_notes)>500 or jsonb_typeof(p_dishes) is distinct from 'array' or jsonb_typeof(p_inventory_changes) is distinct from 'array' then raise exception 'invalid menu' using errcode='22023'; end if;
 if jsonb_array_length(p_dishes) not between 1 and 20 or jsonb_array_length(p_inventory_changes)>100 or octet_length(payload::text)>100000 then raise exception 'invalid menu size' using errcode='22023'; end if;
 if p_mode='record' and p_inventory_changes<>'[]'::jsonb then raise exception 'record cannot consume inventory' using errcode='22023'; end if;
 if p_mode='cook' and (p_cooked_on is null or not isfinite(p_cooked_on) or p_cooked_on not between date '1900-01-01' and date '2100-12-31' or p_cooked_on>(clock_timestamp() at time zone 'Asia/Shanghai')::date) then raise exception 'invalid cooking date' using errcode='22023'; end if;
 if exists(select 1 from jsonb_array_elements(p_inventory_changes) c where jsonb_typeof(c) is distinct from 'object' or c->>'action' is null or c->>'action' not in ('consume','delete')) then raise exception 'cooking only consumes inventory' using errcode='22023'; end if;
 for x in select value from jsonb_array_elements(p_dishes) loop
  if jsonb_typeof(x) is distinct from 'object' or jsonb_typeof(x->'name') is distinct from 'string' or jsonb_typeof(x->'notes') is distinct from 'string' or jsonb_typeof(x->'save_to_library') is distinct from 'boolean' or jsonb_typeof(x->'tag_ids') is distinct from 'array' then raise exception 'invalid dish' using errcode='22023'; end if;
  nm:=x->>'name'; nt:=x->>'notes'; defaults:=x->'ingredient_defaults';
  if nm<>btrim(nm) or length(nm) not between 1 and 60 or octet_length(nm)>180 or nm ~ '[[:cntrl:]]' or length(nt)>500 or not shiyu_private.menu_defaults_valid(defaults) or lower(nm)=any(seen) then raise exception 'invalid dish fields' using errcode='22023'; end if;
  seen:=array_append(seen,lower(nm));
  select coalesce(array_agg(value::uuid),'{}') into tags from jsonb_array_elements_text(x->'tag_ids');
  if not shiyu_private.menu_tags_valid(p_household,tags) then raise exception 'invalid tags' using errcode='22023'; end if;
  select coalesce(array_agg(v->>'name' order by ord),'{}') into names from jsonb_array_elements(defaults) with ordinality t(v,ord);
  if x->'ingredients' is distinct from to_jsonb(names) then raise exception 'ingredients mismatch' using errcode='22023'; end if;
  dish_id:=null;
  if x->>'id' is not null then
   select * into d from public.dishes where id=(x->>'id')::uuid and household_id=p_household for update;
   if not found or d.archived or d.version is distinct from (x->>'version')::bigint or d.name<>nm then raise exception 'dish changed; refresh' using errcode='P1001'; end if;
   dish_id:=d.id;
   -- Applying meal tags extends the library classification without editing its recipe.
   select coalesce(array_agg(t order by t),'{}') into tags from (select distinct unnest(d.tag_ids||tags) t) combined;
   if not (tags @> d.tag_ids and d.tag_ids @> tags) then
    update public.dishes set tag_ids=tags,version=version+1,updated_at=clock_timestamp() where id=d.id;
   end if;
  elsif (x->>'save_to_library')::boolean then
   dish_id:=public.menu_dish_save_v2(p_household,gen_random_uuid(),null,null,nm,defaults,nt,tags);
  elsif p_mode='record' then raise exception 'record requires library opt in' using errcode='22023';
  end if;
  ids:=ids||jsonb_build_array(dish_id);
  snapshot:=snapshot||jsonb_build_array(jsonb_build_object('id',dish_id,'name',nm,'ingredients',names,'ingredient_defaults',defaults,'notes',nt,'tag_ids',tags));
 end loop;
 if p_mode='cook' then
  if (select count(*) from public.cooking_logs where household_id=p_household)>=5000 then raise exception 'log limit reached' using errcode='P1003'; end if;
  if p_inventory_changes<>'[]'::jsonb then perform public.inventory_apply_changes(p_household,gen_random_uuid(),p_inventory_changes); end if;
  insert into public.cooking_logs(household_id,cooked_on,dishes,notes,inventory_changes) values(p_household,p_cooked_on,snapshot,p_notes,p_inventory_changes) returning id into log_id;
 end if;
 result:=jsonb_build_object('log_id',log_id,'dish_ids',ids);
 insert into shiyu_private.menu_v2_requests values(auth.uid(),p_request,p_household,payload,result);
 return result;
end $$;
revoke all on function shiyu_private.menu_v2_lock(uuid,uuid),shiyu_private.menu_defaults_valid(jsonb),shiyu_private.menu_tags_valid(uuid,uuid[]) from public,anon,authenticated;
revoke all on function public.menu_apply_v2(uuid,uuid,text,jsonb,date,text,jsonb),public.menu_dish_save_v2(uuid,uuid,uuid,bigint,text,jsonb,text,uuid[]),public.menu_tag_write(uuid,uuid,text,uuid,bigint,text) from public,anon,authenticated;
grant execute on function public.menu_apply_v2(uuid,uuid,text,jsonb,date,text,jsonb),public.menu_dish_save_v2(uuid,uuid,uuid,bigint,text,jsonb,text,uuid[]),public.menu_tag_write(uuid,uuid,text,uuid,bigint,text) to authenticated;
create or replace function shiyu_private.household_is_empty(p_household uuid,p_user uuid) returns boolean
language sql stable security definer set search_path='' as $$
 select exists(select 1 from public.households where id=p_household and owner_id=p_user)
 and not exists(select 1 from public.household_members where household_id=p_household and user_id<>p_user)
 and not exists(select 1 from public.photos where household_id=p_household)
 and not exists(select 1 from storage.objects where bucket_id='kitchen-photos' and split_part(name,'/',1)=p_household::text)
 and not exists(select 1 from shiyu_private.devices where household_id=p_household)
 and not exists(select 1 from public.inventory_items where household_id=p_household)
 and not exists(select 1 from public.dishes where household_id=p_household)
 and not exists(select 1 from public.cooking_logs where household_id=p_household)
 and not exists(select 1 from public.menu_tags where household_id=p_household)
 and to_regclass('public.inventory') is null
$$;
commit;
