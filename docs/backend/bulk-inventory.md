# 手机文字库存记账

原有 AI 新增入口已经用户线上验证可用。本次扩展为新增、按数量吃掉/用掉、按数量丢弃、清空和删除记录；本次扩展仅本地实现和验证，尚未部署或真机验收。原有单条录入与编辑保留。手机登录并加入厨房后可输入最多 2000 字，AI 整理最多 20 条意图；先核对意图，再生成逐批变更预览，确认后整批应用。

整理会将用户输入的食材文字及服务端北京时间发给 DeepSeek；不发送现有库存、用户 ID、厨房 ID、密钥或照片给模型。模型不持有工具与写入权限。数量、单位、日期不明确时留空，新增与扣减的数量和单位必须人工补齐；日期可留空。AI 可能理解错误，确认前须核对。超过 20 行请分批输入。每账号每分钟 3 次、每天北京时间 30 次，失败的上游请求也计次数。

## 用户自行部署顺序

1. 在 Supabase 项目 Dashboard → SQL Editor 执行 `supabase/migrations/20261203000100_inventory_bulk.sql` 全文（此前厨房/库存/到期日迁移必须已部署）。若 bulk 已部署，不要重复执行；随后执行新迁移 `supabase/migrations/20261203000200_inventory_ledger.sql`。不要重新执行旧迁移或测试 SQL。迁移不改分区、不清空库存。
2. Dashboard → Edge Functions → Secrets 新增 `DEEPSEEK_API_KEY`（仅服务端）；可选 `DEEPSEEK_MODEL=deepseek-flash`、`WEB_ORIGIN=https://kitchen.maniac3221225477.sbs`。本地预览时 WEB_ORIGIN 需精确匹配网页来源。不要填写到网页 `.env`、Git 或日志。Supabase 自动提供 `SUPABASE_URL`、`SUPABASE_SERVICE_ROLE_KEY`。
3. Dashboard → Edge Functions 新建 `inventory-parse`，将 `supabase/deploy/inventory-parse.ts` 全文粘贴到编辑器的 `index.ts` 中部署。该单文件版已内联校验模块，不需要另传rules.mjs；源码更新后运行 `node supabase/scripts/bundle-inventory-parse.mjs` 重新生成，避免手工维护两套逻辑。关闭平台旧式 JWT 校验（代码自行 `auth.getUser` 验证登录，并通过限流 RPC 核对当前厨房）。CLI 等效命令为 `supabase functions deploy inventory-parse --no-verify-jwt --project-ref lkewydexsjjntydpbzri`。不要部署到其他项目。
4. 严格按 SQL → Edge → 网页的顺序发布。新网页和 Edge 必须同时使用 `inventory-ledger-v2` 协议：缺少或不匹配时拒绝整理，提示刷新，防止旧网页忽略扣减动作而误新增。SQL 和 Edge 都成功后，再发布网页；若用 Git 触发网页部署，应此时才 push。本次没有执行 push 或云端部署。先用测试账号核对整理、补填、删除、确认、库存刷新，再在屏幕观察原有库存同步。

浏览器只保留 publishable key；管理员 key 与 DeepSeek key 均留 Edge。Edge 请求最多 10KB、上游响应最多 48KB、模型 JSON 最多 16KB，25 秒中断上游请求，不记录原文。非允许 Origin 拒绝。鉴权、成员资格由服务端检查，RLS 和原库存权限继续生效。

## 保存与重试

新记账 RPC `inventory_apply_changes(p_household,p_request,p_changes)`：服务端核对账号与当前厨房，接收最多 100 个具体批次、64KB 的预览操作。每项包含 action、批次 id/version、名称/单位/日期、before 和 after；新增还包含 quantity。服务器取得厨房锁后核对快照，版本或数量不符整批拒绝。新增复用原 `inventory_write`；任一操作失败整批回滚。服务端拒绝重复目标批次；前端先合并同批意图，只提交最终净变动。UUID 与完整内容、账号、厨房绑定，同笔重试返回原结果，改内容重放拒绝。旧 `inventory_add_batch` 保留供旧网页部署过渡。

纯前端规划器只匹配准确名称，不做模糊猜测或单位换算。扣减按到期日升序、无日期最后、同日期按 id 稳定排序，跨批扣减并展示每批 before → after；过期批次仍会计入并显示日期，数量不足拒绝。清空与删除均必须逐批主动勾选，多个批次不预选，“同名全部”也需要逐项明确勾选。规划器按原文顺序用千分位整数模拟临时库存，允许新增后消费、同批重复操作；“吃1个、扔1个”分别为 consume 和 discard，丢弃明确数量只扣该数量。每批只预览一条原始数量到最终数量的变动，并保留操作理由。最终为零时删除记录；新增后全部耗尽或净数量未变化时不提交写操作。先扣减再补货也保留原批次 id/version，不绕过乐观锁。手动单条编辑为零仍保留原行为。AI 不支持“还剩多少”式剩余量设定，该表达应改写为明确的新增/扣减/清空/删除意图。

保存期间锁输入与删除。若网络异常导致结果未知，当前清单继续锁定，只能重试同笔 UUID；数据库明确校验错误可修正后提交。成功后清空清单，避免再次点确认重复添加。重试标识仅保存在当前页面内存，不支持刷新、关页、切换厨房后的恢复：结果未知时不要刷新或另录，先重试至明确成功或失败；若已经离开页面，先核对库存再决定是否补录。

## 回退

保留旧单条入口。需要关闭整理时可先移除网页批量入口或停用该 Edge；不要删除库存表。新增迁移不修改固件同步协议。本轮记账验证记录见 `docs/testing/2026-12-03-inventory-ledger.md`，新增版历史记录见 `docs/testing/2026-12-03-bulk-inventory.md`；本地 SQL 测试必须仅在一次性数据库运行。本次净变动直接兼容现有 ledger RPC，不需要新增迁移；delete 的 after 为 JSON null，预览显示为 0 并标明删除。
