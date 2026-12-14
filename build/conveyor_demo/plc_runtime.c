/* Автоматически сгенерировано SoftPLC Codegen v1.4 (MatIEC __GET_VAR/__SET_VAR + RETAIN + Diagnostics) */
    #if !defined(_WIN32) && !defined(__APPLE__)
#define _GNU_SOURCE
#endif
#include <stdint.h>
#include <stdbool.h>
#include <string.h>
#include <errno.h>
#include <limits.h>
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

extern MAIN STD_RESSOURCE__INST_MAINTASK_MAIN;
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
    uint8_t var_in_0; // IN_START (BOOL) @ 32
    uint8_t var_in_3; // STARTBTN (BOOL) @ 33
    uint8_t var_in_4; // STOPBTN (BOOL) @ 34
    uint8_t var_in_5; // FAULT (BOOL) @ 35
    int16_t var_in_6; // MODBUSHOLDING0 (INT) @ 36
    uint8_t var_out_0; // IN_START (BOOL) @ 38
    uint8_t var_out_1; // OUT_RUN (BOOL) @ 39
    int32_t var_out_2; // CYCLECNT (DINT) @ 40
    uint8_t var_out_3; // STARTBTN (BOOL) @ 44
    uint8_t var_out_4; // STOPBTN (BOOL) @ 45
    uint8_t var_out_5; // FAULT (BOOL) @ 46
    uint8_t _pad_47[1];
    int16_t var_out_6; // MODBUSHOLDING0 (INT) @ 48
    uint8_t var_out_7; // MOTOR (BOOL) @ 50
    uint8_t var_out_8; // ALARM (BOOL) @ 51
    uint8_t var_out_9; // RUNNING (BOOL) @ 52
    uint8_t _pad_53[1];
    int16_t var_out_10; // CNT (INT) @ 54
    float var_out_11; // CNT1 (REAL) @ 56
    float var_out_12; // TEST1 (REAL) @ 60
    uint8_t var_out_13; // TIMER1_IN (BOOL) @ 64
    uint8_t _pad_65[7];
    int64_t var_out_14_sec; // TIMER1_PT (TIME seconds) @ 72
    int64_t var_out_14_nsec; // TIMER1_PT (TIME nanoseconds) @ 80
    uint8_t var_out_15; // TIMER1_Q (BOOL) @ 88
    uint8_t _pad_89[7];
    int64_t var_out_16_sec; // TIMER1_ET (TIME seconds) @ 96
    int64_t var_out_16_nsec; // TIMER1_ET (TIME nanoseconds) @ 104
    float var_out_17; // ADDER (REAL) @ 112
    float var_out_18; // ADDER2 (REAL) @ 116
    uint8_t var_out_19; // TEST_FB1_ENABLE (BOOL) @ 120
    uint8_t var_out_20; // TEST_FB1_ACTIVE (BOOL) @ 121
    uint8_t var_out_21; // TEST_FB1_EDGETRIG_CLK (BOOL) @ 122
    uint8_t var_out_22; // TEST_FB1_EDGETRIG_Q (BOOL) @ 123
    uint8_t var_out_23; // TEST_FB1_EDGETRIG_M (BOOL) @ 124
    uint8_t var_out_24; // TEST_FB1_PULSEGEN_IN (BOOL) @ 125
    uint8_t _pad_126[2];
    int64_t var_out_25_sec; // TEST_FB1_PULSEGEN_PT (TIME seconds) @ 128
    int64_t var_out_25_nsec; // TEST_FB1_PULSEGEN_PT (TIME nanoseconds) @ 136
    uint8_t var_out_26; // TEST_FB1_PULSEGEN_Q (BOOL) @ 144
    uint8_t _pad_145[7];
    int64_t var_out_27_sec; // TEST_FB1_PULSEGEN_ET (TIME seconds) @ 152
    int64_t var_out_27_nsec; // TEST_FB1_PULSEGEN_ET (TIME nanoseconds) @ 160
    uint8_t var_out_28; // GSTART1 (BOOL) @ 168
    uint8_t restore_var_out_0; // per-variable Online Change restore marker @ 169
    uint8_t force_var_out_0; // persistent Force marker @ 170
    uint8_t force_value_var_out_0; // persistent Force value @ 171
    uint8_t write_var_out_0; // one-shot Online Write marker @ 172
    uint8_t write_value_var_out_0; // one-shot Online Write value @ 173
    uint8_t restore_var_out_1; // per-variable Online Change restore marker @ 174
    uint8_t force_var_out_1; // persistent Force marker @ 175
    uint8_t force_value_var_out_1; // persistent Force value @ 176
    uint8_t write_var_out_1; // one-shot Online Write marker @ 177
    uint8_t write_value_var_out_1; // one-shot Online Write value @ 178
    uint8_t restore_var_out_2; // per-variable Online Change restore marker @ 179
    uint8_t force_var_out_2; // persistent Force marker @ 180
    uint8_t _pad_force_var_out_2[3];
    int32_t force_value_var_out_2; // persistent Force value @ 184
    uint8_t write_var_out_2; // one-shot Online Write marker @ 188
    uint8_t _pad_write_var_out_2[3];
    int32_t write_value_var_out_2; // one-shot Online Write value @ 192
    uint8_t restore_var_out_3; // per-variable Online Change restore marker @ 196
    uint8_t force_var_out_3; // persistent Force marker @ 197
    uint8_t force_value_var_out_3; // persistent Force value @ 198
    uint8_t write_var_out_3; // one-shot Online Write marker @ 199
    uint8_t write_value_var_out_3; // one-shot Online Write value @ 200
    uint8_t restore_var_out_4; // per-variable Online Change restore marker @ 201
    uint8_t force_var_out_4; // persistent Force marker @ 202
    uint8_t force_value_var_out_4; // persistent Force value @ 203
    uint8_t write_var_out_4; // one-shot Online Write marker @ 204
    uint8_t write_value_var_out_4; // one-shot Online Write value @ 205
    uint8_t restore_var_out_5; // per-variable Online Change restore marker @ 206
    uint8_t force_var_out_5; // persistent Force marker @ 207
    uint8_t force_value_var_out_5; // persistent Force value @ 208
    uint8_t write_var_out_5; // one-shot Online Write marker @ 209
    uint8_t write_value_var_out_5; // one-shot Online Write value @ 210
    uint8_t restore_var_out_6; // per-variable Online Change restore marker @ 211
    uint8_t force_var_out_6; // persistent Force marker @ 212
    uint8_t _pad_force_var_out_6[1];
    int16_t force_value_var_out_6; // persistent Force value @ 214
    uint8_t write_var_out_6; // one-shot Online Write marker @ 216
    uint8_t _pad_write_var_out_6[1];
    int16_t write_value_var_out_6; // one-shot Online Write value @ 218
    uint8_t restore_var_out_7; // per-variable Online Change restore marker @ 220
    uint8_t force_var_out_7; // persistent Force marker @ 221
    uint8_t force_value_var_out_7; // persistent Force value @ 222
    uint8_t write_var_out_7; // one-shot Online Write marker @ 223
    uint8_t write_value_var_out_7; // one-shot Online Write value @ 224
    uint8_t restore_var_out_8; // per-variable Online Change restore marker @ 225
    uint8_t force_var_out_8; // persistent Force marker @ 226
    uint8_t force_value_var_out_8; // persistent Force value @ 227
    uint8_t write_var_out_8; // one-shot Online Write marker @ 228
    uint8_t write_value_var_out_8; // one-shot Online Write value @ 229
    uint8_t restore_var_out_9; // per-variable Online Change restore marker @ 230
    uint8_t force_var_out_9; // persistent Force marker @ 231
    uint8_t force_value_var_out_9; // persistent Force value @ 232
    uint8_t write_var_out_9; // one-shot Online Write marker @ 233
    uint8_t write_value_var_out_9; // one-shot Online Write value @ 234
    uint8_t restore_var_out_10; // per-variable Online Change restore marker @ 235
    uint8_t force_var_out_10; // persistent Force marker @ 236
    uint8_t _pad_force_var_out_10[1];
    int16_t force_value_var_out_10; // persistent Force value @ 238
    uint8_t write_var_out_10; // one-shot Online Write marker @ 240
    uint8_t _pad_write_var_out_10[1];
    int16_t write_value_var_out_10; // one-shot Online Write value @ 242
    uint8_t restore_var_out_11; // per-variable Online Change restore marker @ 244
    uint8_t force_var_out_11; // persistent Force marker @ 245
    uint8_t _pad_force_var_out_11[2];
    float force_value_var_out_11; // persistent Force value @ 248
    uint8_t write_var_out_11; // one-shot Online Write marker @ 252
    uint8_t _pad_write_var_out_11[3];
    float write_value_var_out_11; // one-shot Online Write value @ 256
    uint8_t restore_var_out_12; // per-variable Online Change restore marker @ 260
    uint8_t force_var_out_12; // persistent Force marker @ 261
    uint8_t _pad_force_var_out_12[2];
    float force_value_var_out_12; // persistent Force value @ 264
    uint8_t write_var_out_12; // one-shot Online Write marker @ 268
    uint8_t _pad_write_var_out_12[3];
    float write_value_var_out_12; // one-shot Online Write value @ 272
    uint8_t restore_var_out_13; // per-variable Online Change restore marker @ 276
    uint8_t force_var_out_13; // persistent Force marker @ 277
    uint8_t force_value_var_out_13; // persistent Force value @ 278
    uint8_t write_var_out_13; // one-shot Online Write marker @ 279
    uint8_t write_value_var_out_13; // one-shot Online Write value @ 280
    uint8_t restore_var_out_15; // per-variable Online Change restore marker @ 281
    uint8_t force_var_out_15; // persistent Force marker @ 282
    uint8_t force_value_var_out_15; // persistent Force value @ 283
    uint8_t write_var_out_15; // one-shot Online Write marker @ 284
    uint8_t write_value_var_out_15; // one-shot Online Write value @ 285
    uint8_t restore_var_out_17; // per-variable Online Change restore marker @ 286
    uint8_t force_var_out_17; // persistent Force marker @ 287
    float force_value_var_out_17; // persistent Force value @ 288
    uint8_t write_var_out_17; // one-shot Online Write marker @ 292
    uint8_t _pad_write_var_out_17[3];
    float write_value_var_out_17; // one-shot Online Write value @ 296
    uint8_t restore_var_out_18; // per-variable Online Change restore marker @ 300
    uint8_t force_var_out_18; // persistent Force marker @ 301
    uint8_t _pad_force_var_out_18[2];
    float force_value_var_out_18; // persistent Force value @ 304
    uint8_t write_var_out_18; // one-shot Online Write marker @ 308
    uint8_t _pad_write_var_out_18[3];
    float write_value_var_out_18; // one-shot Online Write value @ 312
    uint8_t restore_var_out_19; // per-variable Online Change restore marker @ 316
    uint8_t force_var_out_19; // persistent Force marker @ 317
    uint8_t force_value_var_out_19; // persistent Force value @ 318
    uint8_t write_var_out_19; // one-shot Online Write marker @ 319
    uint8_t write_value_var_out_19; // one-shot Online Write value @ 320
    uint8_t restore_var_out_20; // per-variable Online Change restore marker @ 321
    uint8_t force_var_out_20; // persistent Force marker @ 322
    uint8_t force_value_var_out_20; // persistent Force value @ 323
    uint8_t write_var_out_20; // one-shot Online Write marker @ 324
    uint8_t write_value_var_out_20; // one-shot Online Write value @ 325
    uint8_t restore_var_out_21; // per-variable Online Change restore marker @ 326
    uint8_t force_var_out_21; // persistent Force marker @ 327
    uint8_t force_value_var_out_21; // persistent Force value @ 328
    uint8_t write_var_out_21; // one-shot Online Write marker @ 329
    uint8_t write_value_var_out_21; // one-shot Online Write value @ 330
    uint8_t restore_var_out_22; // per-variable Online Change restore marker @ 331
    uint8_t force_var_out_22; // persistent Force marker @ 332
    uint8_t force_value_var_out_22; // persistent Force value @ 333
    uint8_t write_var_out_22; // one-shot Online Write marker @ 334
    uint8_t write_value_var_out_22; // one-shot Online Write value @ 335
    uint8_t restore_var_out_23; // per-variable Online Change restore marker @ 336
    uint8_t force_var_out_23; // persistent Force marker @ 337
    uint8_t force_value_var_out_23; // persistent Force value @ 338
    uint8_t write_var_out_23; // one-shot Online Write marker @ 339
    uint8_t write_value_var_out_23; // one-shot Online Write value @ 340
    uint8_t restore_var_out_24; // per-variable Online Change restore marker @ 341
    uint8_t force_var_out_24; // persistent Force marker @ 342
    uint8_t force_value_var_out_24; // persistent Force value @ 343
    uint8_t write_var_out_24; // one-shot Online Write marker @ 344
    uint8_t write_value_var_out_24; // one-shot Online Write value @ 345
    uint8_t restore_var_out_26; // per-variable Online Change restore marker @ 346
    uint8_t force_var_out_26; // persistent Force marker @ 347
    uint8_t force_value_var_out_26; // persistent Force value @ 348
    uint8_t write_var_out_26; // one-shot Online Write marker @ 349
    uint8_t write_value_var_out_26; // one-shot Online Write value @ 350
    uint8_t restore_var_out_28; // per-variable Online Change restore marker @ 351
    uint8_t force_var_out_28; // persistent Force marker @ 352
    uint8_t force_value_var_out_28; // persistent Force value @ 353
    uint8_t write_var_out_28; // one-shot Online Write marker @ 354
    uint8_t write_value_var_out_28; // one-shot Online Write value @ 355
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
    LARGE_INTEGER freq;
    LARGE_INTEGER count;
    if (!QueryPerformanceFrequency(&freq) || freq.QuadPart <= 0) return 0;
    QueryPerformanceCounter(&count);
    uint64_t ticks = (uint64_t)count.QuadPart;
    uint64_t frequency = (uint64_t)freq.QuadPart;
    uint64_t whole = ticks / frequency;
    uint64_t remainder = ticks % frequency;
    return whole * 1000000000ULL +
           (remainder * 1000000000ULL) / frequency;
