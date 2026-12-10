#!/usr/bin/env python3
"""Compile the real model against cJSON; bounded fixtures and temporary cache only."""
from pathlib import Path
import subprocess, tempfile, os
source=Path(__file__).resolve().parents[1]/'main'/'menu_model.c'
cjson=Path(os.environ.get('IDF_PATH','/Users/mengxiaopeng/.espressif/v5.5.6/esp-idf'))/'components/json/cJSON'
assert (cjson/'cJSON.c').exists(), 'Set IDF_PATH to an ESP-IDF checkout containing cJSON'
with tempfile.TemporaryDirectory(prefix='shiyu-menu-test-') as tmp:
 root=Path(tmp)
 headers={'esp_log.h':'#define ESP_LOGE(...) ((void)0)\n','esp_heap_caps.h':'''#include <stdlib.h>
#define MALLOC_CAP_SPIRAM 1
#define MALLOC_CAP_8BIT 2
#define heap_caps_malloc(n,c) malloc(n)
#define heap_caps_calloc(n,s,c) calloc(n,s)
''','freertos/FreeRTOS.h':'#define portMAX_DELAY 0\n','freertos/semphr.h':'''typedef int SemaphoreHandle_t;
#define xSemaphoreTake(...) ((void)0)
#define xSemaphoreGive(...) ((void)0)
#define xSemaphoreCreateMutex() 1
'''}
 for name,value in headers.items():
  p=root/name;p.parent.mkdir(parents=True,exist_ok=True);p.write_text(value)
 (root/'test.c').write_text(r'''
#include <assert.h>
#include "SOURCE"
static bool persisted_block;
bool cache_access_blocked(const char *name){(void)name;return persisted_block;}
bool cache_access_write(const char *name,bool value){(void)name;persisted_block=value;return true;}
void inventory_model_revision(char out[65]){memset(out,'b',64);out[64]=0;}
static const char *ID="11111111-1111-1111-1111-111111111111";
static const char *OTHER="22222222-2222-2222-2222-222222222222";
static cJSON *base(const char *state){cJSON *j=cJSON_CreateObject();cJSON_AddNumberToObject(j,"schema",1);cJSON_AddStringToObject(j,"state",state);cJSON_AddStringToObject(j,"household_id",ID);char hash[65];memset(hash,'a',64);hash[64]=0;cJSON_AddStringToObject(j,"revision",hash);memset(hash,'b',64);cJSON_AddStringToObject(j,"inventory_revision",hash);cJSON_AddStringToObject(j,"generated_on","2026-12-04");return j;}
static cJSON *full(const char *id){cJSON *d=cJSON_CreateObject();cJSON_AddStringToObject(d,"id",id);cJSON_AddStringToObject(d,"name","真实家常菜");cJSON_AddNumberToObject(d,"version",1);cJSON_AddStringToObject(d,"notes","按手机记录制作");cJSON *a=cJSON_AddArrayToObject(d,"ingredients");cJSON *i=cJSON_CreateObject();cJSON_AddStringToObject(i,"name","蔬菜");cJSON_AddNullToObject(i,"quantity");cJSON_AddNullToObject(i,"unit");cJSON_AddBoolToObject(i,"available",true);cJSON_AddBoolToObject(i,"expiring",true);cJSON_AddItemToArray(a,i);return d;}
static cJSON *menu(unsigned count){cJSON *j=base("menu");cJSON *a=cJSON_AddArrayToObject(j,"items");for(unsigned n=0;n<count;n++){cJSON *r=cJSON_CreateObject();char id[37];snprintf(id,sizeof(id),"%08x-1111-1111-1111-111111111111",n+1);cJSON_AddStringToObject(r,"id",count==1?ID:id);cJSON_AddStringToObject(r,"name","家庭菜");cJSON_AddNumberToObject(r,"ingredient_count",1);cJSON_AddNumberToObject(r,"available_count",1);cJSON_AddNumberToObject(r,"expiring_count",1);cJSON_AddItemToArray(a,r);}cJSON *r=cJSON_AddArrayToObject(j,"recommendations");if(count==1)cJSON_AddItemToArray(r,full(ID));return j;}
int main(int argc,char **argv){assert(argc==3);paths[0]=argv[1];paths[1]=argv[2];assert(menu_model_init());menu_model_identity(ID);cJSON *j=menu(1);assert(menu_model_accept(j));cJSON_Delete(j);unsigned n,sn;bool on,current;assert(menu_model_meta(&n,&on,&sn,&current)&&n==1&&current&&on);menu_dish_t *d=calloc(1,sizeof(*d));assert(menu_model_recommendation(0,d)&&!d->ingredients[0].quantity_known);
 j=base("unchanged");uint32_t saved=s->generation;unsigned stable_serial=serial;assert(menu_model_accept(j)&&saved==s->generation&&serial==stable_serial);cJSON_ReplaceItemInObject(j,"household_id",cJSON_CreateString(OTHER));assert(!menu_model_accept(j));cJSON_Delete(j);
 j=menu(201);assert(!menu_model_accept(j));cJSON_Delete(j);j=menu(200);cJSON_ReplaceItemInObject(j,"revision",cJSON_CreateString("cccccccccccccccccccccccccccccccccccccccccccccccccccccccccccccccc"));assert(menu_model_accept(j));cJSON_Delete(j);assert(menu_model_meta(&n,&on,&sn,&current)&&n==200);
 j=menu(1);cJSON_ReplaceItemInObject(cJSON_GetArrayItem(cJSON_GetObjectItem(j,"items"),0),"available_count",cJSON_CreateNumber(2));assert(!menu_model_accept(j));cJSON_Delete(j);
 j=menu(1);assert(menu_model_accept(j));cJSON_Delete(j);unsigned g=menu_model_request(ID);char id[37];unsigned taken;assert(menu_model_pending(id,&taken)&&taken==g);menu_model_request(OTHER);j=base("menu_detail");cJSON_AddItemToObject(j,"dish",full(ID));assert(!menu_model_accept_detail(j,ID,g));cJSON_Delete(j);
 g=menu_model_request(ID);j=base("menu_detail");cJSON_AddItemToObject(j,"dish",full(ID));assert(menu_model_accept_detail(j,ID,g));assert(menu_model_detail(ID,d));cJSON_ReplaceItemInObject(j,"household_id",cJSON_CreateString(OTHER));assert(!menu_model_accept_detail(j,ID,g));cJSON_Delete(j);

 g=menu_model_request(ID);assert(!menu_model_expire_detail(OTHER));assert(menu_model_expire_detail(ID));assert(!menu_model_pending(id,&taken));assert(!menu_model_retry_detail(g));
 g=menu_model_request(ID);menu_model_detail_failed(g,500);assert(!menu_model_expire_detail(ID));
 menu_model_cancel_detail();assert(menu_model_expire_detail(ID)); /* queue cleared before deadline */
 /* Priority retries are generation guarded; closing/timeout rejects late replies. */
 g=menu_model_request(ID);assert(menu_model_pending(id,&taken));assert(menu_model_retry_detail(g));assert(menu_model_pending(id,&taken)&&taken==g);
 menu_model_request(OTHER);assert(!menu_model_retry_detail(g));assert(menu_model_pending(id,&taken)&&!strcmp(id,OTHER));
 g=menu_model_request(ID);menu_model_cancel_detail();assert(!menu_model_pending(id,&taken));assert(!menu_model_retry_detail(g));
 j=base("menu_detail");cJSON_AddItemToObject(j,"dish",full(ID));assert(!menu_model_accept_detail(j,ID,g));cJSON_Delete(j);
 g=menu_model_request(ID);j=base("menu_detail");cJSON_AddItemToObject(j,"dish",full(ID));
 cJSON_GetObjectItem(j,"revision")->valuestring[0]='c';assert(!menu_model_accept_detail(j,ID,g));cJSON_GetObjectItem(j,"revision")->valuestring[0]='a';
 cJSON_GetObjectItem(j,"inventory_revision")->valuestring[0]='c';assert(!menu_model_accept_detail(j,ID,g));cJSON_GetObjectItem(j,"inventory_revision")->valuestring[0]='b';assert(menu_model_accept_detail(j,ID,g));cJSON_Delete(j);
 j=full(ID);cJSON *ingredients=cJSON_GetObjectItem(j,"ingredients");for(unsigned i=1;i<31;i++)cJSON_AddItemToArray(ingredients,cJSON_Duplicate(cJSON_GetArrayItem(ingredients,0),true));assert(!dish(j,d));cJSON_Delete(j);
 menu_model_connection(false,false);assert(!menu_model_detail(ID,d)&&!menu_model_meta(&n,&on,&sn,&current));assert(!menu_model_pending(id,&taken));menu_model_identity(OTHER);assert(!menu_model_meta(&n,&on,&sn,&current));menu_model_identity(ID);assert(!menu_model_meta(&n,&on,&sn,&current));j=menu(1);assert(menu_model_accept(j));cJSON_Delete(j);
 /* Restore the real double-slot file, then corrupt the latest slot and recover the other. */
 unsigned newest=slot;free(s);s=NULL;assert(menu_model_init());menu_model_identity(ID);assert(menu_model_meta(&n,&on,&sn,&current)&&n==1);assert(menu_model_detail(ID,d));
 FILE *cache=fopen(paths[newest],"r+b");assert(cache);assert(!fseek(cache,-1,SEEK_END));int byte=fgetc(cache);assert(byte!=EOF);assert(!fseek(cache,-1,SEEK_END));fputc(byte^1,cache);fclose(cache);free(s);s=NULL;assert(menu_model_init());menu_model_identity(ID);assert(menu_model_meta(&n,&on,&sn,&current));
 /* Plain offline preserves cache; explicit revocation survives restart and identity. */
 menu_model_connection(false,true);free(s);s=NULL;assert(menu_model_init());menu_model_identity(ID);assert(menu_model_meta(&n,&on,&sn,&current));
 menu_model_connection(false,false);free(s);s=NULL;assert(menu_model_init());menu_model_identity(ID);assert(!menu_model_meta(&n,&on,&sn,&current));
 j=menu(1);assert(menu_model_accept(j));cJSON_Delete(j);assert(menu_model_meta(&n,&on,&sn,&current));menu_model_bind_household(OTHER);assert(!menu_model_meta(&n,&on,&sn,&current));free(s);s=NULL;assert(menu_model_init());menu_model_identity(ID);assert(!menu_model_meta(&n,&on,&sn,&current));
 s->checksum=checksum(s);assert(s->checksum==checksum(s));s->items[0].name[0]^=1;assert(s->checksum!=checksum(s));
 printf("PASS menu limits, malformed counts, null quantity, identity, unchanged, checksum, cache restore/fallback, latest-wins detail; snapshot=%zu bytes\n",sizeof(*s));free(d);return 0;}
'''.replace('SOURCE',str(source)))
 subprocess.run(['cc','-I'+str(root),'-I'+str(cjson),str(root/'test.c'),str(cjson/'cJSON.c'),'-lm','-o',str(root/'test')],check=True)
 subprocess.run([str(root/'test'),str(root/'menu0.bin'),str(root/'menu1.bin')],check=True)
