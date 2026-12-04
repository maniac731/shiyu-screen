#pragma once
#include <stdbool.h>
/* Worker/init only. Unknown storage errors fail closed; a missing key migrates old caches. */
bool cache_access_blocked(const char *name);
bool cache_access_write(const char *name,bool blocked);
