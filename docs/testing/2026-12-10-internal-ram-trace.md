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

## 诊断版已烧录与实测归因

用户明确授权“开始烧录诊断版，采集分配追踪数据”。UART1 CH343串口成功识别ESP32-S3 rev0.2/8MB PSRAM/16MB Flash，仅写0x10000应用，2724640字节；esptool返回Hash of data verified，随后通过串口复位开始采集。固件SHA256为上表诊断版值。30MHz/双缓冲/分区保持。

证据为evidence/2026-12-10-alloc-startup.log与2026-12-10-alloc-detail.log，均只保存经过筛选的分配PC、内存数字和静态同步状态，不保存业务内容或凭据。第一段120秒，第二段75秒；两段各观察1个启动标记、0条Guru Meditation标记，不代表长时间无重启或耐久验收。第二次打开串口后也捕获启动，不能声称两段为连续不复位运行。

### 可归因样本

| 场景/调用位置 | 内部累计申请字节 | 次数 | 解释 |
|---|---:|---:|---|
| UI窗口 get_buffer_malloc | 94208 | 23 | SPI Flash读数据临时内部缓冲，每次4096，不是常驻94KB |
| UI窗口 lv_realloc_core | 11681 | 438 | 直接定位LVGL，平均约26.7B，小额请求密集 |
| UI窗口 malloc | 6331 | 285 | 回溯到newlib，不能全部归到LVGL |
| Wi-Fi窗口 pvPortMalloc | 17400 | 25 | RTOS内部申请，四层PC不足以再细分到具体任务 |
| Wi-Fi窗口 esp_coex_common_malloc_internal_wrapper | 9152 | 9 | 共存库显式内部申请，不因开启普通网络PSRAM选项就自动迁移 |
| 第一次详情 lv_realloc_core | 8052 | 335 | 与界面呈现并发的全局窗口 |
| 第二次详情 lv_realloc_core | 4726 | 199 | 同上，不是新增永久占用 |

所有4个窗口dropped=0且ungrouped=0；UI窗口约898条记录，详情1173/1033条。用本次诊断ELF解析PC：0x42043576为lv_realloc_core，0x40392a09为SPI Flash get_buffer_malloc，0x403854f5为pvPortMalloc，0x4037e249为coex内部申请；源码行分别为lv_mem_core_clib.c:69、spi_flash_os_func_app.c:369、heap_idf.c:55、esp_coex_adapter.c:129。必须使用同一ELF解析，不复用地址到后续版本。

### 余量与详情结果

- 首段：Wi-Fi窗口internal_before55831→after25415；UI窗口25415→15215。第二段UI after15251，因并发时序略不同。差值是全系统净变化，不是单个模块所有权。
- 两次详情accepted=1、HTTP200，elapsed3535ms/3508ms。用户回复已操作，日志确认两次详情实际接受成功。
- 第一次详情internal_before11551、after11791；第二次10907→13667。全程内部最低3696字节（约3.6KiB），最大连续空闲块在采样点为7680字节。诊断有自身开销，不能把最低值直接当正常固件同场景结果。
- PSRAM最低1637700字节（约1.56MiB），详情请求后约1813KB十进制；记录区42496字节包含其中，不能当优化占用。

### 选定第一项实验（尚未实施）

优先调整**LVGL小额堆分配策略，使普通对象/短文本优先PSRAM**；只改LVGL分配入口，不改系统malloc全局阈值，不同时改变Wi-Fi缓冲、任务栈或RGB DMA。现配置LVGL clib malloc，普通malloc阈值64B优先内部；真实lv_realloc_core的438/335/199次请求与该机制吻合，是比直接改变网络/显示更明确的单变量候选。

收益不作保证：11681字节是累计请求，不能承诺释放11.7KB；6331字节通用malloc暂不能归属LVGL；Flash94208累计值不能算可迁移空间。通用LVGL allocator还可能影响软件绘图/缓存，实施时应检查这些路径，显式硬件DMA缓冲仍保持原有能力分配。

下一轮应关闭诊断，用同样首页/菜单/两次未缓存详情/轮播场景，对比internal free/largest/min和PSRAM free/largest、详情显示完整性及切页/轮播稳定性；一次只验证这一项。诊断版目前仍在屏幕上，未擅自实施或烧录优化版。

状态更新：implemented、compiled、flashed；分配采样和两次HTTP成功为device-tested证据。整体诊断固件非产品验收，长期稳定与优化收益仍未验证。
