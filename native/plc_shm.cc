#include "plc_shm_internal.h"
#include <string.h>
#if defined(_WIN32)
  #include <windows.h>
  static inline void reader_wait() { Sleep(1); }
#else
  #include <unistd.h>
  static inline void reader_wait() { usleep(50); }
#endif

#if defined(_MSC_VER)
  #include <intrin.h>
  static inline void cpu_relax() { _mm_pause(); }
#elif defined(__aarch64__)
  static inline void cpu_relax() { __asm__ __volatile__("yield"); }
#else
  static inline void cpu_relax() { __asm__ __volatile__("" ::: "memory"); }
#endif

static uint8_t *g_base = nullptr;

static inline PlcSharedMemory *hdr() { return (PlcSharedMemory *)g_base; }
static inline uint8_t *out_image() { return g_base + PLC_SHM_HEADER_SIZE; }
static inline PlcForceEntry *force_table() {
    return (PlcForceEntry *)(g_base + hdr()->force_table_offset);
}
static inline PlcCmdRingHeader *cmd_ring() {
    return (PlcCmdRingHeader *)(g_base + hdr()->cmd_ring_offset);
}
static inline PlcCmdEntry *cmd_ring_entries() {
    return (PlcCmdEntry *)(g_base + hdr()->cmd_ring_offset + sizeof(PlcCmdRingHeader));
}

