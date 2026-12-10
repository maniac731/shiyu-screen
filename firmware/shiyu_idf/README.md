# 食愈屏幕 · ESP-IDF 固件

当前目标：Waveshare ESP32-S3-Touch-LCD-7B，ESP-IDF v5.5.6，LVGL 9。

首页左侧显示真实家庭菜单中食材齐备的两道推荐及最多三个原始食材名；右侧显示已过期或三天内到期的库存。没有数据时显示真实空状态。菜单、库存和设置使用独立全页；菜品及库存批次共用原位详情弹窗，关闭回到原页面与页码，空闲超时返回照片。

菜单最多 200 条摘要，推荐完整详情两条及最近查看详情一条，每道菜最多 30 项食材。网络与缓存读写在既有单 worker 中执行；UI 仅提交详情请求并读取模型。菜单响应上限 128 KiB，详情上限 24 KiB。菜单快照约 69,920 B，保存在 FATFS 双槽，绑定身份或权限失效时隐藏。库存版本不同或离线时明确标为上次推荐。

已确认显示基线保持：30 MHz、DOUBLE_PARTIAL、双 framebuffer、20 行 bounce buffer、50 行 partial draw buffer、120 MHz OPI PSRAM。Flash 大小、分区、照片缓存与既有无线网络设置保持当前配置。正文使用覆盖完整 GB2312 汉字的非压缩 2 bpp CJK24 字库；CMake 保留字体格式守卫。

构建：在已激活 ESP-IDF v5.5.6 的终端进入本目录运行 `idf.py build`。主机回归：`python3 tests/test_inventory_model.py` 与 `python3 tests/test_menu_model.py`（后者读取 `IDF_PATH` 下的 cJSON 源码）。

编译、烧录、真机测试和用户验收分别记录。每次烧录须等待用户明确说“开始烧录”，并再次核对目标板、串口、固件路线、Flash 大小、分区和 PSRAM；本次实现本身不授权烧录。不得整片擦除或修改照片分区。

字库复现与真机门禁见 [2026-12-09 字体记录](../../docs/testing/2026-12-09-font-coverage.md)，专项检查：`python3 tests/test_font_coverage.py`。

菜品详情优先请求、20秒等待上限与内存观测见 [2026-12-10 测试门禁](../../docs/testing/2026-12-10-menu-detail-loading.md)。编译完成不代表真机内存余量已测量。

内部RAM分配诊断使用独立配置/产物，见 [追踪说明](../../docs/testing/2026-12-10-internal-ram-trace.md)。正常构建不启用分配钩子；诊断编译完成后仍需单独授权烧录，取得数据后再选单项优化。

LVGL小额请求（1–64字节）改为优先PSRAM，大请求沿用libc；单项实验与待烧录比较门禁见 [2026-12-10 小额分配优化](../../docs/testing/2026-12-10-lvgl-small-allocation.md)。普通构建关闭分配追踪；已完成首轮真机对比，同名启动节点内部余量约增加11.9KiB、最大连续块7.5→19KiB，用户短时显示/详情/轮播验收通过，长期耐久仍未验证。
