begin;
insert into auth.users(id) values('c1111111-1111-4111-8111-111111111111'),('c2222222-2222-4222-8222-222222222222');
create function pg_temp.bulk_assert(ok boolean,msg text) returns void language plpgsql as $$ begin if ok is distinct from true then raise exception 'assertion failed: %',msg; end if; end $$;
grant execute on function pg_temp.bulk_assert(boolean,text) to authenticated,service_role;
select set_config('request.jwt.claim.sub','c1111111-1111-4111-8111-111111111111',true);
set local role authenticated;
select set_config('test.bulk_home',public.create_household('Bulk A')::text,true);
select public.inventory_add_batch(current_setting('test.bulk_home')::uuid,'c1111111-1111-4111-8111-111111111110','[{"name":"牛奶","quantity":2,"unit":"盒","expires_on":null}]');
select public.inventory_add_batch(current_setting('test.bulk_home')::uuid,'c1111111-1111-4111-8111-111111111110','[{"name":"牛奶","quantity":2,"unit":"盒","expires_on":null}]');
select pg_temp.bulk_assert((select quantity=2 from public.inventory_items where name='牛奶'),'idempotent');
do $$ begin
 perform public.inventory_add_batch(current_setting('test.bulk_home')::uuid,gen_random_uuid(),'[{"name":"面粉","quantity":1,"unit":"袋","expires_on":null},{"name":"牛奶","quantity":1,"unit":"瓶","expires_on":null}]');
 raise exception 'bad second row accepted'; exception when sqlstate 'P1002' then null; end $$;
select pg_temp.bulk_assert((select count(*)=1 from public.inventory_items),'whole batch rolled back');
do $$ begin
 perform public.inventory_add_batch(current_setting('test.bulk_home')::uuid,'c1111111-1111-4111-8111-111111111110','[{"name":"牛奶","quantity":3,"unit":"盒","expires_on":null}]');
 raise exception 'changed retry accepted'; exception when invalid_parameter_value then null; end $$;
do $$ begin
 perform public.inventory_add_batch('c9999999-1111-4111-8111-111111111111',gen_random_uuid(),'[{"name":"鸡蛋","quantity":1,"unit":"个","expires_on":null}]');
 raise exception 'cross kitchen accepted'; exception when insufficient_privilege then null; end $$;
do $$ begin perform public.inventory_parse_allow('c1111111-1111-4111-8111-111111111111',current_setting('test.bulk_home')::uuid);raise exception 'client quota RPC allowed';exception when insufficient_privilege then null;end $$;
reset role;
set local role service_role;
select pg_temp.bulk_assert(public.inventory_parse_allow('c1111111-1111-4111-8111-111111111111',current_setting('test.bulk_home')::uuid),'first quota');
select public.inventory_parse_allow('c1111111-1111-4111-8111-111111111111',current_setting('test.bulk_home')::uuid);
select public.inventory_parse_allow('c1111111-1111-4111-8111-111111111111',current_setting('test.bulk_home')::uuid);
select pg_temp.bulk_assert(not public.inventory_parse_allow('c1111111-1111-4111-8111-111111111111',current_setting('test.bulk_home')::uuid),'minute quota');
do $$ begin perform public.inventory_parse_allow('c2222222-2222-4222-8222-222222222222',current_setting('test.bulk_home')::uuid);raise exception 'nonmember quota allowed';exception when insufficient_privilege then null;end $$;
reset role;
update shiyu_private.inventory_parse_limits set minute=minute-interval '2 minutes',day_count=30;
set local role service_role;
select pg_temp.bulk_assert(not public.inventory_parse_allow('c1111111-1111-4111-8111-111111111111',current_setting('test.bulk_home')::uuid),'daily quota');
reset role;
set local role anon;
do $$ begin perform public.inventory_add_batch(current_setting('test.bulk_home')::uuid,gen_random_uuid(),'[]');raise exception 'anonymous allowed';exception when insufficient_privilege then null;end $$;
reset role;
rollback;
