#!/usr/bin/env python3
"""Compile task-only trace hooks against bounded stubs; no hardware or SDK mutation."""
from pathlib import Path
import subprocess,tempfile
source=Path(__file__).resolve().parents[1]/'main/memory_trace.c'
with tempfile.TemporaryDirectory(prefix='shiyu-trace-test-') as tmp:
 root=Path(tmp)
 headers={
 'sdkconfig.h':'#define CONFIG_HEAP_USE_HOOKS 1\n',
 'esp_heap_caps.h':'''#include <stdlib.h>
#define MALLOC_CAP_SPIRAM 1
#define MALLOC_CAP_8BIT 2
#define MALLOC_CAP_INTERNAL 4
#define heap_caps_calloc(n,s,c) calloc(n,s)
#define heap_caps_get_free_size(c) 12345U
#define heap_caps_get_minimum_free_size(c) 6789U
''',
 'esp_attr.h':'#define IRAM_ATTR\n',
 'esp_memory_utils.h':'#include <stdint.h>\n#define esp_ptr_internal(p) ((uintptr_t)(p)<0x80000000U)\n',
 'esp_debug_helpers.h':'''#include <stdint.h>
typedef struct{uint32_t pc,sp,next_pc;}esp_backtrace_frame_t;
static void esp_backtrace_get_start(uint32_t *pc,uint32_t *sp,uint32_t *next){*pc=0x40001234;*sp=0;*next=0;}
static bool esp_backtrace_get_next_frame(esp_backtrace_frame_t*f){(void)f;return false;}
''',
 'esp_cpu_utils.h':'#define esp_cpu_process_stack_pc(pc) (pc)\n',
 'esp_log.h':'#define ESP_LOGI(...) ((void)0)\n#define ESP_LOGW(...) ((void)0)\n',
 'freertos/FreeRTOS.h':'''typedef int portMUX_TYPE;
#define portMUX_INITIALIZER_UNLOCKED 0
#define portENTER_CRITICAL(p) ((void)(p))
#define portEXIT_CRITICAL(p) ((void)(p))
extern int in_isr;
#define xPortInIsrContext() in_isr
''','freertos/task.h':''}
 for name,text in headers.items():
  p=root/name;p.parent.mkdir(parents=True,exist_ok=True);p.write_text(text)
 (root/'test.c').write_text('''#include <assert.h>
int in_isr;
#include "SOURCE"
int main(void){
 shiyu_memory_trace_init();assert(records&&groups);assert(shiyu_memory_trace_begin("test"));assert(!shiyu_memory_trace_begin("overlap"));
 in_isr=1;esp_heap_trace_alloc_hook((void*)0x1000,64,0);esp_heap_trace_free_hook((void*)0x1000);assert(count==0&&free_events==0);
 in_isr=0;esp_heap_trace_alloc_hook((void*)0x90000000,64,0);assert(count==0);
 esp_heap_trace_alloc_hook((void*)0x1000,64,0);assert(count==1&&records[0].size==64&&records[0].pc[0]==0x40001234);
 esp_heap_trace_free_hook((void*)0x1000);assert(free_events==1);
 for(unsigned i=1;i<RECORDS+4;i++)esp_heap_trace_alloc_hook((void*)0x1000,32,0);
 assert(count==RECORDS&&dropped==4);shiyu_memory_trace_end(false);assert(active);
 shiyu_memory_trace_end(true);assert(!active&&!busy);esp_heap_trace_alloc_hook((void*)0x1000,32,0);assert(count==RECORDS);
 assert(shiyu_memory_trace_begin("next"));assert(count==0&&dropped==0);shiyu_memory_trace_end(true);free(records);free(groups);return 0;}
'''.replace('SOURCE',str(source)))
 subprocess.run(['cc','-I'+str(root),'-I'+str(source.parent),str(root/'test.c'),'-o',str(root/'test')],check=True)
 subprocess.run([str(root/'test')],check=True)
 print('PASS ISR/PSRAM exclusion, bounded overflow, frame capture, window ownership and reset')
