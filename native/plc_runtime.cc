#include <napi.h>
#include "plc_shm_internal.h"
#include "plc_iec_bundle.h"
#include <cstring>
#include <cstdio>
#include <cstdlib>
#include <string>
#include <vector>

static_assert(sizeof(PlcVariableDescriptor) == 64, "PlcVariableDescriptor ABI mismatch");

extern "C" {
    int  plc_iec_load(const char *path);
    int  plc_scan_start();
    int  plc_scan_pause();
    void plc_scan_resume();
    void plc_scan_stop();
    int  plc_scan_is_running();
    int  plc_rt_status();
    void plc_shm_destroy();
}

static uint8_t *g_shm = nullptr;
static uint32_t g_shm_size = 0;
static const PlcVariableDescriptor *g_descs = nullptr;
static uint32_t g_desc_count = 0;
static std::vector<uint8_t> g_scratch;

static void ensure_scratch(uint32_t size) {
    if (g_scratch.size() < size) g_scratch.resize(size);
}

static uint32_t find_descriptor_by_path(const std::string &name) {
    for (uint32_t i = 0; i < g_desc_count; ++i) {
        if (g_descs[i].path && name == g_descs[i].path) return i;
    }
    return UINT32_MAX;
}

Napi::Value Open(const Napi::CallbackInfo &info) {
    Napi::Env env = info.Env();

    if (info.Length() < 1 || !info[0].IsString()) {
        Napi::Error::New(env, "open(path): expected string argument").ThrowAsJavaScriptException();
        return env.Undefined();
    }

    if (g_shm) {
        plc_scan_stop();
        plc_shm_destroy();
        free(g_shm);
        g_shm = nullptr;
        g_shm_size = 0;
        g_descs = nullptr;
        g_desc_count = 0;
    }

    std::string path = info[0].As<Napi::String>();

    int rc = plc_iec_load(path.c_str());
    if (rc != 0) {
        Napi::Error::New(env, "plc_iec_load failed, code=" + std::to_string(rc)).ThrowAsJavaScriptException();
        return env.Undefined();
    }

    IecBundle *b = plc_iec_current();
    if (!b || !b->descriptors || b->descriptor_count == 0) {
        Napi::Error::New(env, "plc_iec_current() returned null or empty descriptor table").ThrowAsJavaScriptException();
        return env.Undefined();
    }

    g_descs = b->descriptors;
    g_desc_count = b->descriptor_count;
    g_shm_size = b->shm_required_size;

    if (g_shm_size < PLC_SHM_HEADER_SIZE) {
        Napi::Error::New(env, "plc_shm_required_size too small: " + std::to_string(g_shm_size)).ThrowAsJavaScriptException();
        g_descs = nullptr;
        g_desc_count = 0;
        g_shm_size = 0;
        return env.Undefined();
    }

    g_shm = (uint8_t *)calloc(1, g_shm_size);
    if (!g_shm) {
        Napi::Error::New(env, "calloc failed for shm size " + std::to_string(g_shm_size)).ThrowAsJavaScriptException();
        g_descs = nullptr;
        g_desc_count = 0;
        g_shm_size = 0;
        return env.Undefined();
    }

    if (plc_shm_create(g_shm, g_shm_size, g_desc_count, b->generation,
                       b->force_table_offset, 32,
                       b->cmd_ring_offset, b->cmd_ring_capacity,
                       /* restore_flags_offset */ 0) != 0) {
        Napi::Error::New(env, "plc_shm_create failed").ThrowAsJavaScriptException();
        free(g_shm);
        g_shm = nullptr;
        g_descs = nullptr;
        g_desc_count = 0;
        g_shm_size = 0;
        return env.Undefined();
    }

    ensure_scratch(g_shm_size);
    return env.Undefined();
}

Napi::Value Close(const Napi::CallbackInfo &info) {
    Napi::Env env = info.Env();
    plc_scan_stop();
    plc_shm_destroy();
    if (g_shm) { free(g_shm); g_shm = nullptr; }
    g_descs = nullptr;
    g_desc_count = 0;
    g_shm_size = 0;
    return env.Undefined();
}

Napi::Value Start(const Napi::CallbackInfo &info) {
    return Napi::Number::New(info.Env(), plc_scan_start());
}

Napi::Value Stop(const Napi::CallbackInfo &info) {
    plc_scan_stop();
    return info.Env().Undefined();
}