extern "C" {

PlcSharedMemory *plc_shm_header(void) { return hdr(); }
uint8_t         *plc_shm_base(void)   { return g_base; }

int plc_shm_create(void *buf, uint32_t size, uint32_t desc_count,
                   uint32_t generation,
                   uint32_t force_table_offset, uint32_t force_entry_size,
                   uint32_t cmd_ring_offset, uint32_t cmd_ring_capacity,
                   uint32_t restore_flags_offset) {
    if (!buf || size < PLC_SHM_HEADER_SIZE) return -1;
    memset(buf, 0, PLC_SHM_HEADER_SIZE);
    g_base = (uint8_t *)buf;

    PlcSharedMemory *h = hdr();
    h->magic = PLC_SHM_MAGIC;
    h->abi_version = PLC_ABI_VERSION;
    h->header_size = PLC_SHM_HEADER_SIZE;
    h->total_size = size;
    h->descriptor_count = desc_count;
    h->generation = generation;
    atomic_store_explicit(&h->out_seq, 0, memory_order_relaxed);
    atomic_store_explicit(&h->runtime_state, PLC_STATE_INIT, memory_order_relaxed);
    atomic_store_explicit(&h->target_cycle_us, 10000, memory_order_relaxed);
    atomic_store_explicit(&h->scan_heartbeat, 0, memory_order_relaxed);

    h->force_table_offset = force_table_offset;
    h->force_entry_size = force_entry_size;
    h->cmd_ring_offset = cmd_ring_offset;
    h->cmd_ring_capacity = cmd_ring_capacity;
    h->cmd_ring_entry_size = sizeof(PlcCmdEntry);
    h->restore_flags_offset = restore_flags_offset;

    /* Zero the ring header so head=tail=0. */
    PlcCmdRingHeader *r = cmd_ring();
    r->capacity = cmd_ring_capacity;
    r->entry_size = sizeof(PlcCmdEntry);
    atomic_store_explicit(&r->head, 0, memory_order_relaxed);
    atomic_store_explicit(&r->tail, 0, memory_order_relaxed);
    return 0;
}

void plc_shm_destroy(void) { g_base = nullptr; }

/* ---------- Seqlock output image ---------- */

void plc_shm_output_begin(void) {
    PlcSharedMemory *h = hdr();
    atomic_fetch_add_explicit(&h->out_seq, 1, memory_order_relaxed);
    atomic_thread_fence(memory_order_release);
}

void plc_shm_output_end(void) {
    PlcSharedMemory *h = hdr();
    atomic_thread_fence(memory_order_release);
    atomic_fetch_add_explicit(&h->out_seq, 1, memory_order_relaxed);
}

int plc_shm_output_read_all(void *dst, uint32_t size) {
    PlcSharedMemory *h = hdr();
    /* Only the reader (Node) waits; the scan thread is never blocked.
     * The pauses let a publication that is in progress finish. */
    for (int attempt = 0; attempt < 1000; ++attempt) {
        uint32_t s1 = atomic_load_explicit(&h->out_seq, memory_order_acquire);
        if (!(s1 & 1U)) {
            memcpy((uint8_t *)dst + PLC_SHM_HEADER_SIZE, out_image(), size);
            atomic_thread_fence(memory_order_acquire);
            if (atomic_load_explicit(&h->out_seq, memory_order_relaxed) == s1) return 0;
        }
        reader_wait();
    }
    return -1; /* at least 50 ms without a stable image: the scan thread is stuck */
}

/* ---------- SPSC command ring ---------- */

int plc_shm_cmd_push(uint32_t opcode, uint32_t desc_index,
                     uint64_t value_lo, uint64_t value_hi) {
    PlcCmdRingHeader *r = cmd_ring();
    uint64_t tail = atomic_load_explicit(&r->tail, memory_order_relaxed);
    uint64_t head = atomic_load_explicit(&r->head, memory_order_acquire);
    if (tail - head >= r->capacity) return -1;
    PlcCmdEntry *e = &cmd_ring_entries()[tail % r->capacity];
    e->opcode = opcode;
    e->desc_index = desc_index;
    e->value_lo = value_lo;
    e->value_hi = value_hi;
    e->pad = 0;
    atomic_store_explicit(&r->tail, tail + 1, memory_order_release);
    return 0;
}

int plc_shm_cmd_pop(PlcCmdEntry *out) {
    PlcCmdRingHeader *r = cmd_ring();
    uint64_t head = atomic_load_explicit(&r->head, memory_order_relaxed);
    uint64_t tail = atomic_load_explicit(&r->tail, memory_order_acquire);
    if (head == tail) return -1;
    PlcCmdEntry *e = &cmd_ring_entries()[head % r->capacity];
    *out = *e;
    atomic_store_explicit(&r->head, head + 1, memory_order_release);
    return 0;
}

/* ---------- Force table (seq-protected per entry) ---------- */

void plc_shm_force_set(uint32_t force_index, int enabled,
                       uint64_t value_lo, uint64_t value_hi) {
    PlcForceEntry *f = &force_table()[force_index];
    /* odd → update → even */
    atomic_fetch_add_explicit(&f->seq, 1, memory_order_release);
    atomic_store_explicit(&f->value_lo, value_lo, memory_order_relaxed);
    atomic_store_explicit(&f->value_hi, value_hi, memory_order_relaxed);
    atomic_store_explicit(&f->flag, enabled ? 1U : 0U, memory_order_release);
    atomic_fetch_add_explicit(&f->seq, 1, memory_order_release);
}

int plc_shm_force_get(uint32_t force_index, int *enabled,
                      uint64_t *value_lo, uint64_t *value_hi) {
    PlcForceEntry *f = &force_table()[force_index];
    for (int attempt = 0; attempt < 8; ++attempt) {
        uint64_t s1 = atomic_load_explicit(&f->seq, memory_order_acquire);
        if (s1 & 1ULL) { cpu_relax(); continue; }
        uint32_t flag = atomic_load_explicit(&f->flag, memory_order_relaxed);
        uint64_t lo = atomic_load_explicit(&f->value_lo, memory_order_relaxed);
        uint64_t hi = atomic_load_explicit(&f->value_hi, memory_order_relaxed);
        uint64_t s2 = atomic_load_explicit(&f->seq, memory_order_relaxed);
        if (s1 == s2) {
            *enabled = (flag != 0);
            *value_lo = lo;
            *value_hi = hi;
            return 0;
        }
    }
    return -1;
}

/* ---------- Diagnostics ---------- */

void plc_shm_heartbeat(void) {
    atomic_store_explicit(&hdr()->scan_heartbeat, plc_shm_get_heartbeat() + 1,
                          memory_order_release);
}
uint64_t plc_shm_get_heartbeat(void) {
    return atomic_load_explicit(&hdr()->scan_heartbeat, memory_order_acquire);
}
void plc_shm_set_state(uint32_t s) {
    atomic_store_explicit(&hdr()->runtime_state, s, memory_order_release);
}
uint32_t plc_shm_get_state(void) {
    return atomic_load_explicit(&hdr()->runtime_state, memory_order_acquire);
}
void plc_shm_update_scan_time(uint64_t elapsed_ns, uint64_t cycle_ns) {
    PlcSharedMemory *h = hdr();
    uint32_t us = (uint32_t)(elapsed_ns / 1000ULL);
    atomic_store_explicit(&h->last_scan_us, us, memory_order_relaxed);
    uint32_t prev = atomic_load_explicit(&h->max_scan_us, memory_order_relaxed);
    if (us > prev) atomic_store_explicit(&h->max_scan_us, us, memory_order_relaxed);
    if (elapsed_ns > cycle_ns) {
        atomic_fetch_add_explicit(&h->overrun_count, 1U, memory_order_relaxed);
    }
}

} // extern "C"