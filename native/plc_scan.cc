/* Scan thread: cycle, Force, commands and the switch to a new program. */
#include "plc_shm_internal.h"
#include "plc_iec_bundle.h"
#include "plc_scan.h"
#include <cerrno>
#include <chrono>
#include <cstdint>
#include <cstring>
#include <ctime>
#include <thread>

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

/* g_current changes only in the scan thread (or here while it is not running). */
static std::atomic<PlcProgram *> g_current{nullptr};
static std::atomic<PlcProgram *> g_pending{nullptr};
static std::atomic<bool> g_running{false};
static std::atomic<bool> g_paused{false};
static std::atomic<bool> g_pause_ack{false};
static std::atomic<int> g_rt_flags{0};
static std::atomic<int> g_mem_flags{0}; /* 16: shm, 32: program */
static bool g_thread_started = false;   /* Node thread only */
static unsigned long g_tick = 0;

static uint64_t now_ns()
{
    return (uint64_t)std::chrono::duration_cast<std::chrono::nanoseconds>(
               std::chrono::steady_clock::now().time_since_epoch()).count();
}

static void apply_force_one(PlcProgram *p, uint32_t i)
{
    const PlcVariableDescriptor *d = &p->iec.descriptors[i];
    if (d->type == PLC_TYPE_TIME)
        return;
    int enabled = 0;
    uint64_t lo = 0, hi = 0;
    if (plc_shm_force_get(p->mem, i, &enabled, &lo, &hi) != 0)
        return;
    if (enabled)
    {
        if (!p->is_forced[i])
        {
            memcpy(&p->before_force[i], d->iec_value, d->value_size);
            p->is_forced[i] = 1;
        }
        if (d->iec_flags)
            *d->iec_flags |= PLC_IEC_FLAG_FORCE;
        if (d->type == PLC_TYPE_BOOL)
            *(uint8_t *)d->iec_value = lo != 0;
        else
            memcpy(d->iec_value, &lo, d->value_size);
    }
    else
    {
        if (p->is_forced[i])
        {
            memcpy(d->iec_value, &p->before_force[i], d->value_size);
            p->is_forced[i] = 0;
        }
        if (d->iec_flags)
            *d->iec_flags &= (uint8_t)~PLC_IEC_FLAG_FORCE;
    }
}

static void publish(PlcProgram *p)
{
    plc_shm_output_begin(p->mem);
    for (uint32_t i = 0; i < p->iec.descriptor_count; ++i)
    {
        const PlcVariableDescriptor *d = &p->iec.descriptors[i];
        if (d->type == PLC_TYPE_TIME)
        {
            int64_t t[2] = {0, 0};
            memcpy(t, d->iec_value, d->value_size < sizeof(t) ? d->value_size : sizeof(t));
            memcpy(p->mem + d->output_sec_offset, &t[0], 8);
            memcpy(p->mem + d->output_nsec_offset, &t[1], 8);
        }
        else
        {
            memcpy(p->mem + d->output_offset, d->iec_value, d->value_size);
        }
    }
    plc_shm_output_end(p->mem);
}

static void drain_commands(PlcProgram *p)
{
    PlcCmdEntry cmd;
    while (plc_shm_cmd_pop(p->mem, &cmd) == 0)
    {
        if (cmd.opcode == PLC_CMD_WRITE_VAR && cmd.desc_index < p->iec.descriptor_count)
        {
            const PlcVariableDescriptor *d = &p->iec.descriptors[cmd.desc_index];
            if (d->type != PLC_TYPE_TIME)
                memcpy(d->iec_value, &cmd.value_lo, d->value_size);
        }
        else if (cmd.opcode == PLC_CMD_RESET_DIAG)
        {
            PlcSharedMemory *h = plc_shm_header(p->mem);
            h->max_scan_us.store(0);
            h->overrun_count.store(0);
        }
    }
}

/* Runs between two scans, so both programs are at rest. */
static void switch_program(PlcProgram *from, PlcProgram *to)
{
    drain_commands(from);
    for (const PlcMigration &m : to->migration)
    {
        const PlcVariableDescriptor *a = &from->iec.descriptors[m.from];
        const PlcVariableDescriptor *b = &to->iec.descriptors[m.to];
        memcpy(b->iec_value, a->iec_value, b->value_size); /* including TIME of timers */
        int enabled = 0;
        uint64_t lo = 0, hi = 0;
        if (b->type != PLC_TYPE_TIME && plc_shm_force_get(from->mem, m.from, &enabled, &lo, &hi) == 0 && enabled)
            plc_shm_force_set(to->mem, m.to, 1, lo, hi);
        to->before_force[m.to] = from->before_force[m.from];
        to->is_forced[m.to] = from->is_forced[m.from];
    }
    PlcSharedMemory *a = plc_shm_header(from->mem), *b = plc_shm_header(to->mem);
    b->max_scan_us.store(a->max_scan_us.load());
    b->overrun_count.store(a->overrun_count.load());
    b->scan_heartbeat.store(a->scan_heartbeat.load());
    b->runtime_state.store(a->runtime_state.load());
    publish(to);
}

static void take_pending()
{
    PlcProgram *next = g_pending.exchange(nullptr);
    if (next)
    {
        switch_program(g_current.load(), next);
        g_current.store(next);
    }
}

