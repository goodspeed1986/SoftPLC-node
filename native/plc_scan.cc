#include "plc_shm_internal.h"
#include <cstring>
#include <cstdio>
#include <ctime>
#include <cerrno>
#include <cstdint>
#include <cstdlib> /* no C++ containers: libc++ <atomic> clashes with <stdatomic.h> */
#include "plc_iec_bundle.h"

#if defined(_WIN32)
#include <windows.h>
static HANDLE g_thread = nullptr;
#else
#include <pthread.h>
#include <sched.h>
#include <unistd.h>
#if defined(__linux__)
#include <sys/mman.h>
#include <link.h>
#elif defined(__APPLE__)
#include <sys/mman.h>
#include <dlfcn.h>
#include <mach/mach_time.h>
#include <mach-o/dyld.h>
#include <mach-o/loader.h>
#endif
static pthread_t g_thread;
#endif

#ifndef PLC_SCAN_STACK_SIZE
#define PLC_SCAN_STACK_SIZE (1024U * 1024U)
#endif

extern IecBundle *plc_iec_current(void);

static volatile bool g_running = false;
static volatile bool g_paused = false;
static volatile bool g_thread_started = false;
static unsigned long g_tick = 0;
static volatile int g_rt_flags = 0;

static uint64_t now_ns()
{
#if defined(_WIN32)
    LARGE_INTEGER f, c;
    QueryPerformanceFrequency(&f);
    QueryPerformanceCounter(&c);
    return (uint64_t)((double)c.QuadPart * 1e9 / (double)f.QuadPart);
#elif defined(__APPLE__)
    static mach_timebase_info_data_t tb = {0, 0};
    if (tb.denom == 0)
        mach_timebase_info(&tb);
    return (uint64_t)mach_absolute_time() * tb.numer / tb.denom;
#else
    struct timespec ts;
    clock_gettime(CLOCK_MONOTONIC, &ts);
    return (uint64_t)ts.tv_sec * 1000000000ULL + (uint64_t)ts.tv_nsec;
#endif
}

/* Values as they were before Force, restored on Unforce. Sized in
 * plc_scan_start(), so the scan thread never allocates. */
static uint64_t *g_before_force = nullptr;
static uint8_t *g_is_forced = nullptr;

/* ---------- Apply force to IEC variable ---------- */

static void apply_force_one(uint32_t descriptor_index, const PlcVariableDescriptor *d)
{
    if (d->type == PLC_TYPE_TIME)
        return;
    int enabled = 0;
    uint64_t lo = 0, hi = 0;
    if (plc_shm_force_get(descriptor_index, &enabled, &lo, &hi) != 0)
        return;
    if (enabled)
    {
        if (!g_is_forced[descriptor_index])
        {
            memcpy(&g_before_force[descriptor_index], d->iec_value, d->value_size);
            g_is_forced[descriptor_index] = 1;
        }
        if (d->iec_flags)
            *d->iec_flags |= PLC_IEC_FLAG_FORCE;
        if (d->type == PLC_TYPE_BOOL)
        {
            *(uint8_t *)d->iec_value = (lo != 0) ? 1 : 0;
        }
        else
        {
            memcpy(d->iec_value, &lo, d->value_size);
        }
    }
    else
    {
        if (g_is_forced[descriptor_index])
        {
            /* If the program computes this variable, it overwrites it anyway. */
            memcpy(d->iec_value, &g_before_force[descriptor_index], d->value_size);
            g_is_forced[descriptor_index] = 0;
        }
        if (d->iec_flags)
            *d->iec_flags &= (uint8_t)~PLC_IEC_FLAG_FORCE;
    }
}

/* ---------- Publish one field into output image ---------- */

static void publish_one(const PlcVariableDescriptor *d)
{
    uint8_t *img = plc_shm_base();
    if (d->type == PLC_TYPE_TIME)
    {
        struct
        {
            int64_t sec;
            int64_t nsec;
        } t;
        memcpy(&t, d->iec_value, sizeof(t) < d->value_size ? sizeof(t) : d->value_size);
        atomic_store_explicit((_Atomic uint64_t *)(img + d->output_sec_offset),
                              (uint64_t)t.sec, memory_order_relaxed);
        atomic_store_explicit((_Atomic uint64_t *)(img + d->output_nsec_offset),
                              (uint64_t)t.nsec, memory_order_relaxed);
    }
    else if (d->type == PLC_TYPE_BOOL)
    {
        uint8_t v = *(uint8_t *)d->iec_value ? 1 : 0;
        atomic_store_explicit((_Atomic uint8_t *)(img + d->output_offset),
                              v, memory_order_relaxed);
    }
    else
    {
        switch (d->value_size)
        {
        case 1:
            atomic_store_explicit((_Atomic uint8_t *)(img + d->output_offset),
                                  *(uint8_t *)d->iec_value, memory_order_relaxed);
            break;
        case 2:
            atomic_store_explicit((_Atomic uint16_t *)(img + d->output_offset),
                                  *(uint16_t *)d->iec_value, memory_order_relaxed);
            break;
        case 4:
            atomic_store_explicit((_Atomic uint32_t *)(img + d->output_offset),
                                  *(uint32_t *)d->iec_value, memory_order_relaxed);
            break;
        case 8:
            atomic_store_explicit((_Atomic uint64_t *)(img + d->output_offset),
                                  *(uint64_t *)d->iec_value, memory_order_relaxed);
            break;
        default:
            memcpy(img + d->output_offset, d->iec_value, d->value_size);
            break;
        }
    }
}

