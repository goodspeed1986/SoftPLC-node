/* Автоматически сгенерировано SoftPLC Codegen v1.4 (MatIEC __GET_VAR/__SET_VAR + RETAIN + Diagnostics) */
    #if !defined(_WIN32) && !defined(__APPLE__)
#define _GNU_SOURCE
#endif
#include <stdint.h>
#include <stdbool.h>
#include <string.h>
#include "iec_std_lib.h"
#include "POUS.h"

#if defined(__has_include)
    #if __has_include("Config0.h")
        #include "Config0.h"
    #elif defined(PLC_CONFIG_HEADER)
        #include PLC_CONFIG_HEADER
    #else
        #include "STD_CONF.h"
    #endif
#elif defined(PLC_CONFIG_HEADER)
    #include PLC_CONFIG_HEADER
#else
    #include "STD_CONF.h"
#endif

#ifdef _WIN32
    #define WIN32_LEAN_AND_MEAN
    #include <windows.h>
    #define EXPORT __declspec(dllexport)
    static SRWLOCK shm_mutex = SRWLOCK_INIT;
    #define SHM_LOCK() AcquireSRWLockExclusive(&shm_mutex)
    #define SHM_UNLOCK() ReleaseSRWLockExclusive(&shm_mutex)
#elif defined(__APPLE__)
    #include <pthread.h>
    #include <time.h>
    #include <unistd.h>
    #include <mach/mach_time.h>
    #include <sched.h>
    #define EXPORT __attribute__((visibility("default")))
    static pthread_mutex_t shm_mutex = PTHREAD_MUTEX_INITIALIZER;
    #define SHM_LOCK() pthread_mutex_lock(&shm_mutex)
    #define SHM_UNLOCK() pthread_mutex_unlock(&shm_mutex)
#else
    #include <pthread.h>
    #include <time.h>
    #include <unistd.h>
    #include <sched.h>
    #define EXPORT __attribute__((visibility("default")))
    static pthread_mutex_t shm_mutex = PTHREAD_MUTEX_INITIALIZER;
    #define SHM_LOCK() pthread_mutex_lock(&shm_mutex)
    #define SHM_UNLOCK() pthread_mutex_unlock(&shm_mutex)
#endif

extern void config_init__(void);
extern void config_run__(unsigned long tick);
extern IEC_TIME __CURRENT_TIME;
extern unsigned long long common_ticktime__;

extern PRG_CONVEYOR STD_RESSOURCE__MAININST;

#pragma pack(push, 1)
typedef struct {
    volatile uint32_t out_seq;        // 0..3
    volatile uint32_t in_seq;         // 4..7
    volatile uint32_t last_scan_us;  // 8..11
    volatile uint32_t max_scan_us;   // 12..15
    volatile uint32_t overrun_count; // 16..19
    volatile uint32_t target_cycle_us;// 20..23
    volatile int32_t last_jitter_us; // 24..27
    volatile uint32_t cmd_flags;     // bit 0 = reset max_scan_us; bit 1 = staged state restore
    uint8_t var_in_0; // IN_STARTBTN (BOOL) @ 32
    uint8_t var_in_1; // IN_STOPBTN (BOOL) @ 33
    uint8_t var_in_2; // IN_FAULT (BOOL) @ 34
    uint8_t var_out_0; // IN_STARTBTN (BOOL) @ 35
    uint8_t var_out_1; // IN_STOPBTN (BOOL) @ 36
    uint8_t var_out_2; // IN_FAULT (BOOL) @ 37
    uint8_t var_out_3; // OUT_MOTOR (BOOL) @ 38
    uint8_t var_out_4; // OUT_ALARM (BOOL) @ 39
    uint8_t var_out_5; // RUNNING (BOOL) @ 40
    uint8_t _pad_41[1];
    int16_t var_out_6; // CNT (INT) @ 42
    uint16_t var_out_7; // CNT1 (UINT) @ 44
} SharedMemoryLayout;
#pragma pack(pop)

static SharedMemoryLayout* shm = NULL;
static volatile bool is_running = false;
static volatile bool is_paused = false;
static volatile bool thread_ack_paused = false;
static bool thread_started = false;
static unsigned long current_tick = 0;

#ifdef _WIN32
    static HANDLE plc_thread = NULL;
#else
    static pthread_t plc_thread;
#endif

