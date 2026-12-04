begin;
insert into auth.users(id) values('d1111111-1111-4111-8111-111111111111'),('d2222222-2222-4222-8222-222222222222'),('d3333333-3333-4333-8333-333333333333');
create function pg_temp.menu_assert(ok boolean,msg text) returns void language plpgsql as $$ begin if ok is distinct from true then raise exception 'assertion failed: %',msg; end if; end $$;
grant execute on function pg_temp.menu_assert(boolean,text) to authenticated;
select set_config('request.jwt.claim.sub','d1111111-1111-4111-8111-111111111111',true);
set local role authenticated;
select set_config('test.menu_home',public.create_household('Menu A')::text,true);
select set_config('test.menu_dish',public.menu_dish_write(current_setting('test.menu_home')::uuid,'add',p_name=>'番茄炒蛋',p_ingredients=>array['番茄','鸡蛋'],p_notes=>'少盐',p_request=>'d1111111-1111-4111-8111-111111111110')::text,true);
select public.menu_dish_write(current_setting('test.menu_home')::uuid,'add',p_name=>'番茄炒蛋',p_ingredients=>array['番茄','鸡蛋'],p_notes=>'少盐',p_request=>'d1111111-1111-4111-8111-111111111110');
select pg_temp.menu_assert((select count(*)=1 from public.dishes),'dish retry idempotent');
do $$ begin
 perform public.menu_dish_write(current_setting('test.menu_home')::uuid,'add',p_name=>'别的菜',p_ingredients=>array['鸡蛋'],p_request=>'d1111111-1111-4111-8111-111111111110');
 raise exception 'changed request accepted';
exception when invalid_parameter_value then null; end $$;
select set_config('test.menu_second',public.menu_dish_write(current_setting('test.menu_home')::uuid,'add',p_name=>'白菜汤',p_ingredients=>array['白菜'],p_request=>gen_random_uuid())::text,true);
select set_config('test.menu_log',public.menu_log_write(current_setting('test.menu_home')::uuid,'add',array[current_setting('test.menu_dish')::uuid,current_setting('test.menu_second')::uuid],date '2026-12-01',p_request=>'d1111111-1111-4111-8111-111111111119')::text,true);
select public.menu_log_write(current_setting('test.menu_home')::uuid,'add',array[current_setting('test.menu_dish')::uuid,current_setting('test.menu_second')::uuid],date '2026-12-01',p_request=>'d1111111-1111-4111-8111-111111111119');
select pg_temp.menu_assert((select count(*)=1 and min(jsonb_array_length(dishes))=2 from public.cooking_logs),'multi dish log atomic and idempotent');
do $$ begin
 perform public.menu_log_write(current_setting('test.menu_home')::uuid,'add',array[current_setting('test.menu_dish')::uuid,gen_random_uuid()],date '2026-12-02',p_request=>gen_random_uuid());
 raise exception 'unknown dish accepted';
exception when sqlstate 'P1001' then null; end $$;
do $$ begin
 perform public.menu_log_write(current_setting('test.menu_home')::uuid,'add',array[current_setting('test.menu_dish')::uuid,current_setting('test.menu_dish')::uuid],date '2026-12-02',p_request=>gen_random_uuid());
 raise exception 'duplicate dish accepted';
exception when invalid_parameter_value then null; end $$;
do $$ begin
 update public.dishes set name='绕过';
 raise exception 'direct write allowed';
exception when insufficient_privilege then null; end $$;
do $$ begin
 delete from public.cooking_logs;
 raise exception 'direct log delete allowed';
exception when insufficient_privilege then null; end $$;
reset role;
select pg_temp.menu_assert(not shiyu_private.household_is_empty(current_setting('test.menu_home')::uuid,'d1111111-1111-4111-8111-111111111111'),'menu protects kitchen');
insert into public.household_members(user_id,household_id) values('d2222222-2222-4222-8222-222222222222',current_setting('test.menu_home')::uuid);
select set_config('request.jwt.claim.sub','d2222222-2222-4222-8222-222222222222',true);
set local role authenticated;
select public.menu_dish_write(current_setting('test.menu_home')::uuid,'update',current_setting('test.menu_dish')::uuid,1,'新名字',array['鸡蛋'],'改备注',gen_random_uuid());
select pg_temp.menu_assert((select dishes->0->>'name'='番茄炒蛋' and dishes->0->>'notes'='少盐' and dishes->0->'ingredients'='["番茄","鸡蛋"]'::jsonb from public.cooking_logs),'edit does not rewrite history');
do $$ begin
 perform public.menu_dish_write(current_setting('test.menu_home')::uuid,'archive',current_setting('test.menu_dish')::uuid,1,p_request=>gen_random_uuid());
 raise exception 'stale write allowed';
exception when sqlstate 'P1001' then null; end $$;
select public.menu_log_write(current_setting('test.menu_home')::uuid,'add',array[current_setting('test.menu_dish')::uuid],date '2026-12-03',p_request=>gen_random_uuid());
select pg_temp.menu_assert((select cooked_count=2 and last_cooked=date '2026-12-03' from public.menu_dish_stats(current_setting('test.menu_home')::uuid) where dish_id=current_setting('test.menu_dish')::uuid),'stats use all historical ids despite rename');
select public.menu_dish_write(current_setting('test.menu_home')::uuid,'archive',current_setting('test.menu_dish')::uuid,2,p_request=>gen_random_uuid());
select pg_temp.menu_assert((select count(*)=2 from public.cooking_logs),'archive preserves history');
do $$ begin
 perform public.menu_log_write(current_setting('test.menu_home')::uuid,'add',array[current_setting('test.menu_dish')::uuid],date '2026-12-03',p_request=>gen_random_uuid());
 raise exception 'archived dish selected';