#elif defined(__APPLE__)
    static mach_timebase_info_data_t timebase = {0, 0};
    if (timebase.denom == 0) mach_timebase_info(&timebase);
    uint64_t ticks = mach_absolute_time();
    uint64_t whole = ticks / (uint64_t)timebase.denom;
    uint64_t remainder = ticks % (uint64_t)timebase.denom;
    return whole * (uint64_t)timebase.numer +
           (remainder * (uint64_t)timebase.numer) / (uint64_t)timebase.denom;
#else
    struct timespec ts;
    clock_gettime(CLOCK_MONOTONIC, &ts);
    return (uint64_t)ts.tv_sec * 1000000000ULL + (uint64_t)ts.tv_nsec;
#endif
}

static void apply_inputs_from_shm(uint32_t* last_in_seq) {
    uint8_t tmp_var_in_0 = (uint8_t)0;
    uint8_t tmp_var_in_3 = (uint8_t)0;
    uint8_t tmp_var_in_4 = (uint8_t)0;
    uint8_t tmp_var_in_5 = (uint8_t)0;
    int16_t tmp_var_in_6 = (int16_t)0;
    uint32_t seq = 0;
    bool changed = false;
    SHM_LOCK();
    seq = shm->in_seq;
    if ((seq & 1) == 0 && seq != *last_in_seq) {
        tmp_var_in_0 = shm->var_in_0;
        tmp_var_in_3 = shm->var_in_3;
        tmp_var_in_4 = shm->var_in_4;
        tmp_var_in_5 = shm->var_in_5;
        tmp_var_in_6 = shm->var_in_6;
        changed = true;
    }
    SHM_UNLOCK();

    if (changed) {
                __SET_VAR(STD_RESSOURCE__INST_MAINTASK_MAIN.,IN_START,,(tmp_var_in_0 ? __BOOL_LITERAL(TRUE) : __BOOL_LITERAL(FALSE)));
                __SET_VAR(STD_RESSOURCE__MAININST.,STARTBTN,,(tmp_var_in_3 ? __BOOL_LITERAL(TRUE) : __BOOL_LITERAL(FALSE)));
                __SET_VAR(STD_RESSOURCE__MAININST.,STOPBTN,,(tmp_var_in_4 ? __BOOL_LITERAL(TRUE) : __BOOL_LITERAL(FALSE)));
                __SET_VAR(STD_RESSOURCE__MAININST.,FAULT,,(tmp_var_in_5 ? __BOOL_LITERAL(TRUE) : __BOOL_LITERAL(FALSE)));
                __SET_VAR(STD_RESSOURCE__MAININST.,MODBUSHOLDING0,,tmp_var_in_6);
        *last_in_seq = seq;
    }
}

