# 内部RAM分配归因：诊断版待烧录（2026-12-10）

目标路线shiyu_idf。用户明确要求先分配追踪、再选一项优化，编译通知、不要烧录。本轮只准备追踪，未做资源迁移；先取得真机证据才能选具体优化，不能将编译视为追踪完成。

## 已实现与范围

- 正式sdkconfig仍关闭heap hooks。`scripts/prepare_memory_trace.py`从它复制出忽略目录build-memory-trace/sdkconfig，唯一差异是CONFIG_HEAP_USE_HOOKS=y。
- main/memory_trace.c在诊断开关下提供alloc/free hooks；2048条内部RAM分配记录与64组归因表均存PSRAM，约42496字节（41.5KiB）。初始化失败则继续原应用，不强制启动失败。
- hook明确排除ISR、NULL与PSRAM地址；不分配、不打印、使用原子active快速判断和短临界段。分配最多记录四层ESP-IDF回溯PC，释放仅计事件数。追踪满后增加dropped，不越界；分组满后增加ungrouped字节。
- Wi-Fi初始化窗口、常驻UI创建窗口、菜单详情请求窗口是全局时间窗口，包含同时运行的其他任务；不宣称只属于标签所示模块。显示panel/LVGL adapter启动早于追踪，不包括它们的初始分配。
- 窗口结束先关闭钩子、立即读取真实heap free/min，再在窗口外汇总前12个调用栈。日志不含缓冲内容、网络凭据、照片或菜名。
- allocated_bytes是累计申请量，包含realloc，不是驻留量或峰值。SDK realloc和跨核free事件顺序不足以精确重建生存期，故不输出估算live/peak。实际internal_before/after及global_internal_min来自heap_caps；min为启动以来低水位，不是窗口专属低水位。
- 禁用SDK standalone：本机实现对PSRAM记录区ISR保护存在文档/实现差异，ALL模式地址复用释放归因也有局限。使用有限task-only钩子避免依赖这些假设。

## 编译证据

两版均ESP-IDF v5.5.6构建成功：

| 产物 | 字节 | SHA256 |
|---|---:|---|
| build-memory-trace/shiyu_idf.bin（下一次诊断烧录目标） | 2724640 | f4a343904bfca08bae64d7e1f33f5b88f09d3cf59aa93cbcbb9e4bbb0d637e2e |
| build/shiyu_idf.bin（关闭追踪的正常版） | 2722912 | 9cd62d2950779c8674970a1d70817cdbc47851e8daaa8919ccccc3afb800a5eb |

诊断相对同源码正常版：IRAM .text +528字节，DRAM .data +16、.bss +32，另有段对齐影响；不将.dram0.dummy别名重复计算。PSRAM记录区为运行时分配，上述静态差值不包含它。

保留30MHz、DOUBLE_PARTIAL双framebuffer、20行bounce、50行partial、120MHz PSRAM、16MB Flash及原分区，相关文件无修改。字库保持已修复版本；已有未提交shiyu_font_24.c未纳入。

implemented / compiled：是。flashed / device-tested / accepted：否。未连接串口、未烧录，未声称已有实际分配栈数据或优化收益。

## 复现与测试

在固件目录运行：

```sh
python3 scripts/prepare_memory_trace.py
idf.py -B build-memory-trace -D SDKCONFIG="$PWD/build-memory-trace/sdkconfig" build
```

`python3 tests/test_memory_trace.py`主机编译真实C模块，验证ISR/PSRAM排除、记录容量与丢弃计数、帧记录、窗口所有权和复位；菜单、库存与字体回归均通过。只读QA检查了ISR保护、原子状态和统计口径；实际回溯/实时开销仍需真机验证。

## 授权烧录后计划

1. 明确使用诊断bin而非正常build产物，仅写应用区，读取alloc_trace与Memory统计，保留对应诊断ELF。
2. 收集启动Wi-Fi/UI窗口，随后联网打开两三道未缓存菜，观察轮播/切页。诊断有额外分配和时序开销，不将它当产品性能验收。
3. 对`pc[n]`用诊断ELF与xtensa-esp-elf-addr2line解析（地址原值传入，不使用其他版本ELF）。若dropped或ungrouped非零，注明不完整，不宣称前12组是全局最大占用。
4. 按调用位置、调用次数与真实free/min变化交叉选一项优化：优先考虑LVGL短文本/小对象或网络可迁移分配。尚未决定具体开关，不同时改变两项。
5. 选中后关闭追踪、正常构建，和正常版对比运行内存/最大连续块、联网与显示。保留30MHz与双缓冲，不以缩减显示中转缓冲换取表面余量。

回退产物：上一版已验证详情加载bin已备份在/private/tmp/shiyu-detail-loading-before-trace.bin，SHA256 1b9460dc3208cd544dd7a65f1bb4df52a6e44006f807923d16ed9faf09b67ae5；正式回退仍需核对文件实际校验值。
