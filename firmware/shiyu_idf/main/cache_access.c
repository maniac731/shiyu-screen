#include "cache_access.h"
#include "nvs.h"
#include "esp_log.h"

bool cache_access_blocked(const char *name)
{
    nvs_handle_t handle;
    esp_err_t error=nvs_open(name,NVS_READONLY,&handle);
    if(error==ESP_ERR_NVS_NOT_FOUND) return false;
    if(error!=ESP_OK) {
        ESP_LOGE("cache_access","Cannot read %s access marker: %d",name,error);
        return true;
    }
    uint32_t blocked=1;
    error=nvs_get_u32(handle,"blocked",&blocked);
    nvs_close(handle);
    if(error==ESP_ERR_NVS_NOT_FOUND) return false;
    if(error!=ESP_OK) {
        ESP_LOGE("cache_access","Invalid %s access marker: %d",name,error);
        return true;
    }
    return blocked!=0;
}

bool cache_access_write(const char *name,bool blocked)
{
    nvs_handle_t handle;
    esp_err_t error=nvs_open(name,NVS_READWRITE,&handle);
    if(error==ESP_OK) {
        error=nvs_set_u32(handle,"blocked",blocked?1:0);
        if(error==ESP_OK) error=nvs_commit(handle);
        nvs_close(handle);
    }
    if(error!=ESP_OK) ESP_LOGE("cache_access","Cannot persist %s access marker: %d",name,error);
    return error==ESP_OK;
}
