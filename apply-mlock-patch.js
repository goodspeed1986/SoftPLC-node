#!/usr/bin/env node
'use strict';

const fs = require('fs');
const filePath = process.argv[2];
if (!filePath) {
    console.error('Usage: node apply-mlock-patch.js /path/to/codegen.js');
    process.exit(1);
}

let src = fs.readFileSync(filePath, 'utf8');
const backupPath = filePath + '.bak';
fs.writeFileSync(backupPath, src, 'utf8');

let ok = 0, fail = 0;
function rep(oldT, newT, label) {
    const i = src.indexOf(oldT);
    if (i < 0) { console.error('[FAIL] ' + label + ': pattern not found'); fail++; return; }
    if (src.indexOf(oldT, i + 1) >= 0) { console.error('[FAIL] ' + label + ': ambiguous'); fail++; return; }
    src = src.slice(0, i) + newT + src.slice(i + oldT.length);
    console.log('[ OK ] ' + label);
    ok++;
}

// === Patch 1: shmHeader ===
rep(
`PLC_EXPORT void plc_shm_after_cycle(void);

#endif`,
`PLC_EXPORT void plc_shm_after_cycle(void);
PLC_EXPORT int plc_shm_is_mlocked(void);
PLC_EXPORT int plc_shm_priority_inheritance(void);

#endif`,
'shmHeader: declarations'
);

// === Patch 2: shmSource POSIX includes ===
rep(
`  #include <pthread.h>
  static pthread_mutex_t shm_mutex;`,
`  #include <pthread.h>
  #if defined(__linux__) || defined(__APPLE__)
    #include <sys/mman.h>
    #include <unistd.h>
  #endif
  static pthread_mutex_t shm_mutex;`,
'shmSource: POSIX includes'
);

// === Patch 3: shmSource g_shm_mlocked ===
rep(
`static PlcSharedMemory *g_shm = NULL;
static uint32_t g_last_in_seq = 0;
extern void plc_variables_init(void);`,
`static PlcSharedMemory *g_shm = NULL;
static uint32_t g_last_in_seq = 0;
static volatile int g_shm_mlocked = 0;
extern void plc_variables_init(void);

PLC_EXPORT int plc_shm_is_mlocked(void) { return g_shm_mlocked; }`,
'shmSource: g_shm_mlocked'
);

// === Patch 4: shmSource attach -> mlock SAB (page aligned) ===
rep(
`PLC_EXPORT void plc_shm_attach(void *ptr) {
    plc_variables_init();
    g_shm = plc_shm_validate(ptr, plc_shm_required_size) ? (PlcSharedMemory *)ptr : NULL;
    g_last_in_seq = 0;
    if (g_shm) g_shm->runtime_state = PLC_SHM_STATE_INITIALIZED;
}`,
`PLC_EXPORT void plc_shm_attach(void *ptr) {
    plc_variables_init();
    g_shm = plc_shm_validate(ptr, plc_shm_required_size) ? (PlcSharedMemory *)ptr : NULL;
    g_last_in_seq = 0;
    g_shm_mlocked = 0;
    if (g_shm) {
        g_shm->runtime_state = PLC_SHM_STATE_INITIALIZED;
#if defined(__linux__) || defined(__APPLE__)
        /* mlock faults SAB pages into RAM and keeps them resident. Align to
         * the OS page size: on macOS mlock(2) requires page-aligned addresses,
         * and Apple Silicon uses 16 KB pages while Intel uses 4 KB. */
        long _pg = sysconf(_SC_PAGESIZE);
        if (_pg > 0) {
            uintptr_t _b = ((uintptr_t)ptr) & ~(uintptr_t)(_pg - 1);
            uintptr_t _e = (((uintptr_t)ptr) + plc_shm_required_size + (uintptr_t)_pg - 1)
                         & ~(uintptr_t)(_pg - 1);
            if (mlock((void *)_b, (size_t)(_e - _b)) == 0) g_shm_mlocked = 1;
        }
#endif
    }
}`,
'shmSource: mlock SAB'
);

// === Patch 5: runtimeCode includes ===
rep(
`  #ifdef __linux__
    #include <sys/mman.h>
    #include <sys/resource.h>
  #endif`,
`  #ifdef __linux__
    #include <sys/mman.h>
    #include <link.h>
  #elif defined(__APPLE__)
    #include <sys/mman.h>
    #include <dlfcn.h>
    #include <mach-o/dyld.h>
    #include <mach-o/loader.h>
  #endif`,
'runtimeCode: platform includes'
);

