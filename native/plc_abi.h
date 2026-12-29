#ifndef PLC_ABI_H
#define PLC_ABI_H

#include <stdint.h>

#ifdef __cplusplus
extern "C" {
#endif

#define PLC_ABI_VERSION 3U
#define PLC_NO_OFFSET UINT32_MAX

#define PLC_TYPE_RAW  0U
#define PLC_TYPE_BOOL 1U
#define PLC_TYPE_TIME 2U

/* How to interpret the bytes of a PLC_TYPE_RAW value. */
#define PLC_KIND_SIGNED   0U
#define PLC_KIND_UNSIGNED 1U
#define PLC_KIND_FLOAT    2U

#define PLC_SHM_MAGIC       0x534F4654U
#define PLC_SHM_HEADER_SIZE 128U

/* MatIEC __IEC_FORCE_FLAG — значение должно совпадать. */
#define PLC_IEC_FLAG_FORCE 0x02U

typedef struct {
    const char *path;
    uint64_t stable_id;
    void *iec_value;
    volatile uint8_t *iec_flags;
    uint32_t type;
    uint32_t value_size;
    uint32_t output_offset;
    uint32_t output_sec_offset;
    uint32_t output_nsec_offset;
    uint32_t input_offset;
    uint32_t value_kind;
    uint32_t reserved1;
} PlcVariableDescriptor;

/* Exported by IEC library: */
extern PlcVariableDescriptor plc_variable_descriptors[];
extern const uint32_t plc_variable_descriptor_count;
extern const uint32_t plc_shm_required_size;
extern const uint32_t plc_shm_generation;
extern const uint32_t plc_force_table_offset;
extern const uint32_t plc_cmd_ring_offset;
extern const uint32_t plc_cmd_ring_capacity;
extern const uint32_t plc_restore_flags_offset;

void config_init__(void);
void config_run__(unsigned long tick);
void plc_variables_init(void);

#ifdef __cplusplus
}
#endif

#endif