#include "menu_model.h"
#include "inventory_model.h"
#include "cache_access.h"
#include "esp_log.h"
#include <errno.h>
#include <string.h>
#include <stdlib.h>
#include <stdio.h>
#include <stddef.h>
#include <math.h>
#include <time.h>
#include "esp_heap_caps.h"
#include "freertos/FreeRTOS.h"
#include "freertos/semphr.h"
typedef struct {
    uint32_t schema,generation,count,recommendations;
    char device[37],household[37],revision[65],inventory_revision[65],generated_on[32];
    menu_summary_t items[200];
    menu_dish_t dishes[3];
    uint32_t checksum;
}
snapshot_t;
static snapshot_t *s;
static SemaphoreHandle_t lock;
static char device[37],pending[37];
static unsigned serial,generation,slot;
static bool available,online,requested,blocked;
static int detail_state;
static time_t contact;
static const char *paths[]= {
    "/storage/menu0.bin","/storage/menu1.bin"
}
;
static const char *str(const cJSON *j,const char *key) {
    const cJSON *v=cJSON_GetObjectItemCaseSensitive(j,key);
    return cJSON_IsString(v)?v->valuestring:"";
}
static bool text(const char *v,size_t max,bool empty) {
    size_t n=strnlen(v,max+1);
    return n<=max&&(empty||n);
}
static bool uuid(const char *v) {
    if(strlen(v)!=36)return false;
    for(unsigned i=0;i<36;i++)if(i==8||i==13||i==18||i==23) {
        if(v[i]!='-')return false;
    }
    else if(!((v[i]>='a'&&v[i]<='f')||(v[i]>='0'&&v[i]<='9')))return false;
    return true;
}
static bool hash(const char *v) {
    if(strlen(v)!=64)return false;
    for(unsigned i=0;i<64;i++)if(!((v[i]>='a'&&v[i]<='f')||(v[i]>='0'&&v[i]<='9')))return false;
    return true;
}
static bool number(const cJSON *j,const char *key,unsigned max,unsigned *out) {
    const cJSON *v=cJSON_GetObjectItemCaseSensitive(j,key);
    if(!cJSON_IsNumber(v)||v->valuedouble<0||v->valuedouble>max||floor(v->valuedouble)!=v->valuedouble)return false;
    *out=(unsigned)v->valuedouble;
    return true;
}
static uint32_t checksum(const snapshot_t *v) {
    const unsigned char *p=(const void *)v;
    uint32_t h=2166136261U;
    for(size_t i=0;i<offsetof(snapshot_t,checksum);i++)h=(h^p[i])*16777619U;
    return h;
}
static bool dish(const cJSON *j,menu_dish_t *out) {
    const char *id=str(j,"id"),*name=str(j,"name"),*notes=str(j,"notes");
    const cJSON *a=cJSON_GetObjectItemCaseSensitive(j,"ingredients");
    if(!uuid(id)||!text(name,180,false)||!text(notes,2000,true)||!number(j,"version",2147483647,&out->version)||!cJSON_IsArray(a)||cJSON_GetArraySize(a)>30)return false;
    strlcpy(out->id,id,sizeof(out->id));
    strlcpy(out->name,name,sizeof(out->name));
    strlcpy(out->notes,notes,sizeof(out->notes));
    out->count=0;
    const cJSON *v;
    cJSON_ArrayForEach(v,a) {
        menu_ingredient_t *r=&out->ingredients[out->count++];
        const char *n=str(v,"name"),*u=str(v,"unit");
        const cJSON *q=cJSON_GetObjectItemCaseSensitive(v,"quantity"),*av=cJSON_GetObjectItemCaseSensitive(v,"available"),*ex=cJSON_GetObjectItemCaseSensitive(v,"expiring"),*unit=cJSON_GetObjectItemCaseSensitive(v,"unit");
        if(!text(n,120,false)||!text(u,40,true)||(!cJSON_IsString(unit)&&!cJSON_IsNull(unit))||(!cJSON_IsNull(q)&&(!cJSON_IsNumber(q)||!isfinite(q->valuedouble)||q->valuedouble<0))||!cJSON_IsBool(av)||!cJSON_IsBool(ex))return false;
        strlcpy(r->name,n,sizeof(r->name));
        strlcpy(r->unit,u,sizeof(r->unit));
        r->quantity_known=cJSON_IsNumber(q);
        r->quantity=r->quantity_known?q->valuedouble:0;
        r->available=cJSON_IsTrue(av);
        r->expiring=cJSON_IsTrue(ex);
    }
    return true;
}
static bool save(void) {
    s->checksum=checksum(s);
    unsigned next=1-slot;
    FILE *f=fopen(paths[next],"wb");
    if(!f){ESP_LOGE("menu","Unable to open cache slot");return false;}
    bool ok=fwrite(s,1,sizeof(*s),f)==sizeof(*s);
    if(fflush(f))ok=false;
    if(fclose(f))ok=false;
    if(ok)slot=next;
    else ESP_LOGE("menu","Unable to commit cache slot");
    return ok;
}
bool menu_model_init(void) {
    blocked=cache_access_blocked("menu");
    available=false;online=false;requested=false;pending[0]=0;
    lock=xSemaphoreCreateMutex();
    s=heap_caps_calloc(1,sizeof(*s),MALLOC_CAP_SPIRAM|MALLOC_CAP_8BIT);
    snapshot_t *v=heap_caps_malloc(sizeof(*v),MALLOC_CAP_SPIRAM|MALLOC_CAP_8BIT);
    if(!lock||!s||!v) {
        free(v);
        return false;
    }
    for(unsigned i=0;i<2;i++) {
        FILE *f=fopen(paths[i],"rb");
        if(!f)continue;
        bool ok=fread(v,1,sizeof(*v),f)==sizeof(*v)&&fgetc(f)==EOF;
        fclose(f);
        if(ok&&v->schema==1&&v->count<=200&&v->recommendations<=2&&v->checksum==checksum(v)&&uuid(v->device)&&uuid(v->household)&&hash(v->revision)&&hash(v->inventory_revision)&&v->generation>s->generation) {
            *s=*v;
            slot=i;
        }
    }
    free(v);
    return true;
}
void menu_model_identity(const char *id) {
    xSemaphoreTake(lock,portMAX_DELAY);
    strlcpy(device,id,sizeof(device));
    available=!blocked&&s->schema==1&&!strcmp(device,s->device);
    requested=false;
    generation++;
    serial++;
    xSemaphoreGive(lock);
}
void menu_model_connection(bool on,bool avail) {
    xSemaphoreTake(lock,portMAX_DELAY);
    if(online!=on||(!avail&&available))serial++;
    online=on;
    bool invalidate=!avail&&!blocked;
    if(!avail) {
        blocked=true;
        available=false;
        requested=false;
        generation++;
        pending[0]=0;
    }
    xSemaphoreGive(lock);
    if(invalidate&&!cache_access_write("menu",true)) {
        for(unsigned i=0;i<2;i++) if(remove(paths[i])&&errno!=ENOENT)
            ESP_LOGE("menu","Unable to invalidate cache slot %u",i);
    }
}
void menu_model_revision(char out[65]) {
    xSemaphoreTake(lock,portMAX_DELAY);
    strlcpy(out,available?s->revision:"",65);
    xSemaphoreGive(lock);
}
bool menu_model_meta(unsigned *count,bool *on,unsigned *sn,bool *current) {
    char stock[65];
    inventory_model_revision(stock);
    xSemaphoreTake(lock,portMAX_DELAY);
    *count=available?s->count:0;
    *on=online&&time(NULL)-contact<90;
    *sn=serial;
    *current=available&&*stock&&!strcmp(stock,s->inventory_revision);
    bool ok=available;
    xSemaphoreGive(lock);
    return ok;
}
bool menu_model_row(unsigned i,menu_summary_t *r) {
    xSemaphoreTake(lock,portMAX_DELAY);
    bool ok=available&&i<s->count;
    if(ok)*r=s->items[i];
    xSemaphoreGive(lock);
    return ok;
}
bool menu_model_recommendation(unsigned i,menu_dish_t *d) {
    xSemaphoreTake(lock,portMAX_DELAY);
    bool ok=available&&i<s->recommendations;
    if(ok)*d=s->dishes[i];
    xSemaphoreGive(lock);
    return ok;
}
bool menu_model_detail(const char *id,menu_dish_t *d) {
    xSemaphoreTake(lock,portMAX_DELAY);
    bool ok=false;
    for(unsigned i=0;available&&i<3;i++)if(!strcmp(id,s->dishes[i].id)) {
        *d=s->dishes[i];
        ok=true;
        break;
    }
    xSemaphoreGive(lock);
    return ok;
}
static bool envelope(const cJSON *j) {
    unsigned schema;
    return number(j,"schema",1,&schema)&&schema==1&&uuid(str(j,"household_id"))&&hash(str(j,"revision"))&&hash(str(j,"inventory_revision"));
}
bool menu_model_accept(const cJSON *j) {
    if(!envelope(j))return false;
    const char *state=str(j,"state");
    if(!strcmp(state,"unchanged")) {
        xSemaphoreTake(lock,portMAX_DELAY);
        bool ok=available&&!strcmp(s->household,str(j,"household_id"))&&!strcmp(s->revision,str(j,"revision"))&&!strcmp(s->inventory_revision,str(j,"inventory_revision"));
        if(ok) {
            if(!online)serial++;
            online=true;
            contact=time(NULL);
        }
        xSemaphoreGive(lock);
        return ok;
    }
    if(strcmp(state,"menu"))return false;
    const cJSON *a=cJSON_GetObjectItemCaseSensitive(j,"items"),*r=cJSON_GetObjectItemCaseSensitive(j,"recommendations");
    if(!cJSON_IsArray(a)||cJSON_GetArraySize(a)>200||!cJSON_IsArray(r)||cJSON_GetArraySize(r)>2||!text(str(j,"generated_on"),31,false))return false;
    snapshot_t *v=heap_caps_calloc(1,sizeof(*v),MALLOC_CAP_SPIRAM|MALLOC_CAP_8BIT);
    if(!v)return false;
    v->schema=1;
    strlcpy(v->device,device,37);
    strlcpy(v->household,str(j,"household_id"),37);
    strlcpy(v->revision,str(j,"revision"),65);
    strlcpy(v->inventory_revision,str(j,"inventory_revision"),65);
    strlcpy(v->generated_on,str(j,"generated_on"),32);
    bool ok=true;
    const cJSON *e;
    cJSON_ArrayForEach(e,a) {
        menu_summary_t *row=&v->items[v->count++];
        if(!uuid(str(e,"id"))||!text(str(e,"name"),180,false)||!number(e,"ingredient_count",30,&row->ingredient_count)||!number(e,"available_count",row->ingredient_count,&row->available_count)||!number(e,"expiring_count",row->ingredient_count,&row->expiring_count)) {
            ok=false;
            break;
        }
        strlcpy(row->id,str(e,"id"),37);
        strlcpy(row->name,str(e,"name"),181);
        for(unsigned i=0;i+1<v->count;i++)if(!strcmp(v->items[i].id,row->id))ok=false;
    }
    cJSON_ArrayForEach(e,r) {
        menu_dish_t *d=&v->dishes[v->recommendations++];
        if(!dish(e,d)||!d->count) {
            ok=false;
            break;
        }
        bool found=false;
        for(unsigned i=0;i<v->count;i++)if(!strcmp(v->items[i].id,d->id))found=true;
        if(!found)ok=false;
        for(unsigned i=0;i<d->count;i++)if(!d->ingredients[i].available)ok=false;
    }
    if(ok) {
        xSemaphoreTake(lock,portMAX_DELAY);
        bool household_changed=strcmp(s->household,v->household)!=0;
        bool changed=blocked||!available||strcmp(s->revision,v->revision)||household_changed;
        if(changed) {
            v->generation=s->generation+1;
            snapshot_t *old=s;
            s=v;
            v=old;
            generation++;
            if(household_changed) pending[0]=0;
            requested=pending[0]!=0;
        }
        available=!blocked;
        online=true;
        contact=time(NULL);
        serial++;
        xSemaphoreGive(lock);
        if(changed) {
            bool saved=save();
            if(saved&&blocked&&cache_access_write("menu",false)) {
                xSemaphoreTake(lock,portMAX_DELAY);
                blocked=false;available=true;serial++;
                xSemaphoreGive(lock);
            }
            if(blocked) ok=false;
        }
    }
    free(v);
    return ok;
}
unsigned menu_model_request(const char *id) {
    xSemaphoreTake(lock,portMAX_DELAY);
    strlcpy(pending,id,37);
    generation++;
    requested=available;
    detail_state=0;
    unsigned g=generation;
    xSemaphoreGive(lock);
    return g;
}
bool menu_model_pending(char id[37],unsigned *g) {
    xSemaphoreTake(lock,portMAX_DELAY);
    bool ok=requested&&available;
    if(ok) {
        strlcpy(id,pending,37);
        *g=generation;
        requested=false;
    }
    xSemaphoreGive(lock);
    return ok;
}
bool menu_model_accept_detail(const cJSON *j,const char *id,unsigned g) {
    if(!envelope(j)||strcmp(str(j,"state"),"menu_detail"))return false;
    menu_dish_t *d=heap_caps_calloc(1,sizeof(*d),MALLOC_CAP_SPIRAM|MALLOC_CAP_8BIT);
    if(!d)return false;
    bool ok=dish(cJSON_GetObjectItemCaseSensitive(j,"dish"),d)&&!strcmp(id,d->id);
    xSemaphoreTake(lock,portMAX_DELAY);
    ok=ok&&available&&g==generation&&!strcmp(id,pending)&&!strcmp(s->household,str(j,"household_id"))&&!strcmp(s->revision,str(j,"revision"))&&!strcmp(s->inventory_revision,str(j,"inventory_revision"));
    if(ok) {
        s->dishes[2]=*d;
        s->generation++;
        detail_state=1;
        serial++;
    }
    xSemaphoreGive(lock);
    if(ok)save();
    free(d);
    return ok;
}
void menu_model_detail_failed(unsigned g,int code) {
    xSemaphoreTake(lock,portMAX_DELAY);
    if(g==generation) {
        detail_state=code==404?404:-1;
        serial++;
    }
    xSemaphoreGive(lock);
}
int menu_model_detail_state(const char *id) {
    xSemaphoreTake(lock,portMAX_DELAY);
    int v=!strcmp(id,pending)?detail_state:0;
    xSemaphoreGive(lock);
    return v;
}

void menu_model_bind_household(const char *household)
{
    xSemaphoreTake(lock,portMAX_DELAY);
    bool mismatch=available && *household && strcmp(household,s->household)!=0;
    xSemaphoreGive(lock);
    if(mismatch) menu_model_connection(false,false);
}

void menu_model_cancel_detail(void) {
    xSemaphoreTake(lock,portMAX_DELAY);
    generation++;requested=false;pending[0]=0;detail_state=0;
    xSemaphoreGive(lock);
}
bool menu_model_retry_detail(unsigned g) {
    xSemaphoreTake(lock,portMAX_DELAY);
    bool ok=available&&g==generation&&pending[0];
    if(ok)requested=true;
    xSemaphoreGive(lock);
    return ok;
}

bool menu_model_expire_detail(const char *id) {
    xSemaphoreTake(lock,portMAX_DELAY);
    /* Revocation/unbinding may remove the queue before the UI deadline. */
    bool expire=!pending[0]||(!strcmp(id,pending)&&detail_state==0);
    if(expire&&pending[0]){generation++;requested=false;pending[0]=0;}
    xSemaphoreGive(lock);
    return expire;
}
