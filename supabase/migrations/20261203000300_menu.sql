begin;
create table public.dishes (
 id uuid primary key default gen_random_uuid(),
 household_id uuid not null references public.households(id) on delete restrict,
 name text not null check(length(name) between 1 and 60 and octet_length(name)<=180 and name=btrim(name) and name !~ '[[:cntrl:]]'),
 name_key text generated always as (lower(btrim(name))) stored,
 ingredients text[] not null,
 notes text not null default '' check(length(notes)<=500),
 version bigint not null default 1,
 archived boolean not null default false,
 updated_at timestamptz not null default now(),
 unique(household_id,name_key)
);
create table public.cooking_logs (
 id uuid primary key default gen_random_uuid(),
 household_id uuid not null references public.households(id) on delete restrict,
 cooked_on date not null check(isfinite(cooked_on) and cooked_on between date '1900-01-01' and date '2100-12-31'),
 dishes jsonb not null check(jsonb_typeof(dishes)='array' and jsonb_array_length(dishes) between 1 and 20),
 notes text not null default '' check(length(notes)<=500),
 version bigint not null default 1,
 created_at timestamptz not null default now()
);
create index cooking_logs_household_date on public.cooking_logs(household_id,cooked_on desc,id);
alter table public.dishes enable row level security;
alter table public.cooking_logs enable row level security;
revoke all on public.dishes,public.cooking_logs from public,anon,authenticated;
grant select on public.dishes,public.cooking_logs to authenticated;
create policy dishes_read on public.dishes for select to authenticated using(household_id=(select shiyu_private.current_household_id()));
create policy cooking_logs_read on public.cooking_logs for select to authenticated using(household_id=(select shiyu_private.current_household_id()));
create table shiyu_private.menu_requests (
 user_id uuid not null references auth.users(id),request_id uuid not null,
 household_id uuid not null references public.households(id) on delete cascade,
 payload jsonb not null,result uuid not null,primary key(user_id,request_id)
);
alter table shiyu_private.menu_requests enable row level security;
revoke all on shiyu_private.menu_requests from public,anon,authenticated;

create function public.menu_dish_write(p_household uuid,p_action text,p_id uuid default null,p_version bigint default null,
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
   or length(p_notes)>500 or p_ingredients is null or cardinality(p_ingredients) not between 1 and 30
   or array_ndims(p_ingredients)<>1 or exists(select 1 from unnest(p_ingredients) s where s is null or length(btrim(s)) not between 1 and 40 or octet_length(s)>120 or s ~ '[[:cntrl:]]') then
   raise exception 'invalid dish fields' using errcode='22023'; end if;
  select array_agg(btrim(s) order by ord) into p_ingredients from unnest(p_ingredients) with ordinality t(s,ord);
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

create function public.menu_log_write(p_household uuid,p_action text,p_dishes uuid[] default null,p_cooked_on date default null,
 p_notes text default null,p_request uuid default null,p_id uuid default null,p_version bigint default null) returns uuid
language plpgsql security definer set search_path='' as $$
declare u uuid:=auth.uid(); h uuid; prev shiyu_private.menu_requests%rowtype; payload jsonb; snapshot jsonb; result uuid; v bigint;
begin
 if u is null then raise exception 'authentication required' using errcode='42501'; end if;
 select household_id into h from public.household_members where user_id=u for key share;
 if h is null or p_household is distinct from h then raise exception 'membership required' using errcode='42501'; end if;
 perform 1 from public.households where id=h for key share;
 perform pg_advisory_xact_lock(hashtextextended('menu-request:'||u::text,0));
 perform pg_advisory_xact_lock(hashtextextended('menu:'||h::text,0));
 if p_request is null or p_action is null or p_action not in ('add','delete') then raise exception 'invalid action or request' using errcode='22023'; end if;
 payload:=jsonb_build_array('log',p_action,p_dishes,p_cooked_on,p_notes,p_id,p_version);
 select * into prev from shiyu_private.menu_requests where user_id=u and request_id=p_request;
 if found then
  if prev.household_id<>h or prev.payload<>payload then raise exception 'request payload changed' using errcode='22023'; end if;
  return prev.result;
 end if;
 if p_action='add' then
  if p_dishes is null or cardinality(p_dishes) not between 1 and 20 or array_ndims(p_dishes)<>1
   or (select count(distinct x) from unnest(p_dishes) x)<>cardinality(p_dishes)
   or p_cooked_on is null or not isfinite(p_cooked_on) or p_cooked_on not between date '1900-01-01' and date '2100-12-31' or p_cooked_on>(clock_timestamp() at time zone 'Asia/Shanghai')::date
   or length(coalesce(p_notes,''))>500 then raise exception 'invalid log fields' using errcode='22023'; end if;
  select jsonb_agg(jsonb_build_object('id',d.id,'name',d.name,'ingredients',d.ingredients,'notes',d.notes) order by t.ord) into snapshot
   from unnest(p_dishes) with ordinality t(id,ord) join public.dishes d on d.id=t.id and d.household_id=h and not d.archived;
  if coalesce(jsonb_array_length(snapshot),0)<>cardinality(p_dishes) then raise exception 'dish changed; refresh' using errcode='P1001'; end if;
  if (select count(*) from public.cooking_logs where household_id=h)>=5000 then raise exception 'log limit reached' using errcode='P1003'; end if;
  insert into public.cooking_logs(household_id,cooked_on,dishes,notes) values(h,p_cooked_on,snapshot,coalesce(p_notes,'')) returning id into result;
 else
  select id,version into result,v from public.cooking_logs where id=p_id and household_id=h for update;
  if not found or p_version is distinct from v then raise exception 'log changed; refresh' using errcode='P1001'; end if;
  delete from public.cooking_logs where id=result;
 end if;
 insert into shiyu_private.menu_requests values(u,p_request,h,payload,result);
 return result;
end $$;
revoke all on function public.menu_dish_write(uuid,text,uuid,bigint,text,text[],text,uuid),public.menu_log_write(uuid,text,uuid[],date,text,uuid,uuid,bigint) from public,anon,authenticated;
grant execute on function public.menu_dish_write(uuid,text,uuid,bigint,text,text[],text,uuid),public.menu_log_write(uuid,text,uuid[],date,text,uuid,uuid,bigint) to authenticated;

create function public.menu_dish_stats(p_household uuid) returns table(dish_id uuid,cooked_count bigint,last_cooked date)
language plpgsql security definer set search_path='' as $$
declare h uuid;
begin
 select household_id into h from public.household_members where user_id=auth.uid() for key share;
 if h is null or p_household is distinct from h then raise exception 'membership required' using errcode='42501'; end if;
 return query select (entry->>'id')::uuid,count(*),max(l.cooked_on)
 from public.cooking_logs l cross join lateral jsonb_array_elements(l.dishes) entry
 where l.household_id=h group by (entry->>'id')::uuid;
end $$;
revoke all on function public.menu_dish_stats(uuid) from public,anon,authenticated;
grant execute on function public.menu_dish_stats(uuid) to authenticated;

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
 and to_regclass('public.inventory') is null
$$;
commit;
