/* Project-owned LVGL allocator. Only <=64-byte requests change placement.
 * Display/DMA buffers keep their explicit capability allocations in the adapter.
 */
#include "lvgl.h"
#include "esp_heap_caps.h"
#include <stdlib.h>
#if LV_USE_STDLIB_MALLOC == LV_STDLIB_CUSTOM
#define SHIYU_LVGL_SMALL_BYTES 64U
void lv_mem_init(void) {}
void lv_mem_deinit(void) {}
lv_mem_pool_t lv_mem_add_pool(void *mem,size_t bytes){(void)mem;(void)bytes;return NULL;}
void lv_mem_remove_pool(lv_mem_pool_t pool){(void)pool;}
void *lv_malloc_core(size_t size) {
    if(size==0||size>SHIYU_LVGL_SMALL_BYTES)return malloc(size);
    return heap_caps_malloc_prefer(size,2,
        MALLOC_CAP_SPIRAM|MALLOC_CAP_8BIT,
        MALLOC_CAP_DEFAULT|MALLOC_CAP_INTERNAL);
}
void *lv_realloc_core(void *ptr,size_t size) {
    /* A zero-size realloc can free ptr and return NULL: never retry it. */
    if(size==0){free(ptr);return NULL;}
    if(size>SHIYU_LVGL_SMALL_BYTES)return realloc(ptr,size);
    return heap_caps_realloc_prefer(ptr,size,2,
        MALLOC_CAP_SPIRAM|MALLOC_CAP_8BIT,
        MALLOC_CAP_DEFAULT|MALLOC_CAP_INTERNAL);
}
void lv_free_core(void *ptr){free(ptr);}
/* Same unsupported pool/monitor semantics as the previous clib backend. */
void lv_mem_monitor_core(lv_mem_monitor_t *monitor){(void)monitor;}
lv_result_t lv_mem_test_core(void){return LV_RESULT_OK;}
#endif