static void write_outputs_to_shm(void) {
    SHM_LOCK();
        shm->var_out_0 = (__GET_VAR(STD_RESSOURCE__INST_MAINTASK_MAIN.IN_START,) ? 1 : 0);
        shm->var_out_1 = (__GET_VAR(STD_RESSOURCE__INST_MAINTASK_MAIN.OUT_RUN,) ? 1 : 0);
        shm->var_out_2 = (int32_t)__GET_VAR(STD_RESSOURCE__INST_MAINTASK_MAIN.CYCLECNT,);
        shm->var_out_3 = (__GET_VAR(STD_RESSOURCE__MAININST.STARTBTN,) ? 1 : 0);
        shm->var_out_4 = (__GET_VAR(STD_RESSOURCE__MAININST.STOPBTN,) ? 1 : 0);
        shm->var_out_5 = (__GET_VAR(STD_RESSOURCE__MAININST.FAULT,) ? 1 : 0);
        shm->var_out_6 = (int16_t)__GET_VAR(STD_RESSOURCE__MAININST.MODBUSHOLDING0,);
        shm->var_out_7 = (__GET_VAR(STD_RESSOURCE__MAININST.MOTOR,) ? 1 : 0);
        shm->var_out_8 = (__GET_VAR(STD_RESSOURCE__MAININST.ALARM,) ? 1 : 0);
        shm->var_out_9 = (__GET_VAR(STD_RESSOURCE__MAININST.RUNNING,) ? 1 : 0);
        shm->var_out_10 = (int16_t)__GET_VAR(STD_RESSOURCE__MAININST.CNT,);
        shm->var_out_11 = (float)__GET_VAR(STD_RESSOURCE__MAININST.CNT1,);
        shm->var_out_12 = (float)__GET_VAR(STD_RESSOURCE__MAININST.TEST1,);
        shm->var_out_13 = (__GET_VAR(STD_RESSOURCE__MAININST.TIMER1.IN,) ? 1 : 0);
        shm->var_out_14_sec = (int64_t)(__GET_VAR(STD_RESSOURCE__MAININST.TIMER1.PT,)).tv_sec;
        shm->var_out_14_nsec = (int64_t)(__GET_VAR(STD_RESSOURCE__MAININST.TIMER1.PT,)).tv_nsec;
        shm->var_out_15 = (__GET_VAR(STD_RESSOURCE__MAININST.TIMER1.Q,) ? 1 : 0);
        shm->var_out_16_sec = (int64_t)(__GET_VAR(STD_RESSOURCE__MAININST.TIMER1.ET,)).tv_sec;
        shm->var_out_16_nsec = (int64_t)(__GET_VAR(STD_RESSOURCE__MAININST.TIMER1.ET,)).tv_nsec;
        shm->var_out_17 = (float)__GET_VAR(STD_RESSOURCE__MAININST.ADDER,);
        shm->var_out_18 = (float)__GET_VAR(STD_RESSOURCE__MAININST.ADDER2,);
        shm->var_out_19 = (__GET_VAR(STD_RESSOURCE__MAININST.TEST_FB1.ENABLE,) ? 1 : 0);
        shm->var_out_20 = (__GET_VAR(STD_RESSOURCE__MAININST.TEST_FB1.ACTIVE,) ? 1 : 0);
        shm->var_out_21 = (__GET_VAR(STD_RESSOURCE__MAININST.TEST_FB1.EDGETRIG.CLK,) ? 1 : 0);
        shm->var_out_22 = (__GET_VAR(STD_RESSOURCE__MAININST.TEST_FB1.EDGETRIG.Q,) ? 1 : 0);
        shm->var_out_23 = (__GET_VAR(STD_RESSOURCE__MAININST.TEST_FB1.EDGETRIG.M,) ? 1 : 0);
        shm->var_out_24 = (__GET_VAR(STD_RESSOURCE__MAININST.TEST_FB1.PULSEGEN.IN,) ? 1 : 0);
        shm->var_out_25_sec = (int64_t)(__GET_VAR(STD_RESSOURCE__MAININST.TEST_FB1.PULSEGEN.PT,)).tv_sec;
        shm->var_out_25_nsec = (int64_t)(__GET_VAR(STD_RESSOURCE__MAININST.TEST_FB1.PULSEGEN.PT,)).tv_nsec;
        shm->var_out_26 = (__GET_VAR(STD_RESSOURCE__MAININST.TEST_FB1.PULSEGEN.Q,) ? 1 : 0);
        shm->var_out_27_sec = (int64_t)(__GET_VAR(STD_RESSOURCE__MAININST.TEST_FB1.PULSEGEN.ET,)).tv_sec;
        shm->var_out_27_nsec = (int64_t)(__GET_VAR(STD_RESSOURCE__MAININST.TEST_FB1.PULSEGEN.ET,)).tv_nsec;
        shm->var_out_28 = ((*__GET_GLOBAL_GSTART1()) ? 1 : 0);
    SHM_UNLOCK();
}

