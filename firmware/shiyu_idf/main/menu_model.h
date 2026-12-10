#pragma once
#include <stdbool.h>
#include <stdint.h>
#include "cJSON.h"
#define MENU_LIMIT 200
#define MENU_INGREDIENT_LIMIT 30
#define MENU_RESPONSE_MAX (128U*1024U)
#define MENU_DETAIL_RESPONSE_MAX (24U*1024U)
typedef struct { char id[37],name[181]; unsigned ingredient_count,available_count,expiring_count; } menu_summary_t;
typedef struct { char name[121],unit[41]; double quantity; bool quantity_known,available,expiring; } menu_ingredient_t;
typedef struct { char id[37],name[181],notes[2001]; unsigned version,count; menu_ingredient_t ingredients[30]; } menu_dish_t;
bool menu_model_init(void);
void menu_model_identity(const char *device);
void menu_model_connection(bool online,bool available);
void menu_model_revision(char revision[65]);
bool menu_model_accept(const cJSON *json);
bool menu_model_meta(unsigned *count,bool *online,unsigned *serial,bool *current);
bool menu_model_row(unsigned index,menu_summary_t *row);
bool menu_model_recommendation(unsigned index,menu_dish_t *dish);
bool menu_model_detail(const char *id,menu_dish_t *dish);
unsigned menu_model_request(const char *id);
bool menu_model_pending(char id[37],unsigned *generation);
bool menu_model_accept_detail(const cJSON *json,const char *id,unsigned generation);
void menu_model_detail_failed(unsigned generation,int code);
int menu_model_detail_state(const char *id);

void menu_model_bind_household(const char *household);

void menu_model_cancel_detail(void);
bool menu_model_retry_detail(unsigned generation);
bool menu_model_expire_detail(const char *id);
