#pragma once
#include "esp_err.h"
esp_err_t cloud_sync_init(void);
void cloud_sync_request_pairing(void);

void cloud_sync_request_menu_detail(const char *id);
