# 正文中文字库扩充（2026-12-09）

路线：firmware/shiyu_idf。只修复字库覆盖，不修改显示参数、分区或界面布局。

- implemented：原CJK24覆盖3871个码点，现为6878个码点，包含完整GB2312汉字6763个、原有标点和ASCII；旧覆盖集合无损失。喱、腩、炖、鳗专项通过。
- 正文仍为Source Han Sans CN Regular 24px、非压缩2bpp、无预滤波/kerning；Montserrat24继续仅负责西文/键盘符号回退。固定标题仍为原28px字库，当前标题文字覆盖检查通过，不将动态菜名改用小字回退。
- compiled：ESP-IDF v5.5.6，idf.py build通过；bin 2720880字节，现有0x300000应用分区余424848字节。编译后只做生成文件尾部空行清理，不涉及语义或产物内容。
- 固件SHA256：936be8fff3ee5cc19e06b16226b5acb285aa2ac4c2bba5f6712554ae7a66a8fa。
- 测试：python3 tests/test_font_coverage.py 两项通过，检查实际cmap（含FORMAT0_FULL空洞）、GB2312汉字、问题菜名、格式和标题覆盖；新旧cmap比较无丢失；独立QA逐字比较确认旧3871字形的位图、advance、bbox、offset、行高29及基线7全部相同。
- flashed：否。device-tested：否。accepted：待用户真机确认。

## 复现

工具lv_font_conv@1.5.3。字体来自Adobe source-han-sans release/SubsetOTF/CN/SourceHanSansCN-Regular.otf（jsDelivr官方仓库镜像下载）；源字体SHA256 e2bc8a2e7f37474b774fff8db758681ece40bb6947a90d571bce9dd60671a8e4。字体工具与OTF保存在临时目录，不提交二进制源字体。

在固件目录运行 `python3 scripts/expand_body_font.py /path/SourceHanSansCN-Regular.otf /path/lv_font_conv`，然后运行专项测试与idf.py build。脚本使用Python内置GB2312解码，保留当前生成源中已有符号。

## 烧录后人工门禁

1. 菜单、库存和详情中检查“咖喱牛腩、苹果炖猪排、鳗鱼、山药蒸排骨”完整显示且字号一致。
2. 首页、设置、Wi-Fi名称与密码键盘的原有中文/西文/图标仍正常。
3. 照片轮播、切页、原位弹窗无黑条、微抖动或重启；网络自动连接正常。

保持30MHz、DOUBLE_PARTIAL双framebuffer、20行bounce、50行partial、120MHz OPI PSRAM及Flash16MB。此次没有串口操作，也未烧录、改分区或擦除。

边界：GB2312完整汉字集不等于所有Unicode汉字；罕见人名、繁体等仍可能不覆盖。是否需要更大范围应另评估Flash预算，不宣称所有汉字均可显示。

## 2026-12-10 烧录

用户明确授权“开始烧录”。UART1对应CH343串口此前多次连接无ESP应答；转到板上USB接口后出现原生USB JTAG/Serial端口 `/dev/cu.usbmodem1101`，成功识别ESP32-S3 rev0.2、8MB PSRAM及16MB Flash。不能仅据此前连接失败认定数据线故障。

仅在0x10000写应用bin（SHA256同上），共2720880字节；esptool报告Hash of data verified并自动复位。未写bootloader/分区表，未擦除整片、照片区或NVS。

状态：implemented / compiled / flashed。device-tested与accepted仍等待用户检查问题菜名、字号一致性、切页及照片稳定性，不用写入校验替代实机显示验收。

复位后的原生USB串口观察遇到Device not configured，未取得可靠启动日志；不据此判定设备崩溃或启动正常。烧录写入校验已独立完成，启动/显示待人工观察。
