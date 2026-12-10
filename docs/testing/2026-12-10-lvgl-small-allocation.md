# 单项优化：LVGL小额分配优先PSRAM（2026-12-10）

目标shiyu_idf。用户授权优化LVGL小额分配，保留30MHz和双缓冲，编译通知，不烧录。本轮未访问串口。

## 唯一改动

在项目main/lvgl_memory.c实现LVGL custom内存后端，不修改managed_components。sdkconfig.defaults选择CONFIG_LV_USE_CUSTOM_MALLOC；本机构建sdkconfig同样选择此项。

- malloc/realloc的本次请求1–64字节：优先SPIRAM|8BIT，失败回退DEFAULT|INTERNAL，使用SDK prefer API，只有全部尝试失败才触发最终分配失败处理。
- 大于64字节：沿用libc malloc/realloc，不改变系统全局64字节阈值。
- realloc(ptr,0)只free一次并返回NULL；正尺寸失败保留旧指针与内容。缩小至64字节以内可能将已有内部对象迁往PSRAM，扩大后继续遵循原libc策略。
- free兼容两类堆。pool/monitor/test沿用先前CLIB“不支持池、无独立监控”的语义，不伪造空闲统计。
- 不改变Wi-Fi缓冲、网络任务、任务栈、显示DMA/adapter能力分配、照片/库存/菜单容量、字库或分区。通用LVGL分配也可能包含软件绘图/缓存的小对象，因此真机仍需验证显示和延迟，不能只按“文字”推定影响范围。

## 验证

- test_lvgl_memory.py在主机编译真实C实现，检查1–64与65边界、cap顺序、回退、resize内容保持、失败所有权、零尺寸与NULL。
- test_memory_trace.py、test_menu_model.py、test_inventory_model.py、test_font_coverage.py回归通过。
- 只读QA核对真实SDK heap_caps_prefer/realloc语义，未发现阻断；最终build/config/sdkconfig.h确认CUSTOM=1，关闭HEAP_USE_HOOKS。
- 链接map确认lv_malloc_core/lv_realloc_core/lv_free_core来自libmain.a(lvgl_memory.c.obj)，不再取CLIB后端。nm没有本项目分配追踪钩子。
- idf.py build通过。bin2723136字节，0x300000应用分区余422592字节。SHA256 52de6d937e6b38e6e7f17d7ffe79c458cec190b873a95c4fb0290b55b2aaba58。
- 内部静态数据.data23208、.bss9928字节未增加；IRAM.text108723字节，相比关闭追踪的优化前版本108579增加144字节。不能用该静态变化代替运行堆收益。
- 30MHz、DOUBLE_PARTIAL双framebuffer、20行bounce、50行partial、120MHz PSRAM、16MB Flash及原分区未改变。

状态：implemented、compiled。flashed、device-tested、accepted：否。屏幕仍是此前已烧录的诊断版，本轮没有部署到设备。

## 后续同场景对比门禁

1. 授权烧录时目标为正常build/shiyu_idf.bin（上述SHA），不是旧build-memory-trace产物。
2. 开机联网、首页30秒、菜单页、连续打开两道未缓存详情、关闭重开、照片轮播60秒；采集internal free/largest/min和PSRAM free/largest/min。
3. 对照普通CLIB基线同样场景。诊断基线有额外42496B PSRAM与约576B内部代码/静态数据开销，不能直接把诊断与优化余量差全算收益；需要时用优化前正常bin补齐同条件基线。
4. 期望减少内部小额分配压力，但不承诺释放11.7KB或任何固定值；用实测判断。PSRAM增量、碎片、渲染耗时、详情完整、Wi-Fi连接、黑条/微抖/重启一起验收。
5. 若回退，选择CLIB内存后端并恢复对应正常基线固件；保留原显示参数，不通过缩小bounce或减任务栈掩盖问题。

可用优化前正常固件备份：/private/tmp/shiyu-detail-loading-before-trace.bin，已重新核对SHA256 1b9460dc3208cd544dd7a65f1bb4df52a6e44006f807923d16ed9faf09b67ae5。旧诊断ELF仍用于解析此前采样PC，不用新ELF反解旧数据。