/* Единственная точка синхронизации C-потока ПЛК и Node.js.
   Не используем volatile/asm как замену межпоточной синхронизации. */
EXPORT void plc_shm_lock(void) { SHM_LOCK(); }
EXPORT void plc_shm_unlock(void) { SHM_UNLOCK(); }

static inline uint64_t get_monotonic_ns(void) {
#ifdef _WIN32
    static LARGE_INTEGER freq = {0};
    if (freq.QuadPart == 0) QueryPerformanceFrequency(&freq);
    LARGE_INTEGER count;
    QueryPerformanceCounter(&count);
    return (uint64_t)((count.QuadPart * 1000000000ULL) / freq.QuadPart);
#elif defined(__APPLE__)
    static mach_timebase_info_data_t timebase = {0, 0};
    if (timebase.denom == 0) mach_timebase_info(&timebase);
    uint64_t ticks = mach_absolute_time();
    return (ticks * timebase.numer) / timebase.denom;
#else
    struct timespec ts;
    clock_gettime(CLOCK_MONOTONIC, &ts);
    return (uint64_t)ts.tv_sec * 1000000000ULL + (uint64_t)ts.tv_nsec;
#endif
}

static void apply_inputs_from_shm(uint32_t* last_in_seq) {
    uint8_t tmp_var_in_0 = (uint8_t)0;
    uint8_t tmp_var_in_1 = (uint8_t)0;
    uint8_t tmp_var_in_2 = (uint8_t)0;
    uint32_t seq = 0;
    bool changed = false;
    SHM_LOCK();
    seq = shm->in_seq;
    if ((seq & 1) == 0 && seq != *last_in_seq) {
        tmp_var_in_0 = shm->var_in_0;
        tmp_var_in_1 = shm->var_in_1;
        tmp_var_in_2 = shm->var_in_2;
        changed = true;
    }
    SHM_UNLOCK();

    if (changed) {
                __SET_VAR(STD_RESSOURCE__MAININST.,IN_STARTBTN,,(tmp_var_in_0 ? __BOOL_LITERAL(TRUE) : __BOOL_LITERAL(FALSE)));
                __SET_VAR(STD_RESSOURCE__MAININST.,IN_STOPBTN,,(tmp_var_in_1 ? __BOOL_LITERAL(TRUE) : __BOOL_LITERAL(FALSE)));
                __SET_VAR(STD_RESSOURCE__MAININST.,IN_FAULT,,(tmp_var_in_2 ? __BOOL_LITERAL(TRUE) : __BOOL_LITERAL(FALSE)));
        *last_in_seq = seq;
    }
}

static void write_outputs_to_shm(void) {
    SHM_LOCK();
        shm->var_out_0 = (__GET_VAR(STD_RESSOURCE__MAININST.IN_STARTBTN,) ? 1 : 0);
        shm->var_out_1 = (__GET_VAR(STD_RESSOURCE__MAININST.IN_STOPBTN,) ? 1 : 0);
        shm->var_out_2 = (__GET_VAR(STD_RESSOURCE__MAININST.IN_FAULT,) ? 1 : 0);
        shm->var_out_3 = (__GET_VAR(STD_RESSOURCE__MAININST.OUT_MOTOR,) ? 1 : 0);
        shm->var_out_4 = (__GET_VAR(STD_RESSOURCE__MAININST.OUT_ALARM,) ? 1 : 0);
        shm->var_out_5 = (__GET_VAR(STD_RESSOURCE__MAININST.RUNNING,) ? 1 : 0);
        shm->var_out_6 = (int16_t)__GET_VAR(STD_RESSOURCE__MAININST.CNT,);
        shm->var_out_7 = (uint16_t)__GET_VAR(STD_RESSOURCE__MAININST.CNT1,);
    SHM_UNLOCK();
}

