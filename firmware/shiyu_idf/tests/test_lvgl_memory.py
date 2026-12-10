#!/usr/bin/env python3
"""Check the real project allocator boundaries, fallback caps and realloc contracts."""
from pathlib import Path
import tempfile,subprocess
source=Path(__file__).resolve().parents[1]/'main/lvgl_memory.c'
with tempfile.TemporaryDirectory(prefix='shiyu-lvgl-alloc-') as tmp:
 root=Path(tmp)
 (root/'lvgl.h').write_text('''#include <stddef.h>
#define LV_STDLIB_CUSTOM 255
#define LV_USE_STDLIB_MALLOC LV_STDLIB_CUSTOM
typedef void* lv_mem_pool_t;
typedef struct{size_t dummy;}lv_mem_monitor_t;
typedef int lv_result_t;
#define LV_RESULT_OK 0
''')
 (root/'esp_heap_caps.h').write_text('''#include <stddef.h>
#define MALLOC_CAP_SPIRAM 1
#define MALLOC_CAP_8BIT 2
#define MALLOC_CAP_DEFAULT 4
#define MALLOC_CAP_INTERNAL 8
void *heap_caps_malloc_prefer(size_t,size_t,...);
void *heap_caps_realloc_prefer(void*,size_t,size_t,...);
''')
 (root/'test.c').write_text('''#include <assert.h>
#include <stdlib.h>
#include <string.h>
#include <stdarg.h>
#include <stdbool.h>
#include "esp_heap_caps.h"
static unsigned normal_alloc,normal_realloc,preferred_alloc,preferred_realloc,frees;
static bool fail_psram,fail_all;static unsigned selected_caps;
static void *normal_malloc(size_t n){normal_alloc++;return malloc(n);}
static void *normal_resize(void*p,size_t n){normal_realloc++;return realloc(p,n);}
static void normal_free(void*p){frees++;free(p);}
static void caps(va_list ap,size_t count){assert(count==2);assert(va_arg(ap,int)==(MALLOC_CAP_SPIRAM|MALLOC_CAP_8BIT));assert(va_arg(ap,int)==(MALLOC_CAP_DEFAULT|MALLOC_CAP_INTERNAL));selected_caps=fail_psram?(MALLOC_CAP_DEFAULT|MALLOC_CAP_INTERNAL):(MALLOC_CAP_SPIRAM|MALLOC_CAP_8BIT);}
void *heap_caps_malloc_prefer(size_t n,size_t count,...){preferred_alloc++;va_list ap;va_start(ap,count);caps(ap,count);va_end(ap);return fail_all?NULL:malloc(n);}
void *heap_caps_realloc_prefer(void*p,size_t n,size_t count,...){preferred_realloc++;va_list ap;va_start(ap,count);caps(ap,count);va_end(ap);return fail_all?NULL:realloc(p,n);}
#define malloc normal_malloc
#define realloc normal_resize
#define free normal_free
#include "SOURCE"
#undef malloc
#undef realloc
#undef free
int main(void){
 lv_mem_init();
 for(size_t n=1;n<=64;n++){void*p=lv_malloc_core(n);assert(p&&selected_caps==(MALLOC_CAP_SPIRAM|MALLOC_CAP_8BIT));lv_free_core(p);}assert(preferred_alloc==64&&normal_alloc==0);
 void*p=lv_malloc_core(65);assert(p&&normal_alloc==1);memset(p,0x5a,65);
 p=lv_realloc_core(p,32);assert(p&&preferred_realloc==1);for(int i=0;i<32;i++)assert(((unsigned char*)p)[i]==0x5a);
 p=lv_realloc_core(p,100);assert(p&&normal_realloc==1);
 fail_psram=true;p=lv_realloc_core(p,64);assert(p&&selected_caps==(MALLOC_CAP_DEFAULT|MALLOC_CAP_INTERNAL));
 fail_all=true;void*old=p;assert(lv_realloc_core(p,32)==NULL);assert(((unsigned char*)old)[0]==0x5a);assert(lv_malloc_core(8)==NULL);fail_all=false;
 unsigned a=preferred_realloc,f=frees;assert(lv_realloc_core(old,0)==NULL);assert(preferred_realloc==a&&frees==f+1);
 p=lv_realloc_core(NULL,16);assert(p);lv_free_core(p);lv_free_core(NULL);
 p=lv_malloc_core(0);assert(normal_alloc==2);lv_free_core(p);
 assert(lv_mem_add_pool(NULL,0)==NULL);lv_mem_remove_pool(NULL);assert(lv_mem_test_core()==LV_RESULT_OK);lv_mem_deinit();return 0;}
'''.replace('SOURCE',str(source)))
 subprocess.run(['cc','-I'+str(root),str(root/'test.c'),'-o',str(root/'test')],check=True)
 subprocess.run([str(root/'test')],check=True)
 print('PASS 1..64 boundary, large-request baseline, preferred caps/fallback, resize data, failed resize ownership, zero resize and NULL')
