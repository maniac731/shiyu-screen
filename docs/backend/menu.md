# 菜单与做饭记录

## 当前状态（2026-12-04）

003/004 和 menu-text-v2 的部署已由用户报告完成；对应网页已推送 f9aac21（当时未确认线上发布完成）。本轮统一厨房入口005 + kitchen-ledger-v1 已本地 implemented / web compiled；用户报告005和函数部署完成，网页待发布及人工验收；硬件不变。

## 统一厨房入口（当前待发布）

库存页只有一个文字入口，支持混合买入、做饭、使用、丢弃、用完和删除。菜单页仅保留拿手菜、默认用量、标签管理与历史，移除重复录入框。网页版识别到新菜后，随整次确认自动收录拿手菜，无单独勾选。“仅记录”开关保留在统一入口，仅收录菜品；混有库存动作时必须关闭开关或在预览明确移除该动作，不能静默忽略。

- 菜中明确的原料用量只放菜项，替代已存默认值，不再生成重复库存动作。
- 独立食用/丢弃在 items 中默认与做饭消耗相加。明确“总共用了”的项才有 covers_recipe=true，替代同名菜谱建议；预览标明，并可在“修改此项”核对总量开关。add/discard 不允许标成总量。
- 当次买入后可当次扣减；原文明确说的菜品用量会默认勾选，不要求食材事先存在旧库存。不足或单位不符会阻止确认，不猜换算。
- 纯库存输入不生成做饭历史。所有库存净变化和菜库/做饭记录在一个事务内保存；取消零写入，未知结果使用冻结参数与同 UUID 重试。
- 统一整理后预览回到列表顶部；录入区域不随下方滚动。可见高度根据实际页面区域计算，窄屏无横向溢出。

`menu-parse` 新增请求/响应 protocol kitchen-ledger-v1，仍接受旧 menu-text-v2，先更新函数不会破坏旧网页。响应 `{protocol,cooked_on,dishes,items,notes}`，items每项 `{action,name,quantity,unit,expires_on,covers_recipe:false}`，dishes沿用v2结构。最多20项（菜+独立库存动作总数），不发送库存或菜库给模型。

`kitchen_apply_v1(p_household,p_request,p_mode,p_dishes,p_cooked_on=null,p_notes='',p_inventory_changes=[])` 返回 `{log_id,dish_ids,inventory_ids}`。使用独立私有请求journal，校验成员/家庭与冻结参数；调用旧menu与库存RPC组成同事务。做饭历史 inventory_changes 保存本次全量净变化，可能包括采购增加，展示为“本次库存变动”。005不修改已部署004，也不要求重跑旧迁移。

本轮部署：SQL Editor **仅执行** `supabase/migrations/20261203000500_kitchen_ledger.sql`；然后已有 menu-parse 函数替换为最新 `supabase/deploy/menu-parse.ts`，部署并保持 Verify JWT 关闭。用户回报完成后再发布网页。

本地验证：37 Node测试；13迁移/12 SQL套件；TypeScript/Vite构建；组件模拟覆盖一个输入、混合净变动、独立丢弃、仅记录混合动作拦截、纯库存无菜、取消、冻结重试及本次买入后消耗。QA发现并修复“新买食材未扣”和“独立食用误当总量覆盖”两项。真实模型语义、远端数据与人工验收仍待验证。


## v2 菜库与记录基础

- 一个文字输入框，默认记录做饭。整理只发送原文，不发送家庭菜库或库存。先显示确认草稿，确认前无写入。
- 固定“仅记录”开关：只收录菜品，不生成做饭记录、不扣库存。加入菜库即解锁拿手菜。
- 家庭自定义标签支持多选、新建、改名、删除。标签只分类和筛选，不决定记账模式。最多30个，每个20字；删除标签保留菜品。
- 普通做饭按准确菜名匹配已保存的菜，读取默认原料用量；本次数量支持加减和直接输入。缺少数量、单位或匹配库存时默认不扣，用户可补全后勾选。单位不自动换算，库存不足阻止确认。
- 网页版的新菜在确认整次记账后自动收录，不再显示收录勾选框；App阶段再设计弹窗询问。已有菜按ID引用，不重复创建。未知原料不由模型猜测。没有默认用量时允许确认只记做饭、不扣库存。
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

## 旧 v2 部署记录（已完成，勿重复执行）

1. Supabase SQL Editor 执行 `supabase/migrations/20261203000400_menu_text.sql` 完整内容。前提：003已执行；004尚未执行，勿反复运行非幂等迁移。此文件已替换未部署的v1草案，不需要旧的 menu_text_apply。
2. Edge Functions 的 `menu-parse`（没有则创建）使用 `supabase/deploy/menu-parse.ts` 完整内容，Deploy。Verify JWT 保持关闭；沿用已有 DEEPSEEK_API_KEY，不放入网页。
3. 回报完成后推送网页，等待 Cloudflare 构建成功，再刷新手机验收。

生成单文件：`node supabase/scripts/bundle-menu-parse.mjs`。不要手改生成文件。

## 本地证据与未验证项

12个迁移和11个SQL测试文件通过；29个Node测试通过；TypeScript/Vite build、diff检查通过。组件模拟验证 record隔离、cook默认用量/调整快照、不覆盖菜谱、取消零写入、新菜收录选择。浏览器模拟数据验证360/390px无横向溢出。未调用真实模型、未做远端权限/数据联调、未用户验收。