/* ---------- Drain command ring ---------- */

static void drain_commands(IecBundle *b)
{
    PlcCmdEntry cmd;
    while (plc_shm_cmd_pop(&cmd) == 0)
    {
        switch (cmd.opcode)
        {
        case PLC_CMD_WRITE_VAR:
        {
            if (cmd.desc_index >= b->descriptor_count)
                break;
            const PlcVariableDescriptor *d = &b->descriptors[cmd.desc_index];
            if (d->type == PLC_TYPE_TIME)
            {
                struct
                {
                    int64_t sec;
                    int64_t nsec;
                } t = {
                    (int64_t)cmd.value_lo, (int64_t)cmd.value_hi};
                memcpy(d->iec_value, &t, d->value_size < sizeof(t) ? d->value_size : sizeof(t));
            }
            else
            {
                memcpy(d->iec_value, &cmd.value_lo, d->value_size);
            }
            break;
        }
        case PLC_CMD_RESET_DIAG:
        {
            PlcSharedMemory *h = plc_shm_header();
            atomic_store_explicit(&h->max_scan_us, 0, memory_order_relaxed);
            atomic_store_explicit(&h->overrun_count, 0, memory_order_relaxed);
            break;
        }
        default:
            break;
        }
    }
}

/* ---------- Scan loop ---------- */

static void scan_loop()
{
    const uint64_t cycle_ns = 10000000ULL; /* fixed 10 ms scan period */
    uint64_t next_ns = now_ns();

    while (g_running)
    {
        if (g_paused)
        {
            plc_shm_set_state(PLC_STATE_PAUSED); /* plc_scan_pause() waits for this */
#if defined(_WIN32)
            Sleep(1);
#else
            usleep(500);
#endif
            next_ns = now_ns();
            continue;
        }

        IecBundle *b = plc_iec_current();
        if (!b || !b->descriptors)
        {
            usleep(1000);
            continue;
        }

        uint64_t start = now_ns();
        int64_t jitter_us = (int64_t)((int64_t)start - (int64_t)next_ns) / 1000;

        PlcSharedMemory *h = plc_shm_header();
        atomic_store_explicit(&h->last_jitter_us, (int32_t)jitter_us, memory_order_relaxed);
        atomic_store_explicit(&h->target_cycle_us, (uint32_t)(cycle_ns / 1000ULL),
                              memory_order_relaxed);

        drain_commands(b);

        /* Apply force before logic */
        for (uint32_t i = 0; i < b->descriptor_count; ++i)
        {
            apply_force_one(i, &b->descriptors[i]);
        }

        /* Timers (TON, TOF, TP) read this clock. Same layout as MatIEC IEC_TIME. */
        struct { long tv_sec; long tv_nsec; } clock_value = {
            (long)(start / 1000000000ULL), (long)(start % 1000000000ULL)};
        memcpy(b->current_time, &clock_value, sizeof(clock_value));

        b->config_run(g_tick++);

        /* Re-apply force after logic */
        for (uint32_t i = 0; i < b->descriptor_count; ++i)
        {
            apply_force_one(i, &b->descriptors[i]);
        }

        /* Publish outputs (seqlock) */
        plc_shm_output_begin();
        for (uint32_t i = 0; i < b->descriptor_count; ++i)
        {
            publish_one(&b->descriptors[i]);
        }
        plc_shm_output_end();

        uint64_t end = now_ns();
        plc_shm_update_scan_time(end - start, cycle_ns);
        plc_shm_heartbeat();

        next_ns += cycle_ns;
        if (end > next_ns)
            next_ns = end + cycle_ns;

#if defined(_WIN32)
        uint64_t now = now_ns();
        if (next_ns > now)
        {
            DWORD ms = (DWORD)((next_ns - now) / 1000000ULL);
            if (ms > 0)
                Sleep(ms);
            while (now_ns() < next_ns)
            {
            }
        }
#elif defined(__APPLE__)
        uint64_t now = now_ns();
        if (next_ns > now)
        {
            uint64_t delta = next_ns - now;
            static mach_timebase_info_data_t tb = {0, 0};
            if (tb.denom == 0)
                mach_timebase_info(&tb);
            uint64_t abs_ticks = mach_absolute_time() + (delta * tb.denom) / tb.numer;
            mach_wait_until(abs_ticks);
        }
#else
        struct timespec ts = {
            (time_t)(next_ns / 1000000000ULL),
            (long)(next_ns % 1000000000ULL)};
        while (clock_nanosleep(CLOCK_MONOTONIC, TIMER_ABSTIME, &ts, nullptr) == EINTR)
        {
        }
#endif
    }
}