/* Consume a staged scalar state snapshot once, after config_init__. */
static void apply_state_from_shm(void) {
    uint8_t state_var_out_0 = (uint8_t)0;
    bool restore_var_out_0 = false;
    uint8_t state_var_out_1 = (uint8_t)0;
    bool restore_var_out_1 = false;
    int32_t state_var_out_2 = (int32_t)0;
    bool restore_var_out_2 = false;
    uint8_t state_var_out_3 = (uint8_t)0;
    bool restore_var_out_3 = false;
    uint8_t state_var_out_4 = (uint8_t)0;
    bool restore_var_out_4 = false;
    uint8_t state_var_out_5 = (uint8_t)0;
    bool restore_var_out_5 = false;
    int16_t state_var_out_6 = (int16_t)0;
    bool restore_var_out_6 = false;
    uint8_t state_var_out_7 = (uint8_t)0;
    bool restore_var_out_7 = false;
    uint8_t state_var_out_8 = (uint8_t)0;
    bool restore_var_out_8 = false;
    uint8_t state_var_out_9 = (uint8_t)0;
    bool restore_var_out_9 = false;
    int16_t state_var_out_10 = (int16_t)0;
    bool restore_var_out_10 = false;
    float state_var_out_11 = (float)0;
    bool restore_var_out_11 = false;
    float state_var_out_12 = (float)0;
    bool restore_var_out_12 = false;
    uint8_t state_var_out_13 = (uint8_t)0;
    bool restore_var_out_13 = false;
    uint8_t state_var_out_15 = (uint8_t)0;
    bool restore_var_out_15 = false;
    float state_var_out_17 = (float)0;
    bool restore_var_out_17 = false;
    float state_var_out_18 = (float)0;
    bool restore_var_out_18 = false;
    uint8_t state_var_out_19 = (uint8_t)0;
    bool restore_var_out_19 = false;
    uint8_t state_var_out_20 = (uint8_t)0;
    bool restore_var_out_20 = false;
    uint8_t state_var_out_21 = (uint8_t)0;
    bool restore_var_out_21 = false;
    uint8_t state_var_out_22 = (uint8_t)0;
    bool restore_var_out_22 = false;
    uint8_t state_var_out_23 = (uint8_t)0;
    bool restore_var_out_23 = false;
    uint8_t state_var_out_24 = (uint8_t)0;
    bool restore_var_out_24 = false;
    uint8_t state_var_out_26 = (uint8_t)0;
    bool restore_var_out_26 = false;
    uint8_t state_var_out_28 = (uint8_t)0;
    bool restore_var_out_28 = false;
    bool restore = false;
    SHM_LOCK();
    restore = (shm->cmd_flags & 2U) != 0;
    if (restore) {
        restore_var_out_0 = shm->restore_var_out_0 != 0;
        if (restore_var_out_0) state_var_out_0 = shm->var_out_0;
        shm->restore_var_out_0 = 0;
        restore_var_out_1 = shm->restore_var_out_1 != 0;
        if (restore_var_out_1) state_var_out_1 = shm->var_out_1;
        shm->restore_var_out_1 = 0;
        restore_var_out_2 = shm->restore_var_out_2 != 0;
        if (restore_var_out_2) state_var_out_2 = shm->var_out_2;
        shm->restore_var_out_2 = 0;
        restore_var_out_3 = shm->restore_var_out_3 != 0;
        if (restore_var_out_3) state_var_out_3 = shm->var_out_3;
        shm->restore_var_out_3 = 0;
        restore_var_out_4 = shm->restore_var_out_4 != 0;
        if (restore_var_out_4) state_var_out_4 = shm->var_out_4;
        shm->restore_var_out_4 = 0;
        restore_var_out_5 = shm->restore_var_out_5 != 0;
        if (restore_var_out_5) state_var_out_5 = shm->var_out_5;
        shm->restore_var_out_5 = 0;
        restore_var_out_6 = shm->restore_var_out_6 != 0;
        if (restore_var_out_6) state_var_out_6 = shm->var_out_6;
        shm->restore_var_out_6 = 0;
        restore_var_out_7 = shm->restore_var_out_7 != 0;
        if (restore_var_out_7) state_var_out_7 = shm->var_out_7;
        shm->restore_var_out_7 = 0;
        restore_var_out_8 = shm->restore_var_out_8 != 0;
        if (restore_var_out_8) state_var_out_8 = shm->var_out_8;
        shm->restore_var_out_8 = 0;
        restore_var_out_9 = shm->restore_var_out_9 != 0;
        if (restore_var_out_9) state_var_out_9 = shm->var_out_9;
        shm->restore_var_out_9 = 0;
        restore_var_out_10 = shm->restore_var_out_10 != 0;
        if (restore_var_out_10) state_var_out_10 = shm->var_out_10;
        shm->restore_var_out_10 = 0;
        restore_var_out_11 = shm->restore_var_out_11 != 0;
        if (restore_var_out_11) state_var_out_11 = shm->var_out_11;
        shm->restore_var_out_11 = 0;
        restore_var_out_12 = shm->restore_var_out_12 != 0;
        if (restore_var_out_12) state_var_out_12 = shm->var_out_12;
        shm->restore_var_out_12 = 0;
        restore_var_out_13 = shm->restore_var_out_13 != 0;
        if (restore_var_out_13) state_var_out_13 = shm->var_out_13;
        shm->restore_var_out_13 = 0;
        restore_var_out_15 = shm->restore_var_out_15 != 0;
        if (restore_var_out_15) state_var_out_15 = shm->var_out_15;
        shm->restore_var_out_15 = 0;
        restore_var_out_17 = shm->restore_var_out_17 != 0;
        if (restore_var_out_17) state_var_out_17 = shm->var_out_17;
        shm->restore_var_out_17 = 0;
        restore_var_out_18 = shm->restore_var_out_18 != 0;
        if (restore_var_out_18) state_var_out_18 = shm->var_out_18;
        shm->restore_var_out_18 = 0;
        restore_var_out_19 = shm->restore_var_out_19 != 0;
        if (restore_var_out_19) state_var_out_19 = shm->var_out_19;
        shm->restore_var_out_19 = 0;
        restore_var_out_20 = shm->restore_var_out_20 != 0;
        if (restore_var_out_20) state_var_out_20 = shm->var_out_20;
        shm->restore_var_out_20 = 0;
        restore_var_out_21 = shm->restore_var_out_21 != 0;
        if (restore_var_out_21) state_var_out_21 = shm->var_out_21;
        shm->restore_var_out_21 = 0;
        restore_var_out_22 = shm->restore_var_out_22 != 0;
        if (restore_var_out_22) state_var_out_22 = shm->var_out_22;
        shm->restore_var_out_22 = 0;
        restore_var_out_23 = shm->restore_var_out_23 != 0;
        if (restore_var_out_23) state_var_out_23 = shm->var_out_23;
        shm->restore_var_out_23 = 0;
        restore_var_out_24 = shm->restore_var_out_24 != 0;
        if (restore_var_out_24) state_var_out_24 = shm->var_out_24;
        shm->restore_var_out_24 = 0;
        restore_var_out_26 = shm->restore_var_out_26 != 0;
        if (restore_var_out_26) state_var_out_26 = shm->var_out_26;
        shm->restore_var_out_26 = 0;
        restore_var_out_28 = shm->restore_var_out_28 != 0;
        if (restore_var_out_28) state_var_out_28 = shm->var_out_28;
        shm->restore_var_out_28 = 0;
        shm->cmd_flags &= ~2U;
    }
    SHM_UNLOCK();

    if (restore) {
        if (restore_var_out_0) { __SET_VAR(STD_RESSOURCE__INST_MAINTASK_MAIN.,IN_START,,(state_var_out_0 ? __BOOL_LITERAL(TRUE) : __BOOL_LITERAL(FALSE))); }
        if (restore_var_out_1) { __SET_VAR(STD_RESSOURCE__INST_MAINTASK_MAIN.,OUT_RUN,,(state_var_out_1 ? __BOOL_LITERAL(TRUE) : __BOOL_LITERAL(FALSE))); }
        if (restore_var_out_2) { __SET_VAR(STD_RESSOURCE__INST_MAINTASK_MAIN.,CYCLECNT,,state_var_out_2); }
        if (restore_var_out_3) { __SET_VAR(STD_RESSOURCE__MAININST.,STARTBTN,,(state_var_out_3 ? __BOOL_LITERAL(TRUE) : __BOOL_LITERAL(FALSE))); }
        if (restore_var_out_4) { __SET_VAR(STD_RESSOURCE__MAININST.,STOPBTN,,(state_var_out_4 ? __BOOL_LITERAL(TRUE) : __BOOL_LITERAL(FALSE))); }
        if (restore_var_out_5) { __SET_VAR(STD_RESSOURCE__MAININST.,FAULT,,(state_var_out_5 ? __BOOL_LITERAL(TRUE) : __BOOL_LITERAL(FALSE))); }
        if (restore_var_out_6) { __SET_VAR(STD_RESSOURCE__MAININST.,MODBUSHOLDING0,,state_var_out_6); }
        if (restore_var_out_7) { __SET_VAR(STD_RESSOURCE__MAININST.,MOTOR,,(state_var_out_7 ? __BOOL_LITERAL(TRUE) : __BOOL_LITERAL(FALSE))); }
        if (restore_var_out_8) { __SET_VAR(STD_RESSOURCE__MAININST.,ALARM,,(state_var_out_8 ? __BOOL_LITERAL(TRUE) : __BOOL_LITERAL(FALSE))); }
        if (restore_var_out_9) { __SET_VAR(STD_RESSOURCE__MAININST.,RUNNING,,(state_var_out_9 ? __BOOL_LITERAL(TRUE) : __BOOL_LITERAL(FALSE))); }
        if (restore_var_out_10) { __SET_VAR(STD_RESSOURCE__MAININST.,CNT,,state_var_out_10); }
        if (restore_var_out_11) { __SET_VAR(STD_RESSOURCE__MAININST.,CNT1,,state_var_out_11); }
        if (restore_var_out_12) { __SET_VAR(STD_RESSOURCE__MAININST.,TEST1,,state_var_out_12); }
        if (restore_var_out_13) { __SET_VAR(STD_RESSOURCE__MAININST.,TIMER1.IN,,(state_var_out_13 ? __BOOL_LITERAL(TRUE) : __BOOL_LITERAL(FALSE))); }
        if (restore_var_out_15) { __SET_VAR(STD_RESSOURCE__MAININST.,TIMER1.Q,,(state_var_out_15 ? __BOOL_LITERAL(TRUE) : __BOOL_LITERAL(FALSE))); }
        if (restore_var_out_17) { __SET_VAR(STD_RESSOURCE__MAININST.,ADDER,,state_var_out_17); }
        if (restore_var_out_18) { __SET_VAR(STD_RESSOURCE__MAININST.,ADDER2,,state_var_out_18); }
        if (restore_var_out_19) { __SET_VAR(STD_RESSOURCE__MAININST.,TEST_FB1.ENABLE,,(state_var_out_19 ? __BOOL_LITERAL(TRUE) : __BOOL_LITERAL(FALSE))); }
        if (restore_var_out_20) { __SET_VAR(STD_RESSOURCE__MAININST.,TEST_FB1.ACTIVE,,(state_var_out_20 ? __BOOL_LITERAL(TRUE) : __BOOL_LITERAL(FALSE))); }
        if (restore_var_out_21) { __SET_VAR(STD_RESSOURCE__MAININST.,TEST_FB1.EDGETRIG.CLK,,(state_var_out_21 ? __BOOL_LITERAL(TRUE) : __BOOL_LITERAL(FALSE))); }
        if (restore_var_out_22) { __SET_VAR(STD_RESSOURCE__MAININST.,TEST_FB1.EDGETRIG.Q,,(state_var_out_22 ? __BOOL_LITERAL(TRUE) : __BOOL_LITERAL(FALSE))); }
        if (restore_var_out_23) { __SET_VAR(STD_RESSOURCE__MAININST.,TEST_FB1.EDGETRIG.M,,(state_var_out_23 ? __BOOL_LITERAL(TRUE) : __BOOL_LITERAL(FALSE))); }
        if (restore_var_out_24) { __SET_VAR(STD_RESSOURCE__MAININST.,TEST_FB1.PULSEGEN.IN,,(state_var_out_24 ? __BOOL_LITERAL(TRUE) : __BOOL_LITERAL(FALSE))); }
        if (restore_var_out_26) { __SET_VAR(STD_RESSOURCE__MAININST.,TEST_FB1.PULSEGEN.Q,,(state_var_out_26 ? __BOOL_LITERAL(TRUE) : __BOOL_LITERAL(FALSE))); }
        if (restore_var_out_28) { if (!__IS_GLOBAL_GSTART1_FORCED()) *(__GET_GLOBAL_GSTART1()) = (state_var_out_28 ? __BOOL_LITERAL(TRUE) : __BOOL_LITERAL(FALSE)); }
    }
}