/* Consume a staged scalar state snapshot once, after config_init__. */
static void apply_state_from_shm(void) {
    uint8_t state_var_out_0 = (uint8_t)0;
    uint8_t state_var_out_1 = (uint8_t)0;
    uint8_t state_var_out_2 = (uint8_t)0;
    uint8_t state_var_out_3 = (uint8_t)0;
    uint8_t state_var_out_4 = (uint8_t)0;
    uint8_t state_var_out_5 = (uint8_t)0;
    int16_t state_var_out_6 = (int16_t)0;
    uint16_t state_var_out_7 = (uint16_t)0;
    bool restore = false;
    SHM_LOCK();
    restore = (shm->cmd_flags & 2U) != 0;
    if (restore) {
        state_var_out_0 = shm->var_out_0;
        state_var_out_1 = shm->var_out_1;
        state_var_out_2 = shm->var_out_2;
        state_var_out_3 = shm->var_out_3;
        state_var_out_4 = shm->var_out_4;
        state_var_out_5 = shm->var_out_5;
        state_var_out_6 = shm->var_out_6;
        state_var_out_7 = shm->var_out_7;
        shm->cmd_flags &= ~2U;
    }
    SHM_UNLOCK();

    if (restore) {
        __SET_VAR(STD_RESSOURCE__MAININST.,IN_STARTBTN,,(state_var_out_0 ? __BOOL_LITERAL(TRUE) : __BOOL_LITERAL(FALSE)));
        __SET_VAR(STD_RESSOURCE__MAININST.,IN_STOPBTN,,(state_var_out_1 ? __BOOL_LITERAL(TRUE) : __BOOL_LITERAL(FALSE)));
        __SET_VAR(STD_RESSOURCE__MAININST.,IN_FAULT,,(state_var_out_2 ? __BOOL_LITERAL(TRUE) : __BOOL_LITERAL(FALSE)));
        __SET_VAR(STD_RESSOURCE__MAININST.,OUT_MOTOR,,(state_var_out_3 ? __BOOL_LITERAL(TRUE) : __BOOL_LITERAL(FALSE)));
        __SET_VAR(STD_RESSOURCE__MAININST.,OUT_ALARM,,(state_var_out_4 ? __BOOL_LITERAL(TRUE) : __BOOL_LITERAL(FALSE)));
        __SET_VAR(STD_RESSOURCE__MAININST.,RUNNING,,(state_var_out_5 ? __BOOL_LITERAL(TRUE) : __BOOL_LITERAL(FALSE)));
        __SET_VAR(STD_RESSOURCE__MAININST.,CNT,,state_var_out_6);
        __SET_VAR(STD_RESSOURCE__MAININST.,CNT1,,state_var_out_7);
    }
}

static void run_plc_cycle_loop(void) {
    uint64_t cycle_ns = (common_ticktime__ > 0) ? common_ticktime__ : 10000000ULL;
    SHM_LOCK();
    shm->target_cycle_us = (uint32_t)(cycle_ns / 1000ULL);
    SHM_UNLOCK();

    uint64_t next_tick_ns = get_monotonic_ns();
    uint32_t last_in_seq = 0;

    while (1) {
        SHM_LOCK();
        bool running_now = is_running;
        bool paused_now = is_paused;
        thread_ack_paused = paused_now;
        SHM_UNLOCK();
        if (!running_now) break;
        if (paused_now) {
#ifdef _WIN32
            Sleep(1);
#else
            usleep(500);
#endif
            next_tick_ns = get_monotonic_ns();
            continue;
        }
        uint64_t scan_start_ns = get_monotonic_ns();
        SHM_LOCK();
        shm->last_jitter_us = (int32_t)((int64_t)(scan_start_ns - next_tick_ns) / 1000LL);
        if (shm->cmd_flags & 1U) {
            shm->max_scan_us = 0;
            shm->cmd_flags &= ~1U;
        }
        SHM_UNLOCK();

        // 1. Читаем входы и восстановленные RETAIN-значения из SharedArrayBuffer
        apply_inputs_from_shm(&last_in_seq);

        // 2. Обновляем системное время МЭК
        __CURRENT_TIME.tv_sec  = (long)(scan_start_ns / 1000000000ULL);
        __CURRENT_TIME.tv_nsec = (long)(scan_start_ns % 1000000000ULL);

        // 3. Выполняем скан ПЛК
        config_run__(current_tick++);

        // 4. Выгружаем выходы и актуальные значения RETAIN-переменных
        write_outputs_to_shm();

        // 5. Диагностика и Watchdog
        uint64_t scan_end_ns = get_monotonic_ns();
        uint64_t elapsed_ns = scan_end_ns - scan_start_ns;
        uint32_t elapsed_us = (uint32_t)(elapsed_ns / 1000ULL);

        SHM_LOCK();
        shm->last_scan_us = elapsed_us;
        if (elapsed_us > shm->max_scan_us) {
            shm->max_scan_us = elapsed_us;
        }
        if (elapsed_ns > cycle_ns) {
            shm->overrun_count++;
        }
        shm->out_seq++;
        SHM_UNLOCK();

        // 7. Планирование следующего такта
        next_tick_ns += cycle_ns;
        if (scan_end_ns > next_tick_ns) {
            next_tick_ns = scan_end_ns + cycle_ns;
        }
#ifdef _WIN32
        uint64_t current = get_monotonic_ns();
        if (next_tick_ns > current) {
            DWORD sleep_ms = (DWORD)((next_tick_ns - current) / 1000000ULL);
            if (sleep_ms > 0) Sleep(sleep_ms);
            while (get_monotonic_ns() < next_tick_ns) {}
        }
#elif defined(__APPLE__)
        uint64_t current = get_monotonic_ns();
        if (next_tick_ns > current) {
            uint64_t diff_ns = next_tick_ns - current;
            struct timespec req;
            req.tv_sec = (time_t)(diff_ns / 1000000000ULL);
            req.tv_nsec = (long)(diff_ns % 1000000000ULL);
            nanosleep(&req, NULL);
        }
#else
        struct timespec ts;
        ts.tv_sec  = (time_t)(next_tick_ns / 1000000000ULL);
        ts.tv_nsec = (long)(next_tick_ns % 1000000000ULL);
        clock_nanosleep(CLOCK_MONOTONIC, TIMER_ABSTIME, &ts, NULL);
#endif
    }
}

