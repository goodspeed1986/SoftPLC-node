#ifndef PLC_SHM_INTERNAL_H
#define PLC_SHM_INTERNAL_H

#include <stdint.h>
#include <stdatomic.h>
#include "plc_abi.h"

#ifdef __cplusplus
extern "C" {
#endif

#define PLC_STATE_INIT    1U
#define PLC_STATE_RUN     2U
#define PLC_STATE_PAUSED  3U
#define PLC_STATE_STOPPED 4U

#define PLC_CMD_NOP        0U
#define PLC_CMD_WRITE_VAR  1U
#define PLC_CMD_RESET_DIAG 2U
#define PLC_CMD_PAUSE      3U
#define PLC_CMD_RESUME     4U

typedef struct {
    uint32_t magic;
    uint32_t abi_version;
    uint32_t header_size;
    uint32_t total_size;
    uint32_t descriptor_count;
    uint32_t generation;

    _Atomic uint32_t out_seq;            /* odd = output image writing */
    _Atomic uint32_t last_scan_us;
    _Atomic uint32_t max_scan_us;
    _Atomic uint32_t overrun_count;
    _Atomic uint32_t target_cycle_us;
    _Atomic int32_t  last_jitter_us;
    _Atomic uint32_t cmd_flags;          /* bit0 = reset diag */
    _Atomic uint32_t runtime_state;
    _Atomic uint64_t scan_heartbeat;

    uint32_t force_table_offset;
    uint32_t force_entry_size;           /* 32 */
    uint32_t cmd_ring_offset;
    uint32_t cmd_ring_capacity;
    uint32_t cmd_ring_entry_size;        /* 32 */
    uint32_t restore_flags_offset;
    uint32_t reserved[10];
} PlcSharedMemory;                       /* 128 bytes, 8-aligned */

typedef struct {
    _Atomic uint64_t seq;        /* odd = update in progress */
    _Atomic uint32_t flag;       /* 0=off, 1=on */
    uint32_t         pad;
    _Atomic uint64_t value_lo;   /* first 8 bytes */
    _Atomic uint64_t value_hi;   /* next 8 bytes (TIME), else 0 */
} PlcForceEntry;                 /* 32 bytes */

typedef struct {
    _Atomic uint64_t head;       /* consumer (scan) advances */
    _Atomic uint64_t tail;       /* producer (Node) advances */
    uint32_t capacity;
    uint32_t entry_size;
    uint32_t pad[4];
} PlcCmdRingHeader;              /* 32 bytes */

typedef struct {
    uint32_t opcode;
    uint32_t desc_index;
    uint64_t value_lo;
    uint64_t value_hi;
    uint64_t pad;
} PlcCmdEntry;                   /* 32 bytes */

/* Public API shm-модуля (внутренний для N-API модуля) */
int  plc_shm_create(void *buf, uint32_t size, uint32_t desc_count,
                    uint32_t generation,
                    uint32_t force_table_offset, uint32_t force_entry_size,
                    uint32_t cmd_ring_offset, uint32_t cmd_ring_capacity,
                    uint32_t restore_flags_offset);
void plc_shm_destroy(void);

PlcSharedMemory *plc_shm_header(void);
uint8_t         *plc_shm_base(void);

/* Output publishing (scan thread): seqlock over the whole image */
void plc_shm_output_begin(void);
void plc_shm_output_end(void);

/* Output reading (Node): retry loop, returns 0 on success */
int  plc_shm_output_read_all(void *dst, uint32_t size);

/* Command ring */
int  plc_shm_cmd_push(uint32_t opcode, uint32_t desc_index,
                      uint64_t value_lo, uint64_t value_hi);
int  plc_shm_cmd_pop(PlcCmdEntry *out);

/* Force table (seq-protected) */
void plc_shm_force_set(uint32_t force_index, int enabled,
                       uint64_t value_lo, uint64_t value_hi);
int  plc_shm_force_get(uint32_t force_index, int *enabled,
                       uint64_t *value_lo, uint64_t *value_hi);

/* Diagnostics */
void     plc_shm_heartbeat(void);
uint64_t plc_shm_get_heartbeat(void);
void     plc_shm_update_scan_time(uint64_t elapsed_ns, uint64_t cycle_ns);
void     plc_shm_set_state(uint32_t state);
uint32_t plc_shm_get_state(void);

#ifdef __cplusplus
}
#endif

#endif