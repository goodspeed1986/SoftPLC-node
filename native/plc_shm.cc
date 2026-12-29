#include "plc_shm_internal.h"
#include "plc_iec_bundle.h"
#include <chrono>
#include <cstring>
#include <new>
#include <thread>

static PlcForceEntry *force_table(uint8_t *mem) {
    return (PlcForceEntry *)(mem + plc_shm_header(mem)->force_table_offset);
}
static PlcCmdRingHeader *cmd_ring(uint8_t *mem) {
    return (PlcCmdRingHeader *)(mem + plc_shm_header(mem)->cmd_ring_offset);
}
static PlcCmdEntry *cmd_entries(uint8_t *mem) {
    return (PlcCmdEntry *)((uint8_t *)cmd_ring(mem) + sizeof(PlcCmdRingHeader));
}

void plc_shm_init(uint8_t *mem, const IecBundle &iec) {
    PlcSharedMemory *h = new (mem) PlcSharedMemory();
    h->magic = PLC_SHM_MAGIC;
    h->abi_version = PLC_ABI_VERSION;
    h->header_size = PLC_SHM_HEADER_SIZE;
    h->total_size = iec.shm_required_size;
    h->descriptor_count = iec.descriptor_count;
    h->generation = iec.generation;
    h->force_table_offset = iec.force_table_offset;
    h->cmd_ring_offset = iec.cmd_ring_offset;
    h->cmd_ring_capacity = iec.cmd_ring_capacity;
    h->runtime_state.store(PLC_STATE_INIT);
    h->target_cycle_us.store((uint32_t)(iec.cycle_ns / 1000ULL));
    for (uint32_t i = 0; i < iec.descriptor_count; ++i) new (&force_table(mem)[i]) PlcForceEntry();
    PlcCmdRingHeader *r = new (cmd_ring(mem)) PlcCmdRingHeader();
    r->capacity = iec.cmd_ring_capacity;
}

/* ---------- Seqlock output image ---------- */

void plc_shm_output_begin(uint8_t *mem) {
    plc_shm_header(mem)->out_seq.fetch_add(1, std::memory_order_relaxed);
    std::atomic_thread_fence(std::memory_order_release);
}

void plc_shm_output_end(uint8_t *mem) {
    plc_shm_header(mem)->out_seq.fetch_add(1, std::memory_order_release);
}

int plc_shm_output_read(uint8_t *mem, uint8_t *dst, uint32_t end) {
    PlcSharedMemory *h = plc_shm_header(mem);
    /* Only the reader waits; the pauses let a publication finish. */
    for (int attempt = 0; attempt < 1000; ++attempt) {
        uint32_t s1 = h->out_seq.load(std::memory_order_acquire);
        if (!(s1 & 1U)) {
            memcpy(dst + PLC_SHM_HEADER_SIZE, mem + PLC_SHM_HEADER_SIZE, end - PLC_SHM_HEADER_SIZE);
            std::atomic_thread_fence(std::memory_order_acquire);
            if (h->out_seq.load(std::memory_order_relaxed) == s1) return 0;
        }
        std::this_thread::sleep_for(std::chrono::microseconds(50));
    }
    return -1;
}

/* ---------- SPSC command ring ---------- */

int plc_shm_cmd_push(uint8_t *mem, uint32_t opcode, uint32_t desc_index, uint64_t lo, uint64_t hi) {
    PlcCmdRingHeader *r = cmd_ring(mem);
    uint64_t tail = r->tail.load(std::memory_order_relaxed);
    if (tail - r->head.load(std::memory_order_acquire) >= r->capacity) return -1;
    cmd_entries(mem)[tail % r->capacity] = PlcCmdEntry{opcode, desc_index, lo, hi, 0};
    r->tail.store(tail + 1, std::memory_order_release);
    return 0;
}

int plc_shm_cmd_pop(uint8_t *mem, PlcCmdEntry *out) {
    PlcCmdRingHeader *r = cmd_ring(mem);
    uint64_t head = r->head.load(std::memory_order_relaxed);
    if (head == r->tail.load(std::memory_order_acquire)) return -1;
    *out = cmd_entries(mem)[head % r->capacity];
    r->head.store(head + 1, std::memory_order_release);
    return 0;
}

/* ---------- Force table ---------- */

void plc_shm_force_set(uint8_t *mem, uint32_t index, int enabled, uint64_t lo, uint64_t hi) {
    PlcForceEntry *f = &force_table(mem)[index];
    f->seq.fetch_add(1, std::memory_order_acq_rel);
    f->value_lo.store(lo, std::memory_order_relaxed);
    f->value_hi.store(hi, std::memory_order_relaxed);
    f->flag.store(enabled ? 1U : 0U, std::memory_order_relaxed);
    f->seq.fetch_add(1, std::memory_order_release);
}

int plc_shm_force_get(uint8_t *mem, uint32_t index, int *enabled, uint64_t *lo, uint64_t *hi) {
    PlcForceEntry *f = &force_table(mem)[index];
    for (int attempt = 0; attempt < 8; ++attempt) {
        uint64_t s1 = f->seq.load(std::memory_order_acquire);
        if (s1 & 1ULL) continue;
        uint32_t flag = f->flag.load(std::memory_order_relaxed);
        uint64_t l = f->value_lo.load(std::memory_order_relaxed);
        uint64_t h = f->value_hi.load(std::memory_order_relaxed);
        std::atomic_thread_fence(std::memory_order_acquire);
        if (f->seq.load(std::memory_order_relaxed) == s1) {
            *enabled = flag != 0;
            *lo = l;
            *hi = h;
            return 0;
        }
    }
    return -1; /* keep the previous state until the next scan */
}