// === Patch 6: runtimeCode stack size ===
rep(
`static bool thread_started = false;
static unsigned long current_tick = 0;`,
`static bool thread_started = false;
static unsigned long current_tick = 0;

#ifndef PLC_SCAN_STACK_SIZE
#define PLC_SCAN_STACK_SIZE (1024U * 1024U)
#endif`,
'runtimeCode: PLC_SCAN_STACK_SIZE'
);

// === Patch 7: runtimeCode replace mlockall with per-region mlock ===
rep(
`static volatile int rt_flags = 0; /* 1: SCHED_FIFO, 2: mlockall */
extern int plc_shm_priority_inheritance(void);
EXPORT int plc_rt_status(void) { return rt_flags | (plc_shm_priority_inheritance() ? 4 : 0); }

#ifdef __linux__
static void plc_setup_realtime(void) {
    struct sched_param param;
    struct rlimit limit;
    int flags = 0;
    memset(&param, 0, sizeof(param));
    param.sched_priority = 80;
    if (pthread_setschedparam(pthread_self(), SCHED_FIFO, &param) == 0) flags |= 1;
    /* With a finite memlock limit MCL_FUTURE would make later allocations in
     * the whole Node.js process fail, so lock only when that cannot happen. */
    if (geteuid() == 0 || (getrlimit(RLIMIT_MEMLOCK, &limit) == 0 && limit.rlim_cur == RLIM_INFINITY)) {
        if (mlockall(MCL_CURRENT | MCL_FUTURE) == 0) flags |= 2;
    }
    rt_flags = flags;
}
#elif !defined(_WIN32)
static void plc_setup_realtime(void) {}
#endif`,
`/* plc_rt_status() bit layout:
 *   1  SCHED_FIFO applied to the scan thread
 *   2  scan-thread stack is mlocked
 *   4  shared-memory mutex has priority inheritance (from plc_shm)
 *   8  this shared library's PT_LOAD / Mach-O segments are mlocked
 *  16  SharedArrayBuffer is mlocked (from plc_shm)
 */
static volatile int rt_flags = 0;

EXPORT int plc_rt_status(void) {
    return rt_flags
        | (plc_shm_priority_inheritance() ? 4 : 0)
        | (plc_shm_is_mlocked() ? 16 : 0);
}

#if defined(__linux__)
static int mlock_phdr_cb(struct dl_phdr_info *info, size_t size, void *data) {
    (void)size;
    uintptr_t my_addr = *(uintptr_t *)data;
    int is_mine = 0;
    for (int i = 0; i < info->dlpi_phnum; i++) {
        if (info->dlpi_phdr[i].p_type != PT_LOAD) continue;
        uintptr_t s = info->dlpi_addr + info->dlpi_phdr[i].p_vaddr;
        uintptr_t e = s + info->dlpi_phdr[i].p_memsz;
        if (my_addr >= s && my_addr < e) { is_mine = 1; break; }
    }
    if (!is_mine) return 0;
    for (int i = 0; i < info->dlpi_phnum; i++) {
        if (info->dlpi_phdr[i].p_type != PT_LOAD) continue;
        uintptr_t s = info->dlpi_addr + info->dlpi_phdr[i].p_vaddr;
        size_t n = info->dlpi_phdr[i].p_memsz;
        (void)mlock((void *)s, n);
    }
    return 1;
}
static int mlock_own_code(void) {
    uintptr_t my_addr = (uintptr_t)&mlock_own_code;
    return dl_iterate_phdr(mlock_phdr_cb, &my_addr) > 0 ? 0 : -1;
}
#elif defined(__APPLE__)
static int mlock_own_code(void) {
    Dl_info info;
    if (!dladdr((void *)&mlock_own_code, &info) || !info.dli_fbase) return -1;
    const struct mach_header_64 *mh = (const struct mach_header_64 *)info.dli_fbase;
    if (mh->magic != MH_MAGIC_64) return -1;

    /* Slide = runtime_base - preferred_base. Find __TEXT segment to get it. */
    intptr_t slide = 0;
    const struct load_command *lc = (const struct load_command *)(mh + 1);
    for (uint32_t i = 0; i < mh->ncmds; i++) {
        if (lc->cmd == LC_SEGMENT_64) {
            const struct segment_command_64 *seg = (const struct segment_command_64 *)lc;
            if (strcmp(seg->segname, "__TEXT") == 0) {
                slide = (intptr_t)info.dli_fbase - (intptr_t)seg->vmaddr;
                break;
            }
        }
        lc = (const struct load_command *)((const char *)lc + lc->cmdsize);
    }

    /* Lock all readable segments (__TEXT, __DATA, __DATA_CONST, ...).
     * Skip __PAGEZERO (initprot == 0). */
    int locked = 0;
    lc = (const struct load_command *)(mh + 1);
    for (uint32_t i = 0; i < mh->ncmds; i++) {
        if (lc->cmd == LC_SEGMENT_64) {
            const struct segment_command_64 *seg = (const struct segment_command_64 *)lc;
            if (seg->vmsize > 0 && (seg->initprot & 1)) {
                void *addr = (void *)((uintptr_t)seg->vmaddr + (uintptr_t)slide);
                if (mlock(addr, (size_t)seg->vmsize) == 0) locked++;
            }
        }
        lc = (const struct load_command *)((const char *)lc + lc->cmdsize);
    }
    return locked > 0 ? 0 : -1;
}
#endif

#if defined(__linux__) || defined(__APPLE__)
static void plc_setup_realtime(void) {
    struct sched_param param;
    memset(&param, 0, sizeof(param));
    param.sched_priority = 80;
    if (pthread_setschedparam(pthread_self(), SCHED_FIFO, &param) == 0) rt_flags |= 1;
    if (mlock_own_code() == 0) rt_flags |= 8;
}
#elif !defined(_WIN32)
static void plc_setup_realtime(void) {}
#endif`,
'runtimeCode: per-region mlock + platform mlock_own_code'
);