/* ---------- RT setup ---------- */

#if defined(__linux__)
static int mlock_phdr_cb(struct dl_phdr_info *info, size_t, void *data)
{
    uintptr_t me = *(uintptr_t *)data;
    int mine = 0;
    for (int i = 0; i < info->dlpi_phnum; ++i)
    {
        if (info->dlpi_phdr[i].p_type != PT_LOAD)
            continue;
        uintptr_t s = info->dlpi_addr + info->dlpi_phdr[i].p_vaddr;
        if (me >= s && me < s + info->dlpi_phdr[i].p_memsz)
        {
            mine = 1;
            break;
        }
    }
    if (!mine)
        return 0;
    for (int i = 0; i < info->dlpi_phnum; ++i)
    {
        if (info->dlpi_phdr[i].p_type != PT_LOAD)
            continue;
        if (mlock((void *)(info->dlpi_addr + info->dlpi_phdr[i].p_vaddr),
                  info->dlpi_phdr[i].p_memsz) != 0)
            return -1;
    }
    return 1;
}
static int mlock_module(const void *address)
{
    uintptr_t me = (uintptr_t)address;
    return dl_iterate_phdr(mlock_phdr_cb, &me) > 0 ? 0 : -1;
}
#elif defined(__APPLE__)
static int mlock_module(const void *address)
{
    Dl_info info;
    if (!dladdr(address, &info) || !info.dli_fbase)
        return -1;
    const struct mach_header_64 *mh = (const struct mach_header_64 *)info.dli_fbase;
    if (mh->magic != MH_MAGIC_64)
        return -1;
    intptr_t slide = 0;
    const struct load_command *lc = (const struct load_command *)(mh + 1);
    for (uint32_t i = 0; i < mh->ncmds; ++i)
    {
        if (lc->cmd == LC_SEGMENT_64)
        {
            const struct segment_command_64 *seg = (const struct segment_command_64 *)lc;
            if (strcmp(seg->segname, "__TEXT") == 0)
            {
                slide = (intptr_t)info.dli_fbase - (intptr_t)seg->vmaddr;
                break;
            }
        }
        lc = (const struct load_command *)((const char *)lc + lc->cmdsize);
    }
    int locked = 0;
    lc = (const struct load_command *)(mh + 1);
    for (uint32_t i = 0; i < mh->ncmds; ++i)
    {
        if (lc->cmd == LC_SEGMENT_64)
        {
            const struct segment_command_64 *seg = (const struct segment_command_64 *)lc;
            if (seg->vmsize > 0 && (seg->initprot & 1))
            {
                void *addr = (void *)((uintptr_t)seg->vmaddr + (uintptr_t)slide);
                if (mlock(addr, (size_t)seg->vmsize) == 0)
                    ++locked;
            }
        }
        lc = (const struct load_command *)((const char *)lc + lc->cmdsize);
    }
    return locked > 0 ? 0 : -1;
}
#else
static int mlock_module(const void *) { return -1; }
#endif

/* The exchange buffer and the user program (code and variables). Locked from
 * the Node thread before the scan thread starts. */
static volatile int g_mem_flags = 0; /* 16: shm, 32: program */
static void *g_locked_shm = nullptr;
static size_t g_locked_shm_size = 0;

static void rt_setup()
{
#if defined(__linux__) || defined(__APPLE__)
    struct sched_param p;
    memset(&p, 0, sizeof(p));
    p.sched_priority = 80;
    if (pthread_setschedparam(pthread_self(), SCHED_FIFO, &p) == 0)
        g_rt_flags |= 1;
    if (mlock_module((const void *)&rt_setup) == 0)
        g_rt_flags |= 8;
#endif
}