#ifdef _WIN32
static DWORD WINAPI thread_entry(LPVOID arg) { run_plc_cycle_loop(); return 0; }
#else
static void* thread_entry(void* arg) { run_plc_cycle_loop(); return NULL; }
#endif

EXPORT void plc_init_only(void* shared_buffer_ptr) {
    shm = (SharedMemoryLayout*)shared_buffer_ptr;
    config_init__();
    uint32_t dummy_seq = 0;
    apply_inputs_from_shm(&dummy_seq);
    apply_state_from_shm();
    write_outputs_to_shm();
}

EXPORT void plc_start(void* shared_buffer_ptr, unsigned long start_tick) {
    if (!shared_buffer_ptr) return;
    SHM_LOCK();
    if (is_running) { SHM_UNLOCK(); return; }
    is_running = true;
    is_paused = false;
    thread_ack_paused = false;
    SHM_UNLOCK();
    current_tick = start_tick;
    plc_init_only(shared_buffer_ptr);
#ifdef _WIN32
    plc_thread = CreateThread(NULL, 0, thread_entry, NULL, 0, NULL);
    if (plc_thread) {
        thread_started = true;
        SetThreadPriority(plc_thread, THREAD_PRIORITY_HIGHEST);
    } else {
        SHM_LOCK();
        is_running = false;
        SHM_UNLOCK();
    }
#else
    if (pthread_create(&plc_thread, NULL, thread_entry, NULL) == 0) {
        thread_started = true;
    } else {
        SHM_LOCK();
        is_running = false;
        SHM_UNLOCK();
    }
#endif
}

EXPORT void plc_pause(void) {
    SHM_LOCK();
    if (!is_running) { SHM_UNLOCK(); return; }
    is_paused = true;
    SHM_UNLOCK();
    for (;;) {
        SHM_LOCK();
        bool acknowledged = thread_ack_paused;
        SHM_UNLOCK();
        if (acknowledged) break;
#ifdef _WIN32
        Sleep(0);
#else
        sched_yield();
#endif
    }
}

EXPORT void plc_resume(void) {
    SHM_LOCK();
    is_paused = false;
    SHM_UNLOCK();
}

EXPORT unsigned long plc_get_tick(void) {
    return current_tick;
}

EXPORT void plc_stop(void) {
    SHM_LOCK();
    if (!is_running) { SHM_UNLOCK(); return; }
    is_running = false;
    is_paused = false;
    SHM_UNLOCK();
#ifdef _WIN32
    if (thread_started && plc_thread) {
        WaitForSingleObject(plc_thread, INFINITE);
        CloseHandle(plc_thread);
        plc_thread = NULL;
    }
#else
    if (thread_started) pthread_join(plc_thread, NULL);
#endif
    thread_started = false;
    shm = NULL;
}