exception when sqlstate 'P1001' then null; end $$;
do $$ begin
 perform public.menu_dish_write(current_setting('test.menu_home')::uuid,'add',p_name=>' 新名字 ',p_ingredients=>array['蛋'],p_request=>gen_random_uuid());
 raise exception 'archived duplicate accepted';
exception when unique_violation then null; end $$;
select public.menu_dish_write(current_setting('test.menu_home')::uuid,'restore',current_setting('test.menu_dish')::uuid,3,p_request=>gen_random_uuid());
select public.menu_log_write(current_setting('test.menu_home')::uuid,'delete',p_request=>'d2222222-2222-4222-8222-222222222220',p_id=>current_setting('test.menu_log')::uuid,p_version=>1);
select public.menu_log_write(current_setting('test.menu_home')::uuid,'delete',p_request=>'d2222222-2222-4222-8222-222222222220',p_id=>current_setting('test.menu_log')::uuid,p_version=>1);
select pg_temp.menu_assert((select cooked_count=1 from public.menu_dish_stats(current_setting('test.menu_home')::uuid) where dish_id=current_setting('test.menu_dish')::uuid),'member deletes history and stats update');
reset role;
select set_config('request.jwt.claim.sub','d3333333-3333-4333-8333-333333333333',true);
set local role authenticated;
select set_config('test.menu_other',public.create_household('Menu B')::text,true);
select pg_temp.menu_assert((select count(*)=0 from public.dishes) and (select count(*)=0 from public.cooking_logs),'cross kitchen RLS');
do $$ begin
 perform public.menu_dish_write(current_setting('test.menu_home')::uuid,'archive',current_setting('test.menu_dish')::uuid,4,p_request=>gen_random_uuid());
 raise exception 'other kitchen accepted';
exception when insufficient_privilege then null; end $$;
do $$ begin
 perform public.menu_dish_stats(current_setting('test.menu_home')::uuid);
 raise exception 'other stats accepted';
exception when insufficient_privilege then null; end $$;
do $$ begin
 perform public.menu_log_write(current_setting('test.menu_other')::uuid,'add',array[current_setting('test.menu_dish')::uuid],date '2026-12-03',p_request=>gen_random_uuid());
 raise exception 'other dish accepted';
exception when sqlstate 'P1001' then null; end $$;
do $$ begin
 perform public.menu_log_write(current_setting('test.menu_other')::uuid,'delete',p_request=>gen_random_uuid(),p_id=>current_setting('test.menu_log')::uuid,p_version=>1);
 raise exception 'other delete accepted';
exception when sqlstate 'P1001' then null; end $$;
do $$ begin
 for i in 1..200 loop
  perform public.menu_dish_write(current_setting('test.menu_other')::uuid,'add',p_name=>'菜'||i,p_ingredients=>array['食材'],p_request=>gen_random_uuid());
 end loop;
end $$;
do $$ begin
 perform public.menu_dish_write(current_setting('test.menu_other')::uuid,'add',p_name=>'超限',p_ingredients=>array['食材'],p_request=>gen_random_uuid());
 raise exception '201st dish accepted';
exception when sqlstate 'P1003' then null; end $$;
do $$ begin
 perform public.menu_dish_write(current_setting('test.menu_other')::uuid,'update',(select id from public.dishes limit 1),1,'无食材','{}'::text[],p_request=>gen_random_uuid());
 if not exists(select 1 from public.dishes where name='无食材' and cardinality(ingredients)=0) then raise exception 'empty ingredients not saved'; end if;
end $$;
do $$ begin
 perform public.menu_log_write(current_setting('test.menu_other')::uuid,'add',(select array_agg(id) from (select id from public.dishes limit 21) x),date '2026-12-03',p_request=>gen_random_uuid());
 raise exception '21 dishes accepted';
exception when invalid_parameter_value then null; end $$;
do $$ begin
 perform public.menu_log_write(current_setting('test.menu_other')::uuid,'add',(select array_agg(id) from (select id from public.dishes limit 1) x),'infinity'::date,p_request=>gen_random_uuid());
 raise exception 'infinite date accepted';
exception when invalid_parameter_value then null; end $$;
reset role;
-- Independently prove archived dishes and history each prevent implicit kitchen deletion.
delete from public.dishes where household_id=current_setting('test.menu_other')::uuid;
select pg_temp.menu_assert(shiyu_private.household_is_empty(current_setting('test.menu_other')::uuid,'d3333333-3333-4333-8333-333333333333'),'empty predicate control');
insert into public.dishes(household_id,name,ingredients,archived) values(current_setting('test.menu_other')::uuid,'归档',array['食材'],true);
select pg_temp.menu_assert(not shiyu_private.household_is_empty(current_setting('test.menu_other')::uuid,'d3333333-3333-4333-8333-333333333333'),'archived dishes protect kitchen');
delete from public.dishes where household_id=current_setting('test.menu_other')::uuid;
insert into public.cooking_logs(household_id,cooked_on,dishes) values(current_setting('test.menu_other')::uuid,date '2026-12-01','[{"id":"d9999999-9999-4999-8999-999999999999","name":"旧菜","ingredients":["食材"],"notes":""}]');
select pg_temp.menu_assert(not shiyu_private.household_is_empty(current_setting('test.menu_other')::uuid,'d3333333-3333-4333-8333-333333333333'),'history alone protects kitchen');
set local role anon;
do $$ begin
 perform public.menu_dish_write(current_setting('test.menu_other')::uuid,'add',p_name=>'匿名',p_ingredients=>array['食材'],p_request=>gen_random_uuid());
 raise exception 'anon accepted';
exception when insufficient_privilege then null; end $$;
reset role;
rollback;
