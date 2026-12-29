#ifndef PLC_SHM_INTERNAL_H
#define PLC_SHM_INTERNAL_H

/* C++ <atomic> only: mixing it with <stdatomic.h> does not build before C++23. */
#include <atomic>
#include <stdint.h>
#include "plc_abi.h"

#define PLC_STATE_INIT    1U
#define PLC_STATE_RUN     2U
#define PLC_STATE_PAUSED  3U
#define PLC_STATE_STOPPED 4U

#define PLC_CMD_WRITE_VAR  1U
#define PLC_CMD_RESET_DIAG 2U

struct PlcSharedMemory {
    uint32_t magic;
    uint32_t abi_version;
    uint32_t header_size;
    uint32_t total_size;
    uint32_t descriptor_count;
    uint32_t generation;

    std::atomic<uint32_t> out_seq;   /* odd = output image is being written */
    std::atomic<uint32_t> last_scan_us;
    std::atomic<uint32_t> max_scan_us;
    std::atomic<uint32_t> overrun_count;
    std::atomic<uint32_t> target_cycle_us;
    std::atomic<int32_t>  last_jitter_us;
    std::atomic<uint32_t> runtime_state;
    std::atomic<uint64_t> scan_heartbeat;

    uint32_t force_table_offset;
    uint32_t cmd_ring_offset;
    uint32_t cmd_ring_capacity;
};
static_assert(sizeof(PlcSharedMemory) <= PLC_SHM_HEADER_SIZE, "header too large");

struct PlcForceEntry {
    std::atomic<uint64_t> seq;       /* odd = update in progress */
    std::atomic<uint32_t> flag;
    uint32_t pad;
    std::atomic<uint64_t> value_lo;
    std::atomic<uint64_t> value_hi;
};
static_assert(sizeof(PlcForceEntry) == 32, "force entry must match codegen.js");

struct PlcCmdRingHeader {
    std::atomic<uint64_t> head;      /* consumer (scan) */
    std::atomic<uint64_t> tail;      /* producer (Node) */
    uint32_t capacity;
    uint32_t pad[3];
};
static_assert(sizeof(PlcCmdRingHeader) == 32, "ring header must match codegen.js");

struct PlcCmdEntry {
    uint32_t opcode;
    uint32_t desc_index;
    uint64_t value_lo;
    uint64_t value_hi;
    uint64_t pad;
};
static_assert(sizeof(PlcCmdEntry) == 32, "command must match codegen.js");

struct IecBundle;
void plc_shm_init(uint8_t *mem, const IecBundle &iec);
static inline PlcSharedMemory *plc_shm_header(uint8_t *mem) { return (PlcSharedMemory *)mem; }

void plc_shm_output_begin(uint8_t *mem);
void plc_shm_output_end(uint8_t *mem);
/* Copies [header size, end) of the image into dst + header size. 0 on success. */
int  plc_shm_output_read(uint8_t *mem, uint8_t *dst, uint32_t end);

int  plc_shm_cmd_push(uint8_t *mem, uint32_t opcode, uint32_t desc_index, uint64_t lo, uint64_t hi);
int  plc_shm_cmd_pop(uint8_t *mem, PlcCmdEntry *out);

void plc_shm_force_set(uint8_t *mem, uint32_t index, int enabled, uint64_t lo, uint64_t hi);
int  plc_shm_force_get(uint8_t *mem, uint32_t index, int *enabled, uint64_t *lo, uint64_t *hi);

#endif
