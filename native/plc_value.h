/* Conversion between JS numbers and the raw 64-bit value of commands/force. */
#ifndef PLC_VALUE_H
#define PLC_VALUE_H
#include <cmath>
#include <cstdint>
#include <cstring>
#include "plc_abi.h"

static inline uint64_t plc_encode_value(const PlcVariableDescriptor *d, double v) {
    if (d->type == PLC_TYPE_BOOL) return v != 0 ? 1 : 0;
    uint64_t raw = 0;
    if (d->value_kind == PLC_KIND_FLOAT) {
        if (d->value_size == 4) { float f = (float)v; memcpy(&raw, &f, 4); }
        else memcpy(&raw, &v, 8);
        return raw;
    }
    if (!std::isfinite(v)) return 0;
    if (d->value_kind == PLC_KIND_UNSIGNED) return v < 0 ? 0 : (uint64_t)v;
    return (uint64_t)(int64_t)v;
}

/* p points to value_size bytes of the variable. */
static inline double plc_decode_value(const PlcVariableDescriptor *d, const void *p) {
    if (d->value_kind == PLC_KIND_FLOAT) {
        if (d->value_size == 4) { float f; memcpy(&f, p, 4); return f; }
        double x; memcpy(&x, p, 8); return x;
    }
    bool u = d->value_kind == PLC_KIND_UNSIGNED;
    switch (d->value_size) {
        case 1: { uint8_t x;  memcpy(&x, p, 1); return u ? (double)x : (double)(int8_t)x; }
        case 2: { uint16_t x; memcpy(&x, p, 2); return u ? (double)x : (double)(int16_t)x; }
        case 4: { uint32_t x; memcpy(&x, p, 4); return u ? (double)x : (double)(int32_t)x; }
        default: { uint64_t x; memcpy(&x, p, 8); return u ? (double)x : (double)(int64_t)x; }
    }
}
#endif
