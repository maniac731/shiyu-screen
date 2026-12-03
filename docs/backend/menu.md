# 菜单与做饭历史

## 当前状态

本地实现与全量迁移 / SQL 回归测试通过；尚未部署远端，未做真实 Supabase 联调或用户验收。此模块不修改库存，不提供做法、图片或 AI 推荐。

## 读接口

`dishes` 和 `cooking_logs` 只向 authenticated 开放 SELECT，RLS 限制为当前家庭。写操作必须调用 RPC。家庭成员对内容具有相同权限。

- `dishes`：`id, household_id, name, name_key, ingredients text[], notes, version, archived, updated_at`。
- `cooking_logs`：`id, household_id, cooked_on date, dishes jsonb, notes, version, created_at`。
- 日志 `dishes` 为有序快照数组，每项固定为 `{id, name, ingredients, notes}`。修改、归档、恢复菜品不会改写快照。同一菜可以在不同记录重复出现；一次记录内不允许重复选择。
- 历史按 `cooked_on desc, created_at desc, id desc` 分页，避免默认 API 行数上限截断。当前记录只支持新增和明确删除，不支持静默改写。
- `menu_dish_stats(p_household uuid)` 返回 `dish_id uuid, cooked_count bigint, last_cooked date`，服务端按全部未删除历史的快照 ID 汇总。没有历史的菜由界面显示 0 次；不要用当前历史页统计全部次数。归档、更名不改变统计归属。

## 写接口

参数按名称传递，均返回目标 UUID。

```text
menu_dish_write(
 p_household uuid, p_action text,
 p_id uuid = null, p_version bigint = null,
 p_name text = null, p_ingredients text[] = null,
 p_notes text = null, p_request uuid = null
)

menu_log_write(
 p_household uuid, p_action text,
 p_dishes uuid[] = null, p_cooked_on date = null,
 p_notes text = null, p_request uuid = null,
 p_id uuid = null, p_version bigint = null
)
```

菜品动作：

- `add`：传菜名、食材、可选备注；服务端生成 ID，version 初始为 1。
- `update`：传 `p_id, p_version` 和完整菜名、食材、备注。版本不一致拒绝覆盖。
- `archive / restore`：传 `p_id, p_version`，改变归档状态并递增版本，不物理删除菜品。

做饭动作：

- `add`：传 1–20 个不同、未归档的菜品 ID 与做饭日期，可附备注。服务端在同一事务读取这些菜的当前值并保存完整快照；任一菜不可用则整次失败。
- `delete`：传 `p_id, p_version` 明确删除历史记录。其统计随之更新；菜库不受影响。

所有写动作都必须传 UUID `p_request`。一次提交生成一个 UUID，网络重试保留原 UUID 和所有原参数；成功后发起新操作才更换。服务端按用户和请求 UUID 保存原始参数与返回 ID；同 UUID / 同参数重试返回原结果，同 UUID 改参数拒绝。幂等记录独立于业务行，即使日志后来被删除，重试原新增也不会复活它。dish / log 共用请求命名空间。

`p_household` 必须等于服务器从 `auth.uid()` 找到的当前家庭，传空或其他家庭一律拒绝。前端保留提交时家庭 ID，可避免切换厨房后把旧表单写进新厨房。写操作持有成员与家庭行锁，再取用户请求锁和家庭菜单锁，防止切换厨房、并发新增、编辑和快照相互穿插。统计 RPC 也校验并锁定当前成员关系。

## 约束与错误

- 每个家庭最多 200 道菜，含归档；最多 5000 条做饭记录。
- 菜名 trim 后 1–60 字符 / 最多 180 字节；同家庭 `lower(trim(name))` 唯一，含归档菜。重复名应提示使用或恢复已有菜。
- 食材必填 1–30 项，每项 trim 后 1–40 字符 / 最多 120 字节，不接受控制字符或空项。
- 菜品备注和做饭备注各最多 500 字符。
- 日期范围 `1900-01-01` 到 `2100-12-31`，不接受无限日期或北京时间的未来日期。前端默认今天。
- `42501`：登录 / 家庭权限不足；`P1001`：菜品或日志已变化，刷新再确认；`P1003`：数量上限；`22023`：无效参数或请求 UUID 被用于不同参数；`23505`：重复菜名。

`household_is_empty` 保留既有成员、照片、Storage、设备、库存和旧 inventory 表保护，并新增菜品（含归档）与做饭历史检查。不能因为照片或库存为空就删除仍有菜单内容的旧厨房。

## 验证与回退

`supabase/tests/menu.sql` 验证家庭隔离、成员平权、禁止直写、同名归档恢复、版本冲突、快照不变、多菜原子提交、历史删除、幂等重试、统计、数量限制和厨房删除保护。全量执行沿用 `/private/tmp/shiyu-db-check/check.mjs` 的 PGlite harness；旧测试 FK 异常按 harness 既有方式兼容。

当前迁移独立新增表 / RPC，并替换空厨房判定；未修改固件或库存路径。远端部署前备份；若需要卸载，必须先处理菜单数据并恢复上一版空厨房函数，不能直接丢表而保留函数依赖。此版本没有远端回退动作或数据删除授权。
