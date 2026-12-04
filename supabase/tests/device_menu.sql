begin;
insert into auth.users(id) values('a4444444-4444-4444-8444-444444444444'),('a5555555-5555-4555-8555-555555555555');
insert into public.households(id,name,owner_id) values
 ('b4444444-4444-4444-8444-444444444444','Menu Home','a4444444-4444-4444-8444-444444444444'),
 ('b5555555-5555-4555-8555-555555555555','Other','a5555555-5555-4555-8555-555555555555');
insert into shiyu_private.devices(id,secret_hash,household_id) values('c4444444-4444-4444-8444-444444444444',repeat('d',64),'b4444444-4444-4444-8444-444444444444');
insert into public.inventory_items(household_id,name,quantity,unit,expires_on) values
 ('b4444444-4444-4444-8444-444444444444','鸡蛋',4,'个',((clock_timestamp() at time zone 'Asia/Shanghai')::date+1)),
 ('b4444444-4444-4444-8444-444444444444','酸奶',1,'瓶',((clock_timestamp() at time zone 'Asia/Shanghai')::date-1)),
 ('b4444444-4444-4444-8444-444444444444','牛奶',0,'盒',null);
insert into public.dishes(id,household_id,name,ingredients,ingredient_defaults,notes,archived) values
 ('d4444444-4444-4444-8444-444444444440','b4444444-4444-4444-8444-444444444444','蒸蛋',array['鸡蛋'],'[{"name":"鸡蛋","quantity":2,"unit":"个"}]','真实做法备注',false),
 ('d4444444-4444-4444-8444-444444444441','b4444444-4444-4444-8444-444444444444','份量不足',array['鸡蛋'],'[{"name":"鸡蛋","quantity":5,"unit":"个"}]','',false),
 ('d4444444-4444-4444-8444-444444444442','b4444444-4444-4444-8444-444444444444','单位不同',array['鸡蛋'],'[{"name":"鸡蛋","quantity":1,"unit":"盒"}]','',false),
 ('d4444444-4444-4444-8444-444444444443','b4444444-4444-4444-8444-444444444444','过期库存',array['酸奶'],'[{"name":"酸奶","quantity":null,"unit":null}]','',false),
 ('d4444444-4444-4444-8444-444444444444','b4444444-4444-4444-8444-444444444444','空配方','{}','[]','',false),
 ('d4444444-4444-4444-8444-444444444445','b4444444-4444-4444-8444-444444444444','已收起',array['鸡蛋'],'[{"name":"鸡蛋","quantity":2,"unit":"个"}]','',true),
 ('d4444444-4444-4444-8444-444444444446','b5555555-5555-4555-8555-555555555555','其他家庭菜','{}','[]','',false);
set local role service_role;
do $$ declare r jsonb; rev text; begin
 r:=public.device_menu('c4444444-4444-4444-8444-444444444444',repeat('d',64));
 if r->>'state'<>'menu' or jsonb_array_length(r->'items')<>5 or jsonb_array_length(r->'recommendations')<>1 then raise exception 'menu family/availability/archived scope';end if;
 if r->'recommendations'->0->>'name'<>'蒸蛋' or not(r->'recommendations'->0->'ingredients'->0->>'expiring')::boolean or r->'recommendations'->0->>'notes'<>'真实做法备注' then raise exception 'real detail/expiry';end if;
 if r->>'inventory_revision' is distinct from public.device_inventory('c4444444-4444-4444-8444-444444444444',repeat('d',64))->>'revision' then raise exception 'inventory revision diverges';end if;
 rev:=r->>'revision';perform set_config('test.menu_rev',rev,true);
 r:=public.device_menu('c4444444-4444-4444-8444-444444444444',repeat('d',64),rev);
 if r->>'state'<>'unchanged' or r?'items' then raise exception 'unchanged protocol';end if;
 r:=public.device_menu('c4444444-4444-4444-8444-444444444444',repeat('d',64),p_recipe=>'d4444444-4444-4444-8444-444444444440');
 if r->>'state'<>'menu_detail' or (r->'dish'->'ingredients'->0->>'quantity')::numeric<>2 then raise exception 'detail quantity';end if;
 begin perform public.device_menu('c4444444-4444-4444-8444-444444444444',repeat('d',64),p_recipe=>'d4444444-4444-4444-8444-444444444446');raise exception 'cross family dish';exception when no_data_found then null;end;
 begin perform public.device_menu('c4444444-4444-4444-8444-444444444444',repeat('a',64));raise exception 'wrong secret';exception when insufficient_privilege then null;end;
end $$;
reset role;
update public.inventory_items set quantity=6 where name='鸡蛋';
set local role service_role;
do $$declare r jsonb;begin
 r:=public.device_menu('c4444444-4444-4444-8444-444444444444',repeat('d',64),current_setting('test.menu_rev'));
 if r->>'state'<>'menu' or jsonb_array_length(r->'recommendations')<>2 then raise exception 'inventory invalidates recommendation';end if;
end$$;
reset role;
-- Date participates even if table data did not change.
select case when shiyu_private.menu_device_dish('{"id":"x","name":"x","version":1,"notes":"","ingredient_defaults":[{"name":"鸡蛋","quantity":1,"unit":"个"}]}',
 '[{"name":"鸡蛋","quantity":"1","unit":"个","expires_on":"2026-12-04"}]','2026-12-05')->'ingredients'->0->>'available'='false' then true else (1/0=1) end;
-- Exercise the full 200-summary bound with maximum supported Chinese names.
insert into public.dishes(household_id,name,ingredients,ingredient_defaults,notes)
select 'b4444444-4444-4444-8444-444444444444',repeat('菜',55)||lpad(i::text,3,'0'),array['鸡蛋'],'[{"name":"鸡蛋","quantity":1,"unit":"个"}]',repeat('做',500)
from generate_series(1,194) i;
update public.dishes set archived=false where id='d4444444-4444-4444-8444-444444444445';
set local role service_role;
do $$declare r jsonb;begin
 r:=public.device_menu('c4444444-4444-4444-8444-444444444444',repeat('d',64));
 if jsonb_array_length(r->'items')<>200 or octet_length(r::text)>=131072 then raise exception 'large menu bound';end if;
end$$;
reset role;
update public.dishes set ingredients=(select array_agg('食材'||i order by i) from generate_series(1,30)i),
 ingredient_defaults=(select jsonb_agg(jsonb_build_object('name','食材'||i,'quantity',null,'unit',null) order by i) from generate_series(1,30)i),notes=repeat('做',500)
where id='d4444444-4444-4444-8444-444444444440';
set local role service_role;
do $$declare r jsonb;begin
 r:=public.device_menu('c4444444-4444-4444-8444-444444444444',repeat('d',64),p_recipe=>'d4444444-4444-4444-8444-444444444440');
 if jsonb_array_length(r->'dish'->'ingredients')<>30 or octet_length(r::text)>=24576 then raise exception 'full detail bound';end if;
end$$;
reset role;
update shiyu_private.devices set revoked_at=now() where id='c4444444-4444-4444-8444-444444444444';
set local role service_role;
do $$begin perform public.device_menu('c4444444-4444-4444-8444-444444444444',repeat('d',64));raise exception 'revoked accepted';exception when insufficient_privilege then null;end$$;
reset role;
set local role authenticated;
do $$begin perform public.device_menu('c4444444-4444-4444-8444-444444444444',repeat('d',64));raise exception 'public execution';exception when insufficient_privilege then null;end$$;
reset role;
rollback;
