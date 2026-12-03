begin;
insert into auth.users(id) values('d1111111-1111-4111-8111-111111111111');
select set_config('request.jwt.claim.sub','d1111111-1111-4111-8111-111111111111',true);
set local role authenticated;
select set_config('test.ledger_home',public.create_household('Ledger')::text,true);
select public.inventory_write('add','鸡蛋',6,'个',p_request=>gen_random_uuid(),p_expires_on=>null);
create function pg_temp.plan(action text,after numeric) returns jsonb language sql as $$
 select jsonb_build_array(jsonb_build_object('action',action,'id',id,'version',version,'name',name,'unit',unit,'expires_on',expires_on,'before',quantity,'after',after)) from public.inventory_items where name='鸡蛋'
$$;
select set_config('test.ledger_plan',pg_temp.plan('consume',4)::text,true);
select public.inventory_apply_changes(current_setting('test.ledger_home')::uuid,'d1111111-1111-4111-8111-111111111110',current_setting('test.ledger_plan')::jsonb);
select public.inventory_apply_changes(current_setting('test.ledger_home')::uuid,'d1111111-1111-4111-8111-111111111110',current_setting('test.ledger_plan')::jsonb);
do $$ begin
 if (select quantity<>4 from public.inventory_items where name='鸡蛋') then raise exception 'bad replay quantity';end if;
 begin perform public.inventory_apply_changes(current_setting('test.ledger_home')::uuid,gen_random_uuid(),current_setting('test.ledger_plan')::jsonb);raise exception 'stale version accepted';exception when sqlstate 'P1001' then null;end;
 begin perform public.inventory_apply_changes(current_setting('test.ledger_home')::uuid,gen_random_uuid(),pg_temp.plan('consume',-1));raise exception 'overdraw accepted';exception when invalid_parameter_value then null;end;
 begin perform public.inventory_apply_changes(current_setting('test.ledger_home')::uuid,gen_random_uuid(),pg_temp.plan('consume',3)||pg_temp.plan('consume',2));raise exception 'duplicate accepted';exception when sqlstate 'P1001' or invalid_parameter_value then null;end;
 if (select quantity<>4 from public.inventory_items where name='鸡蛋') then raise exception 'failed plan partially committed';end if;
 begin perform public.inventory_apply_changes(current_setting('test.ledger_home')::uuid,gen_random_uuid(),'[{"action":"add","name":"鸡蛋","unit":"个","quantity":2,"expires_on":"","id":null,"version":null,"before":null,"after":2}]');raise exception 'empty expiry bypass accepted';exception when invalid_parameter_value then null;end;
 begin perform public.inventory_apply_changes('d9999999-1111-4111-8111-111111111111',gen_random_uuid(),pg_temp.plan('clear',0));raise exception 'wrong household accepted';exception when insufficient_privilege then null;end;
end $$;
select public.inventory_apply_changes(current_setting('test.ledger_home')::uuid,gen_random_uuid(),pg_temp.plan('clear',0));
do $$ begin if (select count(*)<>1 or max(quantity)<>0 from public.inventory_items) then raise exception 'clear did not retain zero';end if;end $$;
select public.inventory_apply_changes(current_setting('test.ledger_home')::uuid,gen_random_uuid(),pg_temp.plan('delete',null));
do $$ begin if exists(select 1 from public.inventory_items) then raise exception 'delete retained record';end if;end $$;
reset role;
rollback;