/* Force is applied by the native PLC thread, not by an asynchronous JS write. */
static void apply_force_from_shm(void) {
    uint8_t force_value_var_out_0 = (uint8_t)0;
    bool force_active_var_out_0 = false;
    uint8_t force_value_var_out_1 = (uint8_t)0;
    bool force_active_var_out_1 = false;
    int32_t force_value_var_out_2 = (int32_t)0;
    bool force_active_var_out_2 = false;
    uint8_t force_value_var_out_3 = (uint8_t)0;
    bool force_active_var_out_3 = false;
    uint8_t force_value_var_out_4 = (uint8_t)0;
    bool force_active_var_out_4 = false;
    uint8_t force_value_var_out_5 = (uint8_t)0;
    bool force_active_var_out_5 = false;
    int16_t force_value_var_out_6 = (int16_t)0;
    bool force_active_var_out_6 = false;
    uint8_t force_value_var_out_7 = (uint8_t)0;
    bool force_active_var_out_7 = false;
    uint8_t force_value_var_out_8 = (uint8_t)0;
    bool force_active_var_out_8 = false;
    uint8_t force_value_var_out_9 = (uint8_t)0;
    bool force_active_var_out_9 = false;
    int16_t force_value_var_out_10 = (int16_t)0;
    bool force_active_var_out_10 = false;
    float force_value_var_out_11 = (float)0;
    bool force_active_var_out_11 = false;
    float force_value_var_out_12 = (float)0;
    bool force_active_var_out_12 = false;
    uint8_t force_value_var_out_13 = (uint8_t)0;
    bool force_active_var_out_13 = false;
    uint8_t force_value_var_out_15 = (uint8_t)0;
    bool force_active_var_out_15 = false;
    float force_value_var_out_17 = (float)0;
    bool force_active_var_out_17 = false;
    float force_value_var_out_18 = (float)0;
    bool force_active_var_out_18 = false;
    uint8_t force_value_var_out_19 = (uint8_t)0;
    bool force_active_var_out_19 = false;
    uint8_t force_value_var_out_20 = (uint8_t)0;
    bool force_active_var_out_20 = false;
    uint8_t force_value_var_out_21 = (uint8_t)0;
    bool force_active_var_out_21 = false;
    uint8_t force_value_var_out_22 = (uint8_t)0;
    bool force_active_var_out_22 = false;
    uint8_t force_value_var_out_23 = (uint8_t)0;
    bool force_active_var_out_23 = false;
    uint8_t force_value_var_out_24 = (uint8_t)0;
    bool force_active_var_out_24 = false;
    uint8_t force_value_var_out_26 = (uint8_t)0;
    bool force_active_var_out_26 = false;
    uint8_t force_value_var_out_28 = (uint8_t)0;
    bool force_active_var_out_28 = false;
    SHM_LOCK();
    force_active_var_out_0 = shm->force_var_out_0 != 0;
    if (force_active_var_out_0) force_value_var_out_0 = shm->force_value_var_out_0;
    force_active_var_out_1 = shm->force_var_out_1 != 0;
    if (force_active_var_out_1) force_value_var_out_1 = shm->force_value_var_out_1;
    force_active_var_out_2 = shm->force_var_out_2 != 0;
    if (force_active_var_out_2) force_value_var_out_2 = shm->force_value_var_out_2;
    force_active_var_out_3 = shm->force_var_out_3 != 0;
    if (force_active_var_out_3) force_value_var_out_3 = shm->force_value_var_out_3;
    force_active_var_out_4 = shm->force_var_out_4 != 0;
    if (force_active_var_out_4) force_value_var_out_4 = shm->force_value_var_out_4;
    force_active_var_out_5 = shm->force_var_out_5 != 0;
    if (force_active_var_out_5) force_value_var_out_5 = shm->force_value_var_out_5;
    force_active_var_out_6 = shm->force_var_out_6 != 0;
    if (force_active_var_out_6) force_value_var_out_6 = shm->force_value_var_out_6;
    force_active_var_out_7 = shm->force_var_out_7 != 0;
    if (force_active_var_out_7) force_value_var_out_7 = shm->force_value_var_out_7;
    force_active_var_out_8 = shm->force_var_out_8 != 0;
    if (force_active_var_out_8) force_value_var_out_8 = shm->force_value_var_out_8;
    force_active_var_out_9 = shm->force_var_out_9 != 0;
    if (force_active_var_out_9) force_value_var_out_9 = shm->force_value_var_out_9;
    force_active_var_out_10 = shm->force_var_out_10 != 0;
    if (force_active_var_out_10) force_value_var_out_10 = shm->force_value_var_out_10;
    force_active_var_out_11 = shm->force_var_out_11 != 0;
    if (force_active_var_out_11) force_value_var_out_11 = shm->force_value_var_out_11;
    force_active_var_out_12 = shm->force_var_out_12 != 0;
    if (force_active_var_out_12) force_value_var_out_12 = shm->force_value_var_out_12;
    force_active_var_out_13 = shm->force_var_out_13 != 0;
    if (force_active_var_out_13) force_value_var_out_13 = shm->force_value_var_out_13;
    force_active_var_out_15 = shm->force_var_out_15 != 0;
    if (force_active_var_out_15) force_value_var_out_15 = shm->force_value_var_out_15;
    force_active_var_out_17 = shm->force_var_out_17 != 0;
    if (force_active_var_out_17) force_value_var_out_17 = shm->force_value_var_out_17;
    force_active_var_out_18 = shm->force_var_out_18 != 0;
    if (force_active_var_out_18) force_value_var_out_18 = shm->force_value_var_out_18;
    force_active_var_out_19 = shm->force_var_out_19 != 0;
    if (force_active_var_out_19) force_value_var_out_19 = shm->force_value_var_out_19;
    force_active_var_out_20 = shm->force_var_out_20 != 0;
    if (force_active_var_out_20) force_value_var_out_20 = shm->force_value_var_out_20;
    force_active_var_out_21 = shm->force_var_out_21 != 0;
    if (force_active_var_out_21) force_value_var_out_21 = shm->force_value_var_out_21;
    force_active_var_out_22 = shm->force_var_out_22 != 0;
    if (force_active_var_out_22) force_value_var_out_22 = shm->force_value_var_out_22;
    force_active_var_out_23 = shm->force_var_out_23 != 0;
    if (force_active_var_out_23) force_value_var_out_23 = shm->force_value_var_out_23;
    force_active_var_out_24 = shm->force_var_out_24 != 0;
    if (force_active_var_out_24) force_value_var_out_24 = shm->force_value_var_out_24;
    force_active_var_out_26 = shm->force_var_out_26 != 0;
    if (force_active_var_out_26) force_value_var_out_26 = shm->force_value_var_out_26;
    force_active_var_out_28 = shm->force_var_out_28 != 0;
    if (force_active_var_out_28) force_value_var_out_28 = shm->force_value_var_out_28;
    SHM_UNLOCK();
    if (force_active_var_out_0) { __SET_VAR(STD_RESSOURCE__INST_MAINTASK_MAIN.,IN_START,,(force_value_var_out_0 ? __BOOL_LITERAL(TRUE) : __BOOL_LITERAL(FALSE))); }
    if (force_active_var_out_1) { __SET_VAR(STD_RESSOURCE__INST_MAINTASK_MAIN.,OUT_RUN,,(force_value_var_out_1 ? __BOOL_LITERAL(TRUE) : __BOOL_LITERAL(FALSE))); }
    if (force_active_var_out_2) { __SET_VAR(STD_RESSOURCE__INST_MAINTASK_MAIN.,CYCLECNT,,force_value_var_out_2); }
    if (force_active_var_out_3) { __SET_VAR(STD_RESSOURCE__MAININST.,STARTBTN,,(force_value_var_out_3 ? __BOOL_LITERAL(TRUE) : __BOOL_LITERAL(FALSE))); }
    if (force_active_var_out_4) { __SET_VAR(STD_RESSOURCE__MAININST.,STOPBTN,,(force_value_var_out_4 ? __BOOL_LITERAL(TRUE) : __BOOL_LITERAL(FALSE))); }
    if (force_active_var_out_5) { __SET_VAR(STD_RESSOURCE__MAININST.,FAULT,,(force_value_var_out_5 ? __BOOL_LITERAL(TRUE) : __BOOL_LITERAL(FALSE))); }
    if (force_active_var_out_6) { __SET_VAR(STD_RESSOURCE__MAININST.,MODBUSHOLDING0,,force_value_var_out_6); }
    if (force_active_var_out_7) { __SET_VAR(STD_RESSOURCE__MAININST.,MOTOR,,(force_value_var_out_7 ? __BOOL_LITERAL(TRUE) : __BOOL_LITERAL(FALSE))); }
    if (force_active_var_out_8) { __SET_VAR(STD_RESSOURCE__MAININST.,ALARM,,(force_value_var_out_8 ? __BOOL_LITERAL(TRUE) : __BOOL_LITERAL(FALSE))); }
    if (force_active_var_out_9) { __SET_VAR(STD_RESSOURCE__MAININST.,RUNNING,,(force_value_var_out_9 ? __BOOL_LITERAL(TRUE) : __BOOL_LITERAL(FALSE))); }
    if (force_active_var_out_10) { __SET_VAR(STD_RESSOURCE__MAININST.,CNT,,force_value_var_out_10); }
    if (force_active_var_out_11) { __SET_VAR(STD_RESSOURCE__MAININST.,CNT1,,force_value_var_out_11); }
    if (force_active_var_out_12) { __SET_VAR(STD_RESSOURCE__MAININST.,TEST1,,force_value_var_out_12); }
    if (force_active_var_out_13) { __SET_VAR(STD_RESSOURCE__MAININST.,TIMER1.IN,,(force_value_var_out_13 ? __BOOL_LITERAL(TRUE) : __BOOL_LITERAL(FALSE))); }
    if (force_active_var_out_15) { __SET_VAR(STD_RESSOURCE__MAININST.,TIMER1.Q,,(force_value_var_out_15 ? __BOOL_LITERAL(TRUE) : __BOOL_LITERAL(FALSE))); }
    if (force_active_var_out_17) { __SET_VAR(STD_RESSOURCE__MAININST.,ADDER,,force_value_var_out_17); }
    if (force_active_var_out_18) { __SET_VAR(STD_RESSOURCE__MAININST.,ADDER2,,force_value_var_out_18); }
    if (force_active_var_out_19) { __SET_VAR(STD_RESSOURCE__MAININST.,TEST_FB1.ENABLE,,(force_value_var_out_19 ? __BOOL_LITERAL(TRUE) : __BOOL_LITERAL(FALSE))); }
    if (force_active_var_out_20) { __SET_VAR(STD_RESSOURCE__MAININST.,TEST_FB1.ACTIVE,,(force_value_var_out_20 ? __BOOL_LITERAL(TRUE) : __BOOL_LITERAL(FALSE))); }
    if (force_active_var_out_21) { __SET_VAR(STD_RESSOURCE__MAININST.,TEST_FB1.EDGETRIG.CLK,,(force_value_var_out_21 ? __BOOL_LITERAL(TRUE) : __BOOL_LITERAL(FALSE))); }
    if (force_active_var_out_22) { __SET_VAR(STD_RESSOURCE__MAININST.,TEST_FB1.EDGETRIG.Q,,(force_value_var_out_22 ? __BOOL_LITERAL(TRUE) : __BOOL_LITERAL(FALSE))); }
    if (force_active_var_out_23) { __SET_VAR(STD_RESSOURCE__MAININST.,TEST_FB1.EDGETRIG.M,,(force_value_var_out_23 ? __BOOL_LITERAL(TRUE) : __BOOL_LITERAL(FALSE))); }
    if (force_active_var_out_24) { __SET_VAR(STD_RESSOURCE__MAININST.,TEST_FB1.PULSEGEN.IN,,(force_value_var_out_24 ? __BOOL_LITERAL(TRUE) : __BOOL_LITERAL(FALSE))); }
    if (force_active_var_out_26) { __SET_VAR(STD_RESSOURCE__MAININST.,TEST_FB1.PULSEGEN.Q,,(force_value_var_out_26 ? __BOOL_LITERAL(TRUE) : __BOOL_LITERAL(FALSE))); }
    if (force_active_var_out_28) { *(__GET_GLOBAL_GSTART1()) = (force_value_var_out_28 ? __BOOL_LITERAL(TRUE) : __BOOL_LITERAL(FALSE)); }
}