Napi::Value Pause(const Napi::CallbackInfo &info) {
    return Napi::Number::New(info.Env(), plc_scan_pause());
}

Napi::Value Resume(const Napi::CallbackInfo &info) {
    plc_scan_resume();
    return info.Env().Undefined();
}

Napi::Value IsRunning(const Napi::CallbackInfo &info) {
    return Napi::Boolean::New(info.Env(), plc_scan_is_running());
}

Napi::Value RtStatus(const Napi::CallbackInfo &info) {
    return Napi::Number::New(info.Env(), plc_rt_status());
}

Napi::Value ReadOutputs(const Napi::CallbackInfo &info) {
    Napi::Env env = info.Env();
    if (!g_shm || !g_descs) return env.Null();

    ensure_scratch(g_shm_size);
    if (plc_shm_output_read_all(g_scratch.data(),
                                plc_shm_header()->force_table_offset - PLC_SHM_HEADER_SIZE) != 0) {
        Napi::Error::New(env, "output image torn; retry").ThrowAsJavaScriptException();
        return env.Undefined();
    }

    Napi::Object result = Napi::Object::New(env);
    uint8_t *img = g_scratch.data(); /* offsets include the header */

    for (uint32_t i = 0; i < g_desc_count; ++i) {
        const PlcVariableDescriptor *d = &g_descs[i];
        if (!d->path) continue;
        Napi::Value v;
        if (d->type == PLC_TYPE_TIME) {
            int64_t sec = (int64_t)atomic_load_explicit((_Atomic uint64_t *)(img + d->output_sec_offset), memory_order_relaxed);
            int64_t nsec = (int64_t)atomic_load_explicit((_Atomic uint64_t *)(img + d->output_nsec_offset), memory_order_relaxed);
            char buf[64];
            snprintf(buf, sizeof(buf), "%lld.%09lld", (long long)sec, (long long)nsec);
            v = Napi::String::New(env, buf);
        } else if (d->type == PLC_TYPE_BOOL) {
            v = Napi::Boolean::New(env,
                atomic_load_explicit((_Atomic uint8_t *)(img + d->output_offset), memory_order_relaxed) != 0);
        } else {
            switch (d->value_size) {
                case 1: v = Napi::Number::New(env, atomic_load_explicit((_Atomic int8_t *)(img + d->output_offset), memory_order_relaxed)); break;
                case 2: v = Napi::Number::New(env, atomic_load_explicit((_Atomic int16_t *)(img + d->output_offset), memory_order_relaxed)); break;
                case 4: v = Napi::Number::New(env, atomic_load_explicit((_Atomic int32_t *)(img + d->output_offset), memory_order_relaxed)); break;
                case 8: v = Napi::Number::New(env, (double)atomic_load_explicit((_Atomic int64_t *)(img + d->output_offset), memory_order_relaxed)); break;
                default: v = env.Null(); break;
            }
        }
        result.Set(d->path, v);
    }
    return result;
}

Napi::Value WriteVariables(const Napi::CallbackInfo &info) {
    Napi::Env env = info.Env();
    if (!g_shm || !g_descs) {
        Napi::Error::New(env, "PLC not opened").ThrowAsJavaScriptException();
        return env.Undefined();
    }
    if (info.Length() < 1 || !info[0].IsObject()) {
        Napi::Error::New(env, "writeVariables(obj): expected object").ThrowAsJavaScriptException();
        return env.Undefined();
    }

    Napi::Object obj = info[0].As<Napi::Object>();
    Napi::Array keys = obj.GetPropertyNames();
    int queued = 0;

    for (uint32_t k = 0; k < keys.Length(); ++k) {
        std::string name = keys.Get(k).As<Napi::String>();
        uint32_t idx = find_descriptor_by_path(name);
        if (idx == UINT32_MAX) continue;

        const PlcVariableDescriptor *d = &g_descs[idx];
        if (d->type == PLC_TYPE_TIME) continue; // TIME is read-only

        Napi::Value val = obj.Get(name);
        uint64_t lo = 0, hi = 0;

        if (d->type == PLC_TYPE_BOOL) {
            lo = val.ToBoolean() ? 1 : 0;
        } else if (d->value_size == 8) {
            lo = (uint64_t)(int64_t)val.ToNumber().Int64Value();
        } else {
            lo = (uint64_t)(int32_t)val.ToNumber().Int32Value();
        }

        if (plc_shm_cmd_push(PLC_CMD_WRITE_VAR, idx, lo, hi) == 0) ++queued;
    }

    return Napi::Number::New(env, queued);
}

