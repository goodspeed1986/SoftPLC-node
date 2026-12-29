#include <napi.h>
#include "plc_shm_internal.h"
#include "plc_iec_bundle.h"
#include "plc_scan.h"
#include "plc_value.h"
#include <cstdio>
#include <cstring>
#include <string>
#include <vector>

static_assert(sizeof(PlcVariableDescriptor) == 64, "PlcVariableDescriptor ABI mismatch");

static std::vector<uint8_t> g_scratch;

/* Returns false (and throws) on a bad argument or a library that cannot load. */
static PlcProgram *load_argument(const Napi::CallbackInfo &info) {
    Napi::Env env = info.Env();
    if (info.Length() < 1 || !info[0].IsString()) {
        Napi::Error::New(env, "expected a library path").ThrowAsJavaScriptException();
        return nullptr;
    }
    std::string error;
    PlcProgram *p = plc_program_load(std::string(info[0].As<Napi::String>()).c_str(), error);
    if (!p) Napi::Error::New(env, error).ThrowAsJavaScriptException();
    return p;
}

Napi::Value Open(const Napi::CallbackInfo &info) {
    PlcProgram *p = load_argument(info);
    if (p) plc_scan_open(p);
    return info.Env().Undefined();
}

Napi::Value Update(const Napi::CallbackInfo &info) {
    Napi::Env env = info.Env();
    PlcProgram *p = load_argument(info);
    if (!p) return env.Undefined();
    std::string error;
    if (!plc_scan_replace(p, error)) {
        plc_program_free(p);
        Napi::Error::New(env, error).ThrowAsJavaScriptException();
        return env.Undefined();
    }
    Napi::Object result = Napi::Object::New(env);
    result.Set("restored", Napi::Number::New(env, (double)p->migration.size()));
    result.Set("skipped", Napi::Number::New(env, p->skipped));
    return result;
}

Napi::Value Close(const Napi::CallbackInfo &info) {
    plc_scan_close();
    return info.Env().Undefined();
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
    PlcProgram *p = plc_scan_program();
    if (!p) return env.Null();

    if (g_scratch.size() < p->iec.shm_required_size) g_scratch.resize(p->iec.shm_required_size);
    if (plc_shm_output_read(p->mem, g_scratch.data(), p->iec.force_table_offset) != 0) {
        Napi::Error::New(env, "output image torn; retry").ThrowAsJavaScriptException();
        return env.Undefined();
    }

    Napi::Object result = Napi::Object::New(env);
    uint8_t *img = g_scratch.data(); /* offsets include the header */

    for (uint32_t i = 0; i < p->iec.descriptor_count; ++i) {
        const PlcVariableDescriptor *d = &p->iec.descriptors[i];
        if (!d->path) continue;
        Napi::Value v;
        if (d->type == PLC_TYPE_TIME) {
            int64_t sec = 0, nsec = 0;
            memcpy(&sec, img + d->output_sec_offset, 8);
            memcpy(&nsec, img + d->output_nsec_offset, 8);
            char buf[64];
            snprintf(buf, sizeof(buf), "%lld.%09lld", (long long)sec, (long long)nsec);
            v = Napi::String::New(env, buf);
        } else if (d->type == PLC_TYPE_BOOL) {
            v = Napi::Boolean::New(env,
                img[d->output_offset] != 0);
        } else {
            uint64_t raw = 0;
            memcpy(&raw, img + d->output_offset, d->value_size <= 8 ? d->value_size : 8);
            v = Napi::Number::New(env, plc_decode_value(d, &raw));
        }
        result.Set(d->path, v);
    }
    return result;
}

Napi::Value WriteVariables(const Napi::CallbackInfo &info) {
    Napi::Env env = info.Env();
    PlcProgram *p = plc_scan_program();
    if (!p) {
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
        auto found = p->by_path.find(name);
        if (found == p->by_path.end()) continue;
        uint32_t idx = found->second;

        const PlcVariableDescriptor *d = &p->iec.descriptors[idx];
        if (d->type == PLC_TYPE_TIME) continue; // TIME is read-only

        Napi::Value val = obj.Get(name);
        uint64_t lo = 0, hi = 0;

        lo = plc_encode_value(d, d->type == PLC_TYPE_BOOL
            ? (val.ToBoolean() ? 1 : 0) : val.ToNumber().DoubleValue());

        if (plc_shm_cmd_push(p->mem, PLC_CMD_WRITE_VAR, idx, lo, hi) == 0) ++queued;
    }

    return Napi::Number::New(env, queued);
}

Napi::Value SetForce(const Napi::CallbackInfo &info) {
    Napi::Env env = info.Env();
    PlcProgram *p = plc_scan_program();
    if (!p) {
        Napi::Error::New(env, "PLC not opened").ThrowAsJavaScriptException();
        return env.Undefined();
    }
    if (info.Length() < 2) {
        Napi::Error::New(env, "setForce(name, enabled, value?)").ThrowAsJavaScriptException();
        return env.Undefined();
    }

    std::string name = info[0].As<Napi::String>();
    bool enabled = info[1].ToBoolean();

    auto found = p->by_path.find(name);
    if (found == p->by_path.end()) {
        Napi::Error::New(env, "variable not found: " + name).ThrowAsJavaScriptException();
        return env.Undefined();
    }

    uint32_t idx = found->second;
    const PlcVariableDescriptor *d = &p->iec.descriptors[idx];
    if (d->type == PLC_TYPE_TIME) {
        Napi::Error::New(env, "TIME variables cannot be forced").ThrowAsJavaScriptException();
        return env.Undefined();
    }

    uint64_t lo = 0, hi = 0;
    if (enabled && info.Length() >= 3) {
        lo = plc_encode_value(d, d->type == PLC_TYPE_BOOL
            ? (info[2].ToBoolean() ? 1 : 0) : info[2].ToNumber().DoubleValue());
    }

    plc_shm_force_set(p->mem, idx, enabled ? 1 : 0, lo, hi);
    return env.Undefined();
}

Napi::Value ReadDiag(const Napi::CallbackInfo &info) {
    Napi::Env env = info.Env();
    PlcProgram *p = plc_scan_program();
    if (!p) return env.Null();
    PlcSharedMemory *h = plc_shm_header(p->mem);

    Napi::Object o = Napi::Object::New(env);
    o.Set("lastScanUs",   h->last_scan_us.load());
    o.Set("maxScanUs",    h->max_scan_us.load());
    o.Set("overrunCount", h->overrun_count.load());
    o.Set("targetCycleUs",h->target_cycle_us.load());
    o.Set("lastJitterUs", h->last_jitter_us.load());
    o.Set("outSeq",       h->out_seq.load());
    o.Set("state",        h->runtime_state.load());
    o.Set("heartbeat",    (double)h->scan_heartbeat.load());
    return o;
}

Napi::Value ResetDiag(const Napi::CallbackInfo &info) {
    Napi::Env env = info.Env();
    PlcProgram *p = plc_scan_program();
    if (!p) {
        Napi::Error::New(env, "PLC not opened").ThrowAsJavaScriptException();
        return env.Undefined();
    }
    if (plc_shm_cmd_push(p->mem, PLC_CMD_RESET_DIAG, 0, 0, 0) != 0) {
        Napi::Error::New(env, "command ring is full").ThrowAsJavaScriptException();
        return env.Undefined();
    }
    return env.Undefined();
}

Napi::Object Init(Napi::Env env, Napi::Object exports) {
    exports.Set("open",           Napi::Function::New(env, Open));
    exports.Set("update",         Napi::Function::New(env, Update));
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