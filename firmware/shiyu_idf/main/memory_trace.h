#pragma once
#include <stdbool.h>
/* Diagnostic build only. Global window: concurrent task allocations are included. */
void shiyu_memory_trace_init(void);
bool shiyu_memory_trace_begin(const char *stage);
void shiyu_memory_trace_end(bool owner);