Napi::Value SetForce(const Napi::CallbackInfo &info) {
    Napi::Env env = info.Env();
    if (!g_shm || !g_descs) {
        Napi::Error::New(env, "PLC not opened").ThrowAsJavaScriptException();
        return env.Undefined();
    }
    if (info.Length() < 2) {
        Napi::Error::New(env, "setForce(name, enabled, value?)").ThrowAsJavaScriptException();
        return env.Undefined();
    }

    std::string name = info[0].As<Napi::String>();
    bool enabled = info[1].ToBoolean();

    uint32_t idx = find_descriptor_by_path(name);
    if (idx == UINT32_MAX) {
        Napi::Error::New(env, "variable not found: " + name).ThrowAsJavaScriptException();
        return env.Undefined();
    }

    const PlcVariableDescriptor *d = &g_descs[idx];
    if (d->type == PLC_TYPE_TIME) {
        Napi::Error::New(env, "TIME variables cannot be forced").ThrowAsJavaScriptException();
        return env.Undefined();
    }

    uint64_t lo = 0, hi = 0;
    if (enabled && info.Length() >= 3) {
        if (d->type == PLC_TYPE_BOOL) {
            lo = info[2].ToBoolean() ? 1 : 0;
        } else if (d->value_size == 8) {
            lo = (uint64_t)(int64_t)info[2].ToNumber().Int64Value();
        } else {
            lo = (uint64_t)(int32_t)info[2].ToNumber().Int32Value();
        }
    }

    plc_shm_force_set(idx, enabled ? 1 : 0, lo, hi);
    return env.Undefined();
}

Napi::Value ReadDiag(const Napi::CallbackInfo &info) {
    Napi::Env env = info.Env();
    PlcSharedMemory *h = plc_shm_header();
    if (!h) return env.Null();

    Napi::Object o = Napi::Object::New(env);
    o.Set("lastScanUs",   atomic_load_explicit(&h->last_scan_us, memory_order_relaxed));
    o.Set("maxScanUs",    atomic_load_explicit(&h->max_scan_us, memory_order_relaxed));
    o.Set("overrunCount", atomic_load_explicit(&h->overrun_count, memory_order_relaxed));
    o.Set("targetCycleUs",atomic_load_explicit(&h->target_cycle_us, memory_order_relaxed));
    o.Set("lastJitterUs", atomic_load_explicit(&h->last_jitter_us, memory_order_relaxed));
    o.Set("outSeq",       atomic_load_explicit(&h->out_seq, memory_order_relaxed));
    o.Set("state",        atomic_load_explicit(&h->runtime_state, memory_order_relaxed));
    o.Set("heartbeat",    (double)atomic_load_explicit(&h->scan_heartbeat, memory_order_acquire));
    return o;
}

Napi::Value ResetDiag(const Napi::CallbackInfo &info) {
    Napi::Env env = info.Env();
    if (!g_shm) {
        Napi::Error::New(env, "PLC not opened").ThrowAsJavaScriptException();
        return env.Undefined();
    }
    if (plc_shm_cmd_push(PLC_CMD_RESET_DIAG, 0, 0, 0) != 0) {
        Napi::Error::New(env, "command ring is full").ThrowAsJavaScriptException();
        return env.Undefined();
    }
    return env.Undefined();
}

Napi::Object Init(Napi::Env env, Napi::Object exports) {
    exports.Set("open",           Napi::Function::New(env, Open));
    exports.Set("close",          Napi::Function::New(env, Close));
    exports.Set("start",          Napi::Function::New(env, Start));
    exports.Set("stop",           Napi::Function::New(env, Stop));
    exports.Set("pause",          Napi::Function::New(env, Pause));
    exports.Set("resume",         Napi::Function::New(env, Resume));
    exports.Set("isRunning",      Napi::Function::New(env, IsRunning));
    exports.Set("rtStatus",       Napi::Function::New(env, RtStatus));
    exports.Set("readOutputs",    Napi::Function::New(env, ReadOutputs));
    exports.Set("writeVariables", Napi::Function::New(env, WriteVariables));
    exports.Set("setForce",       Napi::Function::New(env, SetForce));
    exports.Set("readDiag",       Napi::Function::New(env, ReadDiag));
    exports.Set("resetDiagnostics", Napi::Function::New(env, ResetDiag));
    return exports;
}

NODE_API_MODULE(plc_runtime, Init)