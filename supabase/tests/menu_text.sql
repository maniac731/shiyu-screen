begin;
insert into auth.users(id) values('e1111111-1111-4111-8111-111111111111');
select set_config('request.jwt.claim.sub','e1111111-1111-4111-8111-111111111111',true);
set local role authenticated;
select set_config('test.home',public.create_household('Menu v2')::text,true);
select set_config('test.req',gen_random_uuid()::text,true);
select public.menu_apply_v2(current_setting('test.home')::uuid,current_setting('test.req')::uuid,'record','[{"name":"蒸蛋","ingredients":["鸡蛋"],"ingredient_defaults":[{"name":"鸡蛋","quantity":2,"unit":"个"}],"notes":"","tag_ids":[],"save_to_library":true}]');
select public.menu_apply_v2(current_setting('test.home')::uuid,current_setting('test.req')::uuid,'record','[{"name":"蒸蛋","ingredients":["鸡蛋"],"ingredient_defaults":[{"name":"鸡蛋","quantity":2,"unit":"个"}],"notes":"","tag_ids":[],"save_to_library":true}]');
do $$ declare h uuid:=current_setting('test.home')::uuid; r jsonb; d public.dishes%rowtype; tag uuid; second_tag uuid; item uuid; changes jsonb; req uuid:=gen_random_uuid(); logs bigint;
begin
 if (select count(*) from public.dishes)<>1 or exists(select 1 from public.cooking_logs) then raise exception 'record retry or no log failed'; end if;
 select * into d from public.dishes;
 r:=public.menu_apply_v2(h,gen_random_uuid(),'cook',jsonb_build_array(jsonb_build_object('id',d.id,'version',d.version,'name',d.name,'ingredients',array['鸡蛋'],'ingredient_defaults','[{"name":"鸡蛋","quantity":3,"unit":"个"}]'::jsonb,'notes','','tag_ids','[]'::jsonb,'save_to_library',false)),date '2026-01-01');
 if (select ingredient_defaults->0->>'quantity' from public.dishes where id=d.id)<>'2' or (select dishes->0->'ingredient_defaults'->0->>'quantity' from public.cooking_logs where id=(r->>'log_id')::uuid)<>'3' then raise exception 'default/snapshot isolation failed'; end if;
 r:=public.menu_apply_v2(h,gen_random_uuid(),'cook','[{"name":"新菜","ingredients":[],"ingredient_defaults":[],"notes":"","tag_ids":[],"save_to_library":false}]',date '2026-01-01');
 if exists(select 1 from public.dishes where name='新菜') or (select dishes->0->>'id' from public.cooking_logs where id=(r->>'log_id')::uuid) is not null then raise exception 'unsaved dish persisted'; end if;
 tag:=public.menu_tag_write(h,gen_random_uuid(),'add',p_name=>'家常');
 perform public.menu_apply_v2(h,gen_random_uuid(),'record',jsonb_build_array(jsonb_build_object('id',d.id,'version',d.version,'name',d.name,'ingredients',d.ingredients,'ingredient_defaults',d.ingredient_defaults,'notes','','tag_ids',array[tag],'save_to_library',false)));
 select * into d from public.dishes where id=d.id;
 if d.version<>2 or d.tag_ids<>array[tag] or d.ingredient_defaults->0->>'quantity'<>'2' then raise exception 'record tags union failed'; end if;
 second_tag:=public.menu_tag_write(h,gen_random_uuid(),'add',p_name=>'快手');
 perform public.menu_apply_v2(h,gen_random_uuid(),'cook',jsonb_build_array(jsonb_build_object('id',d.id,'version',d.version,'name',d.name,'ingredients',d.ingredients,'ingredient_defaults',d.ingredient_defaults,'notes','','tag_ids',array[second_tag],'save_to_library',false)),date '2026-01-01');
 select * into d from public.dishes where id=d.id;
 if d.version<>3 or cardinality(d.tag_ids)<>2 or not (d.tag_ids @> array[tag,second_tag]) then raise exception 'cook tags union failed'; end if;
 if exists(select 1 from public.cooking_logs where inventory_changes<>'[]'::jsonb) then raise exception 'no-consumption audit default failed'; end if;


 perform public.menu_dish_save_v2(h,gen_random_uuid(),d.id,d.version,d.name,d.ingredient_defaults,'',d.tag_ids);
 perform public.menu_tag_write(h,gen_random_uuid(),'delete',tag,1);
 if (select version from public.dishes where id=d.id)<>5 or (select tag_ids from public.dishes where id=d.id)<>array[second_tag] then raise exception 'tag removal failed'; end if;
 item:=public.inventory_write(p_action=>'add',p_name=>'鸡蛋',p_quantity=>5,p_unit=>'个',p_request=>gen_random_uuid());
 select jsonb_build_array(jsonb_build_object('action','consume','id',i.id,'version',i.version,'name',i.name,'unit',i.unit,'expires_on',i.expires_on,'before',i.quantity,'after',3)) into changes from public.inventory_items i where id=item;
 r:=public.menu_apply_v2(h,req,'cook','[{"name":"早餐","ingredients":[],"ingredient_defaults":[],"notes":"","tag_ids":[],"save_to_library":false}]',date '2026-01-01',p_inventory_changes=>changes);
 if (select quantity from public.inventory_items where id=item)<>3 then raise exception 'consume failed'; end if;
 if (select inventory_changes from public.cooking_logs where id=(r->>'log_id')::uuid) is distinct from changes then raise exception 'inventory audit snapshot failed'; end if;
 select count(*) into logs from public.cooking_logs;
 perform public.menu_apply_v2(h,req,'cook','[{"name":"早餐","ingredients":[],"ingredient_defaults":[],"notes":"","tag_ids":[],"save_to_library":false}]',date '2026-01-01',p_inventory_changes=>changes);
 if (select count(*) from public.cooking_logs)<>logs or (select quantity from public.inventory_items where id=item)<>3 then raise exception 'cook retry repeated effects'; end if;
 begin
  perform public.menu_apply_v2(h,req,'cook','[]',date '2026-01-01');
  raise exception 'changed retry accepted';
 exception when invalid_parameter_value then null; end;
 begin
  insert into public.menu_tags(household_id,name) values(h,'直接写入');
  raise exception 'direct tag write accepted';
 exception when insufficient_privilege then null; end;

 begin
  perform public.menu_apply_v2(h,gen_random_uuid(),'cook','[{"name":"应回滚","ingredients":[],"ingredient_defaults":[],"notes":"","tag_ids":[],"save_to_library":true}]',date '2026-01-01',p_inventory_changes=>changes);
  raise exception 'stale inventory accepted';
 exception when sqlstate 'P1001' then null; end;
 if exists(select 1 from public.dishes where name='应回滚') then raise exception 'atomic rollback failed'; end if;
 select jsonb_build_array(jsonb_build_object('action','delete','id',i.id,'version',i.version,'name',i.name,'unit',i.unit,'expires_on',i.expires_on,'before',i.quantity,'after',null)) into changes from public.inventory_items i where id=item;
 perform public.menu_apply_v2(h,gen_random_uuid(),'cook','[{"name":"吃完了","ingredients":[],"ingredient_defaults":[],"notes":"","tag_ids":[],"save_to_library":false}]',date '2026-01-01',p_inventory_changes=>changes);
 if exists(select 1 from public.inventory_items where id=item) then raise exception 'depletion delete failed'; end if;

 begin
  perform public.menu_apply_v2(h,gen_random_uuid(),'record','[]',p_inventory_changes=>changes);
  raise exception 'record inventory accepted';
 exception when invalid_parameter_value then null; end;
 begin
  perform public.menu_apply_v2(h,gen_random_uuid(),'cook','[]',date '2026-01-01',p_inventory_changes=>'[{"action":"add"}]');
  raise exception 'cook addition accepted';
 exception when invalid_parameter_value then null; end;
 begin
  perform public.menu_apply_v2(gen_random_uuid(),gen_random_uuid(),'record','[]');
  raise exception 'wrong household accepted';
 exception when insufficient_privilege then null; end;
 begin
  perform public.menu_dish_save_v2(h,gen_random_uuid(),d.id,1,d.name,d.ingredient_defaults,'','{}');
  raise exception 'stale recipe accepted';
 exception when sqlstate 'P1001' then null; end;
end $$;
rollback;