// === Patch 8: runtimeCode thread_entry (platform-specific stack mlock) ===
rep(
`static void *thread_entry(void *arg) { (void)arg; plc_setup_realtime(); run_plc_cycle_loop(); return NULL; }`,
`static void *thread_entry(void *arg) {
    (void)arg;
#if defined(__linux__)
    /* mlock our own stack. pthread_getattr_np returns the exact region
     * allocated by pthread_create (respecting pthread_attr_setstacksize). */
    pthread_attr_t sattr;
    void *stack_addr = NULL;
    size_t stack_size = 0;
    if (pthread_getattr_np(pthread_self(), &sattr) == 0) {
        if (pthread_attr_getstack(&sattr, &stack_addr, &stack_size) == 0 &&
            stack_addr && stack_size > 0) {
            if (mlock(stack_addr, stack_size) == 0) rt_flags |= 2;
        }
        pthread_attr_destroy(&sattr);
    }
#elif defined(__APPLE__)
    /* macOS has no pthread_getattr_np. pthread_get_stackaddr_np returns the
     * TOP (highest address) of the stack, size excludes the guard page. */
    void *stack_top = pthread_get_stackaddr_np(pthread_self());
    size_t stack_size = pthread_get_stacksize_np(pthread_self());
    if (stack_top && stack_size > 0) {
        uintptr_t top = (uintptr_t)stack_top;
        uintptr_t base = top - stack_size;
        long pg = sysconf(_SC_PAGESIZE);
        if (pg > 0) {
            base &= ~(uintptr_t)(pg - 1);
            top = (top + (uintptr_t)pg - 1) & ~(uintptr_t)(pg - 1);
        }
        if (top > base && mlock((void *)base, (size_t)(top - base)) == 0) rt_flags |= 2;
    }
#endif
    plc_setup_realtime();
    run_plc_cycle_loop();
    return NULL;
}`,
'runtimeCode: mlock stack (linux + macOS)'
);

// === Patch 9: runtimeCode plc_start POSIX branch ===
rep(
`    if (pthread_create(&plc_thread, NULL, thread_entry, NULL) == 0) {
        plc_shm_lock(); thread_started = true; plc_shm_unlock();
    } else {
        plc_shm_lock();
        is_running = false;
        PlcSharedMemory *failed_shm = plc_shm_header();
        if (failed_shm) failed_shm->runtime_state = PLC_SHM_STATE_STOPPED;
        plc_shm_unlock();
    }`,
`    {
        pthread_attr_t attr;
        int have_attr = (pthread_attr_init(&attr) == 0);
        if (have_attr) (void)pthread_attr_setstacksize(&attr, PLC_SCAN_STACK_SIZE);
        int created = pthread_create(&plc_thread,
                                     have_attr ? &attr : NULL,
                                     thread_entry, NULL);
        if (have_attr) pthread_attr_destroy(&attr);
        if (created == 0) {
            plc_shm_lock(); thread_started = true; plc_shm_unlock();
        } else {
            plc_shm_lock();
            is_running = false;
            PlcSharedMemory *failed_shm = plc_shm_header();
            if (failed_shm) failed_shm->runtime_state = PLC_SHM_STATE_STOPPED;
            plc_shm_unlock();
        }
    }`,
'runtimeCode: explicit stack size in plc_start'
);

if (fail > 0) {
    console.error(`\nApplied: ${ok}, failed: ${fail}. No changes written.`);
    console.error('Backup written to:', backupPath);
    process.exit(2);
}
fs.writeFileSync(filePath, src, 'utf8');
console.log(`\nApplied: ${ok}, all changes written.`);
console.log('Backup:', backupPath);