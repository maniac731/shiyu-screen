#include "memory_trace.h"
#include "sdkconfig.h"
#if CONFIG_HEAP_USE_HOOKS
#include <string.h>
#include <stdlib.h>
#include "esp_heap_caps.h"
#include "esp_memory_utils.h"
#include "esp_debug_helpers.h"
#include "esp_cpu_utils.h"
#include "esp_attr.h"
#include "esp_log.h"
#include "freertos/FreeRTOS.h"
#include "freertos/task.h"
#define RECORDS 2048
#define GROUPS 64
#define FRAMES 4
typedef struct {size_t size;uint32_t pc[FRAMES];} record_t;
typedef struct {uint32_t pc[FRAMES];size_t bytes,count;} group_t;
static record_t *records;
static group_t *groups;
static portMUX_TYPE guard=portMUX_INITIALIZER_UNLOCKED;
static bool active;
static bool busy;
static size_t count,dropped,free_events;
static size_t free_before;
static const char *label;

/* Hook must never allocate, log or touch PSRAM in ISR context. */
void IRAM_ATTR esp_heap_trace_alloc_hook(void *ptr,size_t size,uint32_t caps) {
    (void)caps;
    if(!__atomic_load_n(&active,__ATOMIC_RELAXED)||xPortInIsrContext()||!ptr||!esp_ptr_internal(ptr))return;
    portENTER_CRITICAL(&guard);
    if(__atomic_load_n(&active,__ATOMIC_RELAXED)){
        if(count<RECORDS){
            record_t *r=&records[count++];r->size=size;
            esp_backtrace_frame_t frame={0};
            esp_backtrace_get_start(&frame.pc,&frame.sp,&frame.next_pc);
            for(unsigned f=0;f<FRAMES;f++){
                r->pc[f]=frame.pc?esp_cpu_process_stack_pc(frame.pc):0;
                if(!frame.next_pc||!esp_backtrace_get_next_frame(&frame)){for(unsigned n=f+1;n<FRAMES;n++)r->pc[n]=0;break;}
            }
        }else dropped++;
    }
    portEXIT_CRITICAL(&guard);
}
void IRAM_ATTR esp_heap_trace_free_hook(void *ptr) {
    if(!__atomic_load_n(&active,__ATOMIC_RELAXED)||xPortInIsrContext()||!ptr||!esp_ptr_internal(ptr))return;
    portENTER_CRITICAL(&guard);
    if(__atomic_load_n(&active,__ATOMIC_RELAXED))free_events++;
    portEXIT_CRITICAL(&guard);
}
void shiyu_memory_trace_init(void) {
    records=heap_caps_calloc(RECORDS,sizeof(*records),MALLOC_CAP_SPIRAM|MALLOC_CAP_8BIT);
    groups=heap_caps_calloc(GROUPS,sizeof(*groups),MALLOC_CAP_SPIRAM|MALLOC_CAP_8BIT);
    if(!records||!groups){free(records);free(groups);records=NULL;groups=NULL;ESP_LOGW("alloc_trace","Disabled: diagnostic buffer unavailable");return;}
    ESP_LOGI("alloc_trace","PSRAM records=%u bytes=%u; task-context INTERNAL only; ISR excluded",RECORDS,(unsigned)(RECORDS*sizeof(*records)+GROUPS*sizeof(*groups)));
}
bool shiyu_memory_trace_begin(const char *stage) {
    if(!records)return false;
    portENTER_CRITICAL(&guard);bool start=!busy;
    if(start){busy=true;label=stage;count=0;dropped=0;free_events=0;}
    portEXIT_CRITICAL(&guard);
    if(start){free_before=heap_caps_get_free_size(MALLOC_CAP_INTERNAL|MALLOC_CAP_8BIT);__atomic_store_n(&active,true,__ATOMIC_RELAXED);}
    return start;
}
void shiyu_memory_trace_end(bool owner) {
    if(!owner)return;
    portENTER_CRITICAL(&guard);__atomic_store_n(&active,false,__ATOMIC_RELAXED);portEXIT_CRITICAL(&guard);
    size_t free_after=heap_caps_get_free_size(MALLOC_CAP_INTERNAL|MALLOC_CAP_8BIT);
    size_t minimum=heap_caps_get_minimum_free_size(MALLOC_CAP_INTERNAL|MALLOC_CAP_8BIT);
    memset(groups,0,GROUPS*sizeof(*groups));
    size_t bytes=0,ungrouped=0;
    for(size_t i=0;i<count;i++){
        record_t *r=&records[i];
        bytes+=r->size;
        unsigned j;
        for(j=0;j<GROUPS;j++)if(!groups[j].count||!memcmp(groups[j].pc,r->pc,sizeof(r->pc))){
            if(!groups[j].count)memcpy(groups[j].pc,r->pc,sizeof(r->pc));
            groups[j].count++;groups[j].bytes+=r->size;break;
        }
        if(j==GROUPS)ungrouped+=r->size;
    }
    ESP_LOGI("alloc_trace","stage=%s alloc_records=%u capacity=%u dropped=%u allocated_bytes=%u free_events=%u ungrouped=%u internal_before=%u internal_after=%u global_internal_min=%u",label,(unsigned)count,RECORDS,(unsigned)dropped,(unsigned)bytes,(unsigned)free_events,(unsigned)ungrouped,(unsigned)free_before,(unsigned)free_after,(unsigned)minimum);
    /* Cumulative hook allocation requests include realloc; not resident or peak bytes.
     * SDK hooks cannot reliably match moved realloc / cross-core address reuse.
     * Actual free/minimum are from heap_caps, not reconstructed from events. */
    for(unsigned rank=0;rank<12;rank++){
        unsigned best=GROUPS;size_t score=0;
        for(unsigned j=0;j<GROUPS;j++){size_t n=groups[j].bytes;if(n>score){best=j;score=n;}}
        if(best==GROUPS)break;
        ESP_LOGI("alloc_trace","group=%u allocated_bytes=%u count=%u",rank,(unsigned)groups[best].bytes,(unsigned)groups[best].count);
        for(unsigned f=0;f<FRAMES;f++)ESP_LOGI("alloc_trace","pc[%u]=0x%08x",f,(unsigned)groups[best].pc[f]);
        groups[best].bytes=0;
    }
    portENTER_CRITICAL(&guard);busy=false;portEXIT_CRITICAL(&guard);
}
#else
void shiyu_memory_trace_init(void) {}
bool shiyu_memory_trace_begin(const char *stage){(void)stage;return false;}
void shiyu_memory_trace_end(bool owner){(void)owner;}
#endif