/* Online Write is a one-shot command, consumed once before the next PLC scan. */
static void apply_online_writes_from_shm(void) {
    uint8_t write_value_var_out_0 = (uint8_t)0;
    bool write_pending_var_out_0 = false;
    uint8_t write_value_var_out_1 = (uint8_t)0;
    bool write_pending_var_out_1 = false;
    int32_t write_value_var_out_2 = (int32_t)0;
    bool write_pending_var_out_2 = false;
    uint8_t write_value_var_out_3 = (uint8_t)0;
    bool write_pending_var_out_3 = false;
    uint8_t write_value_var_out_4 = (uint8_t)0;
    bool write_pending_var_out_4 = false;
    uint8_t write_value_var_out_5 = (uint8_t)0;
    bool write_pending_var_out_5 = false;
    int16_t write_value_var_out_6 = (int16_t)0;
    bool write_pending_var_out_6 = false;
    uint8_t write_value_var_out_7 = (uint8_t)0;
    bool write_pending_var_out_7 = false;
    uint8_t write_value_var_out_8 = (uint8_t)0;
    bool write_pending_var_out_8 = false;
    uint8_t write_value_var_out_9 = (uint8_t)0;
    bool write_pending_var_out_9 = false;
    int16_t write_value_var_out_10 = (int16_t)0;
    bool write_pending_var_out_10 = false;
    float write_value_var_out_11 = (float)0;
    bool write_pending_var_out_11 = false;
    float write_value_var_out_12 = (float)0;
    bool write_pending_var_out_12 = false;
    uint8_t write_value_var_out_13 = (uint8_t)0;
    bool write_pending_var_out_13 = false;
    uint8_t write_value_var_out_15 = (uint8_t)0;
    bool write_pending_var_out_15 = false;
    float write_value_var_out_17 = (float)0;
    bool write_pending_var_out_17 = false;
    float write_value_var_out_18 = (float)0;
    bool write_pending_var_out_18 = false;
    uint8_t write_value_var_out_19 = (uint8_t)0;
    bool write_pending_var_out_19 = false;
    uint8_t write_value_var_out_20 = (uint8_t)0;
    bool write_pending_var_out_20 = false;
    uint8_t write_value_var_out_21 = (uint8_t)0;
    bool write_pending_var_out_21 = false;
    uint8_t write_value_var_out_22 = (uint8_t)0;
    bool write_pending_var_out_22 = false;
    uint8_t write_value_var_out_23 = (uint8_t)0;
    bool write_pending_var_out_23 = false;
    uint8_t write_value_var_out_24 = (uint8_t)0;
    bool write_pending_var_out_24 = false;
    uint8_t write_value_var_out_26 = (uint8_t)0;
    bool write_pending_var_out_26 = false;
    uint8_t write_value_var_out_28 = (uint8_t)0;
    bool write_pending_var_out_28 = false;
    SHM_LOCK();
    write_pending_var_out_0 = shm->write_var_out_0 != 0;
    if (write_pending_var_out_0) { write_value_var_out_0 = shm->write_value_var_out_0; shm->write_var_out_0 = 0; }
    write_pending_var_out_1 = shm->write_var_out_1 != 0;
    if (write_pending_var_out_1) { write_value_var_out_1 = shm->write_value_var_out_1; shm->write_var_out_1 = 0; }
    write_pending_var_out_2 = shm->write_var_out_2 != 0;
    if (write_pending_var_out_2) { write_value_var_out_2 = shm->write_value_var_out_2; shm->write_var_out_2 = 0; }
    write_pending_var_out_3 = shm->write_var_out_3 != 0;
    if (write_pending_var_out_3) { write_value_var_out_3 = shm->write_value_var_out_3; shm->write_var_out_3 = 0; }
    write_pending_var_out_4 = shm->write_var_out_4 != 0;
    if (write_pending_var_out_4) { write_value_var_out_4 = shm->write_value_var_out_4; shm->write_var_out_4 = 0; }
    write_pending_var_out_5 = shm->write_var_out_5 != 0;
    if (write_pending_var_out_5) { write_value_var_out_5 = shm->write_value_var_out_5; shm->write_var_out_5 = 0; }
    write_pending_var_out_6 = shm->write_var_out_6 != 0;
    if (write_pending_var_out_6) { write_value_var_out_6 = shm->write_value_var_out_6; shm->write_var_out_6 = 0; }
    write_pending_var_out_7 = shm->write_var_out_7 != 0;
    if (write_pending_var_out_7) { write_value_var_out_7 = shm->write_value_var_out_7; shm->write_var_out_7 = 0; }
    write_pending_var_out_8 = shm->write_var_out_8 != 0;
    if (write_pending_var_out_8) { write_value_var_out_8 = shm->write_value_var_out_8; shm->write_var_out_8 = 0; }
    write_pending_var_out_9 = shm->write_var_out_9 != 0;
    if (write_pending_var_out_9) { write_value_var_out_9 = shm->write_value_var_out_9; shm->write_var_out_9 = 0; }
    write_pending_var_out_10 = shm->write_var_out_10 != 0;
    if (write_pending_var_out_10) { write_value_var_out_10 = shm->write_value_var_out_10; shm->write_var_out_10 = 0; }
    write_pending_var_out_11 = shm->write_var_out_11 != 0;
    if (write_pending_var_out_11) { write_value_var_out_11 = shm->write_value_var_out_11; shm->write_var_out_11 = 0; }
    write_pending_var_out_12 = shm->write_var_out_12 != 0;
    if (write_pending_var_out_12) { write_value_var_out_12 = shm->write_value_var_out_12; shm->write_var_out_12 = 0; }
    write_pending_var_out_13 = shm->write_var_out_13 != 0;
    if (write_pending_var_out_13) { write_value_var_out_13 = shm->write_value_var_out_13; shm->write_var_out_13 = 0; }
    write_pending_var_out_15 = shm->write_var_out_15 != 0;
    if (write_pending_var_out_15) { write_value_var_out_15 = shm->write_value_var_out_15; shm->write_var_out_15 = 0; }
    write_pending_var_out_17 = shm->write_var_out_17 != 0;
    if (write_pending_var_out_17) { write_value_var_out_17 = shm->write_value_var_out_17; shm->write_var_out_17 = 0; }
    write_pending_var_out_18 = shm->write_var_out_18 != 0;
    if (write_pending_var_out_18) { write_value_var_out_18 = shm->write_value_var_out_18; shm->write_var_out_18 = 0; }
    write_pending_var_out_19 = shm->write_var_out_19 != 0;
    if (write_pending_var_out_19) { write_value_var_out_19 = shm->write_value_var_out_19; shm->write_var_out_19 = 0; }
    write_pending_var_out_20 = shm->write_var_out_20 != 0;
    if (write_pending_var_out_20) { write_value_var_out_20 = shm->write_value_var_out_20; shm->write_var_out_20 = 0; }
    write_pending_var_out_21 = shm->write_var_out_21 != 0;
    if (write_pending_var_out_21) { write_value_var_out_21 = shm->write_value_var_out_21; shm->write_var_out_21 = 0; }
    write_pending_var_out_22 = shm->write_var_out_22 != 0;
    if (write_pending_var_out_22) { write_value_var_out_22 = shm->write_value_var_out_22; shm->write_var_out_22 = 0; }
    write_pending_var_out_23 = shm->write_var_out_23 != 0;
    if (write_pending_var_out_23) { write_value_var_out_23 = shm->write_value_var_out_23; shm->write_var_out_23 = 0; }
    write_pending_var_out_24 = shm->write_var_out_24 != 0;
    if (write_pending_var_out_24) { write_value_var_out_24 = shm->write_value_var_out_24; shm->write_var_out_24 = 0; }
    write_pending_var_out_26 = shm->write_var_out_26 != 0;
    if (write_pending_var_out_26) { write_value_var_out_26 = shm->write_value_var_out_26; shm->write_var_out_26 = 0; }
    write_pending_var_out_28 = shm->write_var_out_28 != 0;
    if (write_pending_var_out_28) { write_value_var_out_28 = shm->write_value_var_out_28; shm->write_var_out_28 = 0; }
    SHM_UNLOCK();
    if (write_pending_var_out_0) { __SET_VAR(STD_RESSOURCE__INST_MAINTASK_MAIN.,IN_START,,(write_value_var_out_0 ? __BOOL_LITERAL(TRUE) : __BOOL_LITERAL(FALSE))); }
    if (write_pending_var_out_1) { __SET_VAR(STD_RESSOURCE__INST_MAINTASK_MAIN.,OUT_RUN,,(write_value_var_out_1 ? __BOOL_LITERAL(TRUE) : __BOOL_LITERAL(FALSE))); }
    if (write_pending_var_out_2) { __SET_VAR(STD_RESSOURCE__INST_MAINTASK_MAIN.,CYCLECNT,,write_value_var_out_2); }
    if (write_pending_var_out_3) { __SET_VAR(STD_RESSOURCE__MAININST.,STARTBTN,,(write_value_var_out_3 ? __BOOL_LITERAL(TRUE) : __BOOL_LITERAL(FALSE))); }
    if (write_pending_var_out_4) { __SET_VAR(STD_RESSOURCE__MAININST.,STOPBTN,,(write_value_var_out_4 ? __BOOL_LITERAL(TRUE) : __BOOL_LITERAL(FALSE))); }
    if (write_pending_var_out_5) { __SET_VAR(STD_RESSOURCE__MAININST.,FAULT,,(write_value_var_out_5 ? __BOOL_LITERAL(TRUE) : __BOOL_LITERAL(FALSE))); }
    if (write_pending_var_out_6) { __SET_VAR(STD_RESSOURCE__MAININST.,MODBUSHOLDING0,,write_value_var_out_6); }
    if (write_pending_var_out_7) { __SET_VAR(STD_RESSOURCE__MAININST.,MOTOR,,(write_value_var_out_7 ? __BOOL_LITERAL(TRUE) : __BOOL_LITERAL(FALSE))); }
    if (write_pending_var_out_8) { __SET_VAR(STD_RESSOURCE__MAININST.,ALARM,,(write_value_var_out_8 ? __BOOL_LITERAL(TRUE) : __BOOL_LITERAL(FALSE))); }
    if (write_pending_var_out_9) { __SET_VAR(STD_RESSOURCE__MAININST.,RUNNING,,(write_value_var_out_9 ? __BOOL_LITERAL(TRUE) : __BOOL_LITERAL(FALSE))); }
    if (write_pending_var_out_10) { __SET_VAR(STD_RESSOURCE__MAININST.,CNT,,write_value_var_out_10); }
    if (write_pending_var_out_11) { __SET_VAR(STD_RESSOURCE__MAININST.,CNT1,,write_value_var_out_11); }
    if (write_pending_var_out_12) { __SET_VAR(STD_RESSOURCE__MAININST.,TEST1,,write_value_var_out_12); }
    if (write_pending_var_out_13) { __SET_VAR(STD_RESSOURCE__MAININST.,TIMER1.IN,,(write_value_var_out_13 ? __BOOL_LITERAL(TRUE) : __BOOL_LITERAL(FALSE))); }
    if (write_pending_var_out_15) { __SET_VAR(STD_RESSOURCE__MAININST.,TIMER1.Q,,(write_value_var_out_15 ? __BOOL_LITERAL(TRUE) : __BOOL_LITERAL(FALSE))); }
    if (write_pending_var_out_17) { __SET_VAR(STD_RESSOURCE__MAININST.,ADDER,,write_value_var_out_17); }
    if (write_pending_var_out_18) { __SET_VAR(STD_RESSOURCE__MAININST.,ADDER2,,write_value_var_out_18); }
    if (write_pending_var_out_19) { __SET_VAR(STD_RESSOURCE__MAININST.,TEST_FB1.ENABLE,,(write_value_var_out_19 ? __BOOL_LITERAL(TRUE) : __BOOL_LITERAL(FALSE))); }
    if (write_pending_var_out_20) { __SET_VAR(STD_RESSOURCE__MAININST.,TEST_FB1.ACTIVE,,(write_value_var_out_20 ? __BOOL_LITERAL(TRUE) : __BOOL_LITERAL(FALSE))); }
    if (write_pending_var_out_21) { __SET_VAR(STD_RESSOURCE__MAININST.,TEST_FB1.EDGETRIG.CLK,,(write_value_var_out_21 ? __BOOL_LITERAL(TRUE) : __BOOL_LITERAL(FALSE))); }
    if (write_pending_var_out_22) { __SET_VAR(STD_RESSOURCE__MAININST.,TEST_FB1.EDGETRIG.Q,,(write_value_var_out_22 ? __BOOL_LITERAL(TRUE) : __BOOL_LITERAL(FALSE))); }
    if (write_pending_var_out_23) { __SET_VAR(STD_RESSOURCE__MAININST.,TEST_FB1.EDGETRIG.M,,(write_value_var_out_23 ? __BOOL_LITERAL(TRUE) : __BOOL_LITERAL(FALSE))); }
    if (write_pending_var_out_24) { __SET_VAR(STD_RESSOURCE__MAININST.,TEST_FB1.PULSEGEN.IN,,(write_value_var_out_24 ? __BOOL_LITERAL(TRUE) : __BOOL_LITERAL(FALSE))); }
    if (write_pending_var_out_26) { __SET_VAR(STD_RESSOURCE__MAININST.,TEST_FB1.PULSEGEN.Q,,(write_value_var_out_26 ? __BOOL_LITERAL(TRUE) : __BOOL_LITERAL(FALSE))); }
    if (write_pending_var_out_28) { *(__GET_GLOBAL_GSTART1()) = (write_value_var_out_28 ? __BOOL_LITERAL(TRUE) : __BOOL_LITERAL(FALSE)); }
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
        int64_t jitter_ns;
        if (scan_start_ns >= next_tick_ns) {
            uint64_t late_ns = scan_start_ns - next_tick_ns;
            jitter_ns = late_ns > (uint64_t)INT64_MAX ? INT64_MAX : (int64_t)late_ns;
        } else {
            uint64_t early_ns = next_tick_ns - scan_start_ns;
            jitter_ns = early_ns > (uint64_t)INT64_MAX ? INT64_MIN : -(int64_t)early_ns;
        }
        int64_t jitter_us = jitter_ns / 1000LL;
        if (jitter_us > INT32_MAX) jitter_us = INT32_MAX;
        if (jitter_us < INT32_MIN) jitter_us = INT32_MIN;
        shm->last_jitter_us = (int32_t)jitter_us;
        if (shm->cmd_flags & 1U) {
            shm->max_scan_us = 0;
            shm->cmd_flags &= ~1U;
        }
        SHM_UNLOCK();

        // 1. Читаем входы и восстановленные RETAIN-значения из SharedArrayBuffer
        apply_inputs_from_shm(&last_in_seq);
        apply_online_writes_from_shm();
        apply_force_from_shm();

        // 2. Обновляем системное время МЭК
        __CURRENT_TIME.tv_sec  = (long)(scan_start_ns / 1000000000ULL);
        __CURRENT_TIME.tv_nsec = (long)(scan_start_ns % 1000000000ULL);

        // 3. Выполняем скан ПЛК
        config_run__(current_tick++);
        // Reassert after logic: a normal assignment cannot leave the variable
        // changed at the end of the scan. Reads after an assignment within this
        // same scan are not intercepted (see README semantics/limitations).
        apply_force_from_shm();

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
            while (nanosleep(&req, &req) != 0 && errno == EINTR) {
                /* Continue the remaining relative sleep after a signal. */
            }
        }
