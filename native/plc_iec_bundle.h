#ifndef PLC_IEC_BUNDLE_H
#define PLC_IEC_BUNDLE_H

#include <stdint.h>
#include "plc_abi.h"

struct IecBundle {
    void *handle;
    void (*config_init)(void);
    void (*config_run)(unsigned long);
    void (*variables_init)(void);
    const PlcVariableDescriptor *descriptors;
    uint32_t descriptor_count;
    uint32_t shm_required_size;
    uint32_t generation;
    uint32_t force_table_offset;
    uint32_t cmd_ring_offset;
    uint32_t cmd_ring_capacity;
    uint32_t restore_flags_offset;
    void *current_time;          /* IEC_TIME __CURRENT_TIME in the IEC library */
};

#ifdef __cplusplus
extern "C" {
#endif
    IecBundle *plc_iec_current(void);
    int plc_iec_load(const char *path);
#ifdef __cplusplus
}
#endif

#endif