static void scan_loop()
{
    uint64_t next_ns = now_ns();

    while (g_running.load())
    {
        take_pending();
        PlcProgram *p = g_current.load();
        PlcSharedMemory *h = plc_shm_header(p->mem);

        if (g_paused.load())
        {
            h->runtime_state.store(PLC_STATE_PAUSED);
            g_pause_ack.store(true);
            std::this_thread::sleep_for(std::chrono::microseconds(500));
            next_ns = now_ns();
            continue;
        }

        const uint64_t cycle_ns = p->iec.cycle_ns;
        uint64_t start = now_ns();
        h->runtime_state.store(PLC_STATE_RUN);
        h->last_jitter_us.store((int32_t)(((int64_t)start - (int64_t)next_ns) / 1000));

        drain_commands(p);
        for (uint32_t i = 0; i < p->iec.descriptor_count; ++i)
            apply_force_one(p, i);

        /* Timers read this clock. Same layout as MatIEC IEC_TIME. */
        struct { long tv_sec; long tv_nsec; } clock_value = {
            (long)(start / 1000000000ULL), (long)(start % 1000000000ULL)};
        memcpy(p->iec.current_time, &clock_value, sizeof(clock_value));

        p->iec.config_run(g_tick++);

        for (uint32_t i = 0; i < p->iec.descriptor_count; ++i)
            apply_force_one(p, i);
        publish(p);

        uint64_t end = now_ns();
        uint32_t us = (uint32_t)((end - start) / 1000ULL);
        h->last_scan_us.store(us);
        if (us > h->max_scan_us.load())
            h->max_scan_us.store(us);
        if (end - start > cycle_ns)
            h->overrun_count.fetch_add(1);
        h->scan_heartbeat.fetch_add(1);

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
            static mach_timebase_info_data_t tb = {0, 0};
            if (tb.denom == 0)
                mach_timebase_info(&tb);
            mach_wait_until(mach_absolute_time() + ((next_ns - now) * tb.denom) / tb.numer);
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

/* ---------- Control (Node thread) ---------- */

static void lock_memory(PlcProgram *p)
{
    int flags = 0;
#if defined(__linux__) || defined(__APPLE__)
    if (mlock(p->mem, p->iec.shm_required_size) == 0)
        flags |= 16;
    if (mlock_module((const void *)p->iec.config_run) == 0)
        flags |= 32;
#endif
    g_mem_flags.store(flags);
}

static void release_program(PlcProgram *p)
{
#if defined(__linux__) || defined(__APPLE__)
    if (p)
        munlock(p->mem, p->iec.shm_required_size);
#endif
    plc_program_free(p);
}

PlcProgram *plc_scan_program() { return g_current.load(); }

void plc_scan_open(PlcProgram *p)
{
    plc_scan_close();
    lock_memory(p);
    g_current.store(p);
}

void plc_scan_close()
{
    plc_scan_stop();
    release_program(g_current.exchange(nullptr));
    g_mem_flags.store(0);
}

/* The old program keeps scanning until the new one takes over between scans.
 * On failure the caller still owns `next` and nothing has changed. */
bool plc_scan_replace(PlcProgram *next, std::string &error)
{
    PlcProgram *old = g_current.load();
    if (!old)
    {
        error = "PLC not opened";
        return false;
    }
    if (old->iec.config_run == next->iec.config_run)
    {
        error = "this library is already running";
        return false;
    }
    plc_program_plan_migration(old, next);
    lock_memory(next);

    if (!g_thread_started)
    {
        switch_program(old, next);
        g_current.store(next);
    }
    else
    {
        g_pending.store(next);
        uint64_t t0 = now_ns();
        while (g_current.load() != next)
        {
            PlcProgram *expected = next;
            if (now_ns() - t0 > 5000000000ULL && g_pending.compare_exchange_strong(expected, nullptr))
            {
                lock_memory(old);
                error = "scan thread did not reach the end of a scan within 5 s";
                return false;
            }
            std::this_thread::sleep_for(std::chrono::microseconds(100));
        }
    }
    release_program(old);
    return true;
}

int plc_scan_start()
{
    if (g_running.load() || g_thread_started || !g_current.load())
        return 0;
    g_running.store(true);
    g_paused.store(false);
    g_tick = 0;
    g_rt_flags.store(0);
#if defined(_WIN32)
    g_thread = CreateThread(nullptr, 0, thread_entry, nullptr, 0, nullptr);
    if (!g_thread)
    {
        g_running.store(false);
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
        g_running.store(false);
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
    g_pause_ack.store(false);
    g_paused.store(true);
    uint64_t t0 = now_ns();
    while (now_ns() - t0 < 5000000000ULL)
    {
        if (g_pause_ack.load())
            return 1;
        std::this_thread::sleep_for(std::chrono::microseconds(100));
    }
    g_paused.store(false);
    return 0;
}

void plc_scan_resume() { g_paused.store(false); }

void plc_scan_stop()
{
    if (!g_thread_started)
        return;
    g_running.store(false);
    g_paused.store(false);
#if defined(_WIN32)
    WaitForSingleObject(g_thread, INFINITE);
    CloseHandle(g_thread);
    g_thread = nullptr;
#else
    pthread_join(g_thread, nullptr);
#endif
    g_thread_started = false;
    plc_shm_header(g_current.load()->mem)->runtime_state.store(PLC_STATE_STOPPED);
}

int plc_scan_is_running() { return g_running.load() && g_thread_started; }
int plc_rt_status() { return g_rt_flags.load() | g_mem_flags.load(); }
