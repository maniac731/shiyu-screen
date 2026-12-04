# 屏幕真实菜单同步（2026-12-04）

目标：`firmware/shiyu_idf` 展示家庭真实拿手菜，主页左推荐/右临期，菜单与库存详情原位弹窗。用户允许必要的设备接口改动；网页业务与写入模型保持。状态：implemented、compiled及本地静态QA完成；用户已在首版真机确认真实菜名与弹窗，设备菜单链路已通；颜色与完整异常矩阵仍未验收。构建和真机门禁见 docs/testing/2026-12-04-home-menu-modal.md。

## 设备协议

沿用 `device-api` 的 X-Device-Id / X-Device-Secret，新增两种 action，不把 service-role key 或用户登录交给屏幕。

- `menu`：请求 `known_revision`（可空）。响应 `{schema:1,state:'menu'|'unchanged',household_id,revision,inventory_revision,generated_on,items,recommendations}`。未变化时省略items/recommendations，不能清空缓存。
- `menu_detail`：请求 `recipe_id`。响应 `{schema:1,state:'menu_detail',household_id,revision,inventory_revision,generated_on,dish}`。缺失/归档/其他家庭菜返回404，设备无效/已撤销/未绑定返回403。

摘要最多200个 `{id,name,ingredient_count,available_count,expiring_count}`；推荐最多2个完整菜品，点其他菜再按需读取，不一次把200份配方装入屏幕。

完整菜品 `{id,name,version,notes,ingredients:[{name,quantity:number|null,unit:string|null,available:boolean,expiring:boolean}]}`；每菜最多30种原料。菜单响应严格小于128KiB，单菜小于24KiB。名字按现有上限60字/180UTF8字节；食材40字/120字节；单位最多10个Unicode字符（最坏40字节），备注最多500字符（最坏2000字节）。

## 匹配规则

- 只使用当前绑定家庭的未收起菜品，原料来自用户已保存配方，不生成菜，不猜名称别名或包装换算。
- 原料名lower/trim准确匹配；可用库存必须数量大于0，未过填写到期日；没有到期日可匹配。
- 配方明确单位时要求单位一致，数量和单位都明确时要求有效批次数量合计够用。缺少单位时不做跨量纲推算；界面不宣称份量充足。
- 临期为北京时间今天至未来3天，含当天。过期库存不参与推荐，仍在库存提示过期。
- 只推荐原料非空、原料全部匹配的菜；优先匹配更多临期原料，同分按菜名/ID稳定排序，最多两道。不足时展示空态，不使用演示菜补位。
- 服务端在同一MVCC快照读取菜单和库存。菜单revision包含全部活动菜、库存和北京时间日期；inventory_revision与现有device_inventory完全一致，便于屏幕识别“推荐与库存不在同一版本”。

## 资源边界与更新

复用现有串行cloud worker和PSRAM JSON hooks。菜单模型预留200条摘要、两个推荐详情、一个最近详情；不增加网络线程、不更改显示帧缓冲。点菜只提交有序详情请求，回调不执行HTTP/Flash；旧请求不得覆盖新选择。Flash缓存带设备/家庭/revision，换绑或撤销隐藏旧家庭信息；断网可以查看已缓存内容，未缓存详情明确提示联网。

沿用30MHz、DOUBLE_PARTIAL两帧、20行bounce、120MHz OPI PSRAM、16MiB Flash及当前分区。模型结构大小与网络高峰实测分别记录，不能把编译通过当作峰值内存或显示稳定已通过。

## 部署

固件编译完成后，用户在SQL Editor执行 `supabase/migrations/20261204000100_device_menu.sql`；已有device-api替换为 `supabase/deploy/device-api.ts` 后部署，保持原网关Verify JWT关闭，设备凭据在函数内独立校验。旧inventory/album/pairing接口保持兼容。

部署单文件由 `node supabase/scripts/bundle-device-api.mjs` 生成，不手改。部署不触及家庭库存、配方或照片内容，迁移仅新增只读RPC/helper。烧录须另等用户“开始烧录”。

明确42501权限错误才返回403；RPC缺失、SQL超时等临时错误返回503，不导致设备永久停止同步。普通离线缓存保留，明确撤权/解绑通过持久失效标记阻止离线重启恢复；本轮未清理照片缓存。
