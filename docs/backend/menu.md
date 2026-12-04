# 菜单与做饭记录

## 当前状态（2026-12-04）

迁移 `20261203000300_menu.sql` 的菜库与历史已上线；本轮 `20261203000400_menu_text.sql`、menu-text-v2 函数及新版网页仅完成本地实现和测试，用户已报告完成 SQL 和 menu-parse 部署；网页准备发布，实际联调和人工验收待完成。硬件不变。

## 交互

- 一个文字输入框，默认记录做饭。整理只发送原文，不发送家庭菜库或库存。先显示确认草稿，确认前无写入。
- 固定“仅记录”开关：只收录菜品，不生成做饭记录、不扣库存。加入菜库即解锁拿手菜。
- 家庭自定义标签支持多选、新建、改名、删除。标签只分类和筛选，不决定记账模式。最多30个，每个20字；删除标签保留菜品。
- 普通做饭按准确菜名匹配已保存的菜，读取默认原料用量；本次数量支持加减和直接输入。缺少数量、单位或匹配库存时默认不扣，用户可补全后勾选。单位不自动换算，库存不足阻止确认。
- 新菜由用户选择是否同时收录；不收录也可保存本次做饭记录。未知原料不由模型猜测。没有默认用量时允许确认只记做饭、不扣库存。
- 做饭记录和库存变动在一个数据库事务内保存。按到期日优先消耗批次，最终净变化汇总展示。同一菜本次调整不覆盖菜库默认用量。
- 点拿手菜编辑默认食材/数量/单位和标签。收起菜品保留解锁及历史。历史显示实际库存消耗；删除历史不恢复已经发生的消耗。
- 库存页直接展示文字录入，下面单独滚动库存/预览；移除重复导航和单条添加入口。

## 数据与接口

`dishes` 保留旧 `ingredients text[]`，增加 `ingredient_defaults jsonb` 和 `tag_ids uuid[]`。结构化食材为 `{name,quantity:number|null,unit:string|null}`。旧食材转换为缺失数量/单位，禁止凭空补1。旧写接口通过触发器同步名称。

`menu_tags(id,household_id,name,version)` 按家庭 SELECT RLS，仅RPC可写。`cooking_logs` 保留完整菜品快照，增加 `inventory_changes jsonb` 实际净变更，旧日志默认空数组。未收录的新菜快照 `id:null`，不参与菜库做过次数统计。

```text
menu_apply_v2(p_household,p_request,p_mode,p_dishes,p_cooked_on=null,p_notes='',p_inventory_changes=[])
 -> {log_id:uuid|null,dish_ids:(uuid|null)[]}
menu_dish_save_v2(p_household,p_request,p_id,p_version,p_name,p_ingredient_defaults,p_notes,p_tag_ids)
 -> uuid
menu_tag_write(p_household,p_request,p_action,p_id=null,p_version=null,p_name=null)
 -> uuid
```

`p_mode` 为 record/cook。菜项：`{id,version,name,ingredients,ingredient_defaults,notes,save_to_library,tag_ids}`。已有菜必须带原版本；本次标签与现有标签合并，新增标签时递增菜品版本，默认菜谱不被本次用量覆盖。编辑默认菜谱使用独立保存接口。

record 服务端拒绝非空库存变动，且所有新菜必须选择收录。cook 仅允许经过库存接口校验的 consume/delete 净变动；库存变化与历史插入全部成功或全部回滚。旧 RPC 保持兼容。

写入始终验证 auth.uid() 当前厨房、成员和版本，锁定家庭菜单；v2 独立请求表保存冻结参数和JSON结果。同 UUID 同参数返回原结果，变更参数拒绝。网络结果不确定时网页锁定草稿，保留同一 UUID 重试。

家庭上限200道菜（含收起）、5000次做饭记录；输入2000字/20道菜、每菜30种原料。错误42501为权限、P1001版本冲突、P1003上限、22023参数、23505重名。`household_is_empty` 保留既有数据保护，新增标签保护。

## AI 协议

`menu-parse` 请求：`{protocol:'menu-text-v2',household_id,text}`。响应：`{protocol:'menu-text-v2',cooked_on:null|ISO,dishes:[{name,ingredients:string[],ingredient_defaults:[],notes}],notes}`。

只提取明确说出的菜名、食材和用量，不拆解菜名，不推测默认配方。家庭菜库在网页内匹配。未指定日期默认今天，预览可调整。用户仍需核对模型语义。

函数自行验证登录及厨房；网关 Verify JWT 关闭与既有 publishable key 兼容。仅后端使用 DEEPSEEK_API_KEY，deepseek-flash 非thinking JSON模式。与库存共用每用户每分钟3次/北京时间每天30次额度。固定 WEB_ORIGIN 与25秒超时、请求响应大小限制。

## 部署顺序（用户操作）

1. Supabase SQL Editor 执行 `supabase/migrations/20261203000400_menu_text.sql` 完整内容。前提：003已执行；004尚未执行，勿反复运行非幂等迁移。此文件已替换未部署的v1草案，不需要旧的 menu_text_apply。
2. Edge Functions 的 `menu-parse`（没有则创建）使用 `supabase/deploy/menu-parse.ts` 完整内容，Deploy。Verify JWT 保持关闭；沿用已有 DEEPSEEK_API_KEY，不放入网页。
3. 回报完成后推送网页，等待 Cloudflare 构建成功，再刷新手机验收。

生成单文件：`node supabase/scripts/bundle-menu-parse.mjs`。不要手改生成文件。

## 本地证据与未验证项

12个迁移和11个SQL测试文件通过；29个Node测试通过；TypeScript/Vite build、diff检查通过。组件模拟验证 record隔离、cook默认用量/调整快照、不覆盖菜谱、取消零写入、新菜收录选择。浏览器模拟数据验证360/390px无横向溢出。未调用真实模型、未做远端权限/数据联调、未用户验收。
