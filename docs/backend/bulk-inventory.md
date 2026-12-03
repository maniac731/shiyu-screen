# 手机批量文字录入

代码已实现，未部署、未调用真实 DeepSeek。原有单条录入保留。手机登录并加入厨房后可输入最多 2000 字，AI 整理最多 20 行，经人工修改、删除、补填，再点击确认整批新增。

整理会将用户输入的食材文字及服务端北京时间发给 DeepSeek；不发送现有库存、用户 ID、厨房 ID、密钥或照片给模型。模型不持有工具与写入权限。数量、单位、日期不明确时留空，数量和单位必须人工补齐；日期可留空。AI 可能理解错误，确认前须核对。超过 20 行请分批输入。每账号每分钟 3 次、每天北京时间 30 次，失败的上游请求也计次数。

## 用户自行部署顺序

1. 在 Supabase 项目 Dashboard → SQL Editor 执行 `supabase/migrations/20261203000100_inventory_bulk.sql` 全文（此前厨房/库存/到期日迁移必须已部署）。只执行这一份新迁移，不要重新执行旧迁移或测试 SQL。迁移不改分区、不清空库存。
2. Dashboard → Edge Functions → Secrets 新增 `DEEPSEEK_API_KEY`（仅服务端）；可选 `DEEPSEEK_MODEL=deepseek-flash`、`WEB_ORIGIN=https://kitchen.maniac3221225477.sbs`。本地预览时 WEB_ORIGIN 需精确匹配网页来源。不要填写到网页 `.env`、Git 或日志。Supabase 自动提供 `SUPABASE_URL`、`SUPABASE_SERVICE_ROLE_KEY`。
3. Dashboard → Edge Functions 新建 `inventory-parse`，将 `supabase/deploy/inventory-parse.ts` 全文粘贴到编辑器的 `index.ts` 中部署。该单文件版已内联校验模块，不需要另传rules.mjs；源码更新后运行 `node supabase/scripts/bundle-inventory-parse.mjs` 重新生成，避免手工维护两套逻辑。关闭平台旧式 JWT 校验（代码自行 `auth.getUser` 验证登录，并通过限流 RPC 核对当前厨房）。CLI 等效命令为 `supabase functions deploy inventory-parse --no-verify-jwt --project-ref lkewydexsjjntydpbzri`。不要部署到其他项目。
4. SQL 和 Edge 都成功后，再发布网页；若用 Git 触发网页部署，应此时才 push。本次没有执行 push 或云端部署。先用测试账号核对整理、补填、删除、确认、库存刷新，再在屏幕观察原有库存同步。

浏览器只保留 publishable key；管理员 key 与 DeepSeek key 均留 Edge。Edge 请求最多 10KB、上游响应最多 48KB、模型 JSON 最多 16KB，25 秒中断上游请求，不记录原文。非允许 Origin 拒绝。鉴权、成员资格由服务端检查，RLS 和原库存权限继续生效。

## 保存与重试

批量 RPC `inventory_add_batch(p_household,p_request,p_items)`：明确核对当前厨房，整批最多 20 行、16KB，复用原单条库存的校验与合并逻辑。任一行失败整批回滚。UUID 与整批内容、账号、厨房绑定；同一 UUID 同一内容重试只返回原结果，修改内容或跨厨房重放拒绝。

保存期间锁输入与删除。若网络异常导致结果未知，当前清单继续锁定，只能重试同笔 UUID；数据库明确校验错误可修正后提交。成功后清空清单，避免再次点确认重复添加。重试标识仅保存在当前页面内存，不支持刷新、关页、切换厨房后的恢复：结果未知时不要刷新或另录，先重试至明确成功或失败；若已经离开页面，先核对库存再决定是否补录。

## 回退

保留旧单条入口。需要关闭整理时可先移除网页批量入口或停用该 Edge；不要删除库存表。新增迁移不修改固件同步协议。验证记录见 `docs/testing/2026-12-03-bulk-inventory.md`；本地 SQL 测试必须仅在一次性数据库运行。
