#!/usr/bin/env python3
"""Exercise the actual persistent access-marker helper with NVS failure injection."""
from pathlib import Path
import subprocess,tempfile
source=Path(__file__).resolve().parents[1]/'main'/'cache_access.c'
with tempfile.TemporaryDirectory(prefix='shiyu-cache-access-') as tmp:
 root=Path(tmp)
 (root/'esp_log.h').write_text('#define ESP_LOGE(...) ((void)0)\n')
 (root/'nvs.h').write_text('''#include <stdint.h>
typedef int esp_err_t;typedef int nvs_handle_t;
#define ESP_OK 0
#define ESP_ERR_NVS_NOT_FOUND 1
#define NVS_READONLY 0
#define NVS_READWRITE 1
int nvs_open(const char*,int,nvs_handle_t*);int nvs_get_u32(nvs_handle_t,const char*,uint32_t*);int nvs_set_u32(nvs_handle_t,const char*,uint32_t);int nvs_commit(nvs_handle_t);void nvs_close(nvs_handle_t);
''')
 (root/'test.c').write_text('''#include <assert.h>
#include "'''+str(source)+'''"
static int open_error,get_error,set_error,commit_error;
static uint32_t value;
int nvs_open(const char *name,int mode,nvs_handle_t *handle){(void)name;(void)mode;*handle=1;return open_error;}
int nvs_get_u32(nvs_handle_t h,const char*k,uint32_t*v){(void)h;(void)k;*v=value;return get_error;}
int nvs_set_u32(nvs_handle_t h,const char*k,uint32_t v){(void)h;(void)k;if(!set_error)value=v;return set_error;}
int nvs_commit(nvs_handle_t h){(void)h;return commit_error;}
void nvs_close(nvs_handle_t h){(void)h;}
int main(void){
 open_error=ESP_ERR_NVS_NOT_FOUND;assert(!cache_access_blocked("menu"));
 open_error=2;assert(cache_access_blocked("menu"));assert(!cache_access_write("menu",true));
 open_error=0;get_error=ESP_ERR_NVS_NOT_FOUND;assert(!cache_access_blocked("menu"));
 get_error=2;assert(cache_access_blocked("menu"));get_error=0;
 assert(cache_access_write("menu",true)&&cache_access_blocked("menu"));
 assert(cache_access_write("menu",false)&&!cache_access_blocked("menu"));
 set_error=2;assert(!cache_access_write("menu",true));set_error=0;
 commit_error=2;assert(!cache_access_write("menu",true));
 return 0;
}
''')
 subprocess.run(['cc','-I'+str(root),str(root/'test.c'),'-o',str(root/'test')],check=True)
 subprocess.run([str(root/'test')],check=True)
 print('PASS actual NVS marker helper: missing-key migration, persisted block/unblock, read/open/set/commit errors')