#else
        struct timespec ts;
        ts.tv_sec  = (time_t)(next_tick_ns / 1000000000ULL);
        ts.tv_nsec = (long)(next_tick_ns % 1000000000ULL);
        while (clock_nanosleep(CLOCK_MONOTONIC, TIMER_ABSTIME, &ts, NULL) == EINTR) {
            /* Absolute deadline is unchanged after an interrupted wait. */
        }
#endif
    }
}

#ifdef _WIN32
static DWORD WINAPI thread_entry(LPVOID arg) { (void)arg; run_plc_cycle_loop(); return 0; }
#else
static void* thread_entry(void* arg) { (void)arg; run_plc_cycle_loop(); return NULL; }
#endif

EXPORT void plc_init_only(void* shared_buffer_ptr) {
    shm = (SharedMemoryLayout*)shared_buffer_ptr;
    config_init__();
    uint32_t dummy_seq = 0;
    apply_inputs_from_shm(&dummy_seq);
    apply_state_from_shm();
    apply_online_writes_from_shm();
    apply_force_from_shm();
    write_outputs_to_shm();
}

EXPORT void plc_start(void* shared_buffer_ptr, unsigned long start_tick) {
    if (!shared_buffer_ptr) return;
    /* Initialize platform clock conversion before the PLC thread starts. */
    (void)get_monotonic_ns();
    SHM_LOCK();
    if (is_running || thread_started) { SHM_UNLOCK(); return; }
    is_running = true;
    is_paused = false;
    thread_ack_paused = false;
    SHM_UNLOCK();
    current_tick = start_tick;
    plc_init_only(shared_buffer_ptr);
#ifdef _WIN32
    plc_thread = CreateThread(NULL, 0, thread_entry, NULL, 0, NULL);
    if (plc_thread) {
        SHM_LOCK();
        thread_started = true;
        SHM_UNLOCK();
        SetThreadPriority(plc_thread, THREAD_PRIORITY_HIGHEST);
    } else {
        SHM_LOCK();
        is_running = false;
        SHM_UNLOCK();
    }
#else
    if (pthread_create(&plc_thread, NULL, thread_entry, NULL) == 0) {
        SHM_LOCK();
        thread_started = true;
        SHM_UNLOCK();
    } else {
        SHM_LOCK();
        is_running = false;
        SHM_UNLOCK();
    }
#endif
}