#if defined(_WIN32)
static DWORD WINAPI thread_entry(LPVOID)
{
    scan_loop();
    return 0;
}
#else
static void *thread_entry(void *)
{
#if defined(__linux__)
    pthread_attr_t a;
    void *sa = nullptr;
    size_t ss = 0;
    if (pthread_getattr_np(pthread_self(), &a) == 0)
    {
        if (pthread_attr_getstack(&a, &sa, &ss) == 0 && sa && ss > 0)
        {
            if (mlock(sa, ss) == 0)
                g_rt_flags |= 2;
        }
        pthread_attr_destroy(&a);
    }
#elif defined(__APPLE__)
    void *top = pthread_get_stackaddr_np(pthread_self());
    size_t ss = pthread_get_stacksize_np(pthread_self());
    if (top && ss > 0)
    {
        uintptr_t t = (uintptr_t)top, b = t - ss;
        long pg = sysconf(_SC_PAGESIZE);
        if (pg > 0)
        {
            b &= ~(uintptr_t)(pg - 1);
            t = (t + (uintptr_t)pg - 1) & ~(uintptr_t)(pg - 1);
        }
        if (t > b && mlock((void *)b, (size_t)(t - b)) == 0)
            g_rt_flags |= 2;
    }
#endif
    rt_setup();
    scan_loop();
    return nullptr;
}
#endif

extern "C"
{

    int plc_scan_start()
    {
        if (g_running || g_thread_started)
            return 0;
        g_running = true;
        g_paused = false;
        g_tick = 0;
        plc_shm_set_state(PLC_STATE_RUN);

        /* Call IEC init before first cycle. */
        IecBundle *b = plc_iec_current();
        if (b && b->config_init)
            b->config_init();
        if (b && b->variables_init)
            b->variables_init();
        g_mem_flags &= ~32;
#if defined(__linux__) || defined(__APPLE__)
        /* Old libraries stay locked: they are never unloaded and are a few KB. */
        if (b && b->config_run && mlock_module((const void *)b->config_run) == 0)
            g_mem_flags |= 32;
#endif
        free(g_before_force);
        free(g_is_forced);
        size_t count = b ? b->descriptor_count : 0;
        g_before_force = (uint64_t *)calloc(count, sizeof(uint64_t));
        g_is_forced = (uint8_t *)calloc(count, 1);
        if (count && (!g_before_force || !g_is_forced))
        {
            g_running = false;
            return -1;
        }

#if defined(_WIN32)
        g_thread = CreateThread(nullptr, 0, thread_entry, nullptr, 0, nullptr);
        if (!g_thread)
        {
            g_running = false;
            return -1;
        }
        SetThreadPriority(g_thread, THREAD_PRIORITY_HIGHEST);
#else
        pthread_attr_t attr;
        int have = (pthread_attr_init(&attr) == 0);
        if (have)
            pthread_attr_setstacksize(&attr, PLC_SCAN_STACK_SIZE);
        int rc = pthread_create(&g_thread, have ? &attr : nullptr, thread_entry, nullptr);
        if (have)
            pthread_attr_destroy(&attr);
        if (rc != 0)
        {
            g_running = false;
            return -1;
        }
#endif
        g_thread_started = true;
        return 0;
    }

    int plc_scan_pause()
    {
        if (!g_thread_started)
            return 0;
        g_paused = true;
        uint64_t t0 = now_ns();
        while (now_ns() - t0 < 5000000000ULL)
        {
            if (plc_shm_get_state() == PLC_STATE_PAUSED)
                return 1;
#if defined(_WIN32)
            Sleep(0);
#else
            sched_yield();
#endif
        }
        g_paused = false;
        return 0;
    }

    void plc_scan_resume()
    {
        g_paused = false;
        plc_shm_set_state(PLC_STATE_RUN);
    }

    void plc_scan_stop()
    {
        if (!g_running)
            return;
        g_running = false;
        g_paused = false;
#if defined(_WIN32)
        if (g_thread)
        {
            WaitForSingleObject(g_thread, INFINITE);
            CloseHandle(g_thread);
            g_thread = nullptr;
        }
#else
        if (g_thread_started)
            pthread_join(g_thread, nullptr);
#endif
        g_thread_started = false;
        plc_shm_set_state(PLC_STATE_STOPPED);
    }

    int plc_scan_is_running() { return g_running && g_thread_started; }
    int plc_rt_status() { return g_rt_flags | g_mem_flags; }

    void plc_rt_lock_shm(void *addr, size_t size)
    {
#if defined(__linux__) || defined(__APPLE__)
        if (mlock(addr, size) == 0)
        {
            g_locked_shm = addr;
            g_locked_shm_size = size;
            g_mem_flags |= 16;
        }
#else
        (void)addr;
        (void)size;
#endif
    }

    void plc_rt_unlock_shm()
    {
#if defined(__linux__) || defined(__APPLE__)
        if (g_locked_shm)
            munlock(g_locked_shm, g_locked_shm_size);
#endif
        g_locked_shm = nullptr;
        g_mem_flags &= ~16;
    }

} // extern "C"