EXPORT int plc_pause(void) {
    SHM_LOCK();
    if (!is_running || !thread_started) { SHM_UNLOCK(); return 0; }
    if (is_paused && thread_ack_paused) { SHM_UNLOCK(); return 1; }
    is_paused = true;
    /* A previous pause acknowledgement must never satisfy a new request. */
    thread_ack_paused = false;
    SHM_UNLOCK();

    const uint64_t timeout_ns = 5000000000ULL;
    const uint64_t started_ns = get_monotonic_ns();
    for (;;) {
        SHM_LOCK();
        bool running_now = is_running;
        bool acknowledged = thread_ack_paused;
        SHM_UNLOCK();
        if (!running_now) return 0;
        if (acknowledged) return 1;
        if (get_monotonic_ns() - started_ns >= timeout_ns) {
            SHM_LOCK();
            if (is_running) {
                is_paused = false;
                thread_ack_paused = false;
            }
            SHM_UNLOCK();
            return 0;
        }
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
    thread_ack_paused = false;
    SHM_UNLOCK();
}

EXPORT int plc_is_running(void) {
    SHM_LOCK();
    int result = (is_running && thread_started) ? 1 : 0;
    SHM_UNLOCK();
    return result;
}

EXPORT unsigned long plc_get_tick(void) {
    return current_tick;
}

EXPORT void plc_stop(void) {
    SHM_LOCK();
    if (!is_running) { SHM_UNLOCK(); return; }
    is_running = false;
    is_paused = false;
    bool join_thread = thread_started;
    SHM_UNLOCK();
#ifdef _WIN32
    if (join_thread && plc_thread) {
        WaitForSingleObject(plc_thread, INFINITE);
        CloseHandle(plc_thread);
        plc_thread = NULL;
    }
#else
    if (join_thread) pthread_join(plc_thread, NULL);
#endif
    SHM_LOCK();
    thread_started = false;
    shm = NULL;
    SHM_UNLOCK();
}
