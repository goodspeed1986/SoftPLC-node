#include "plc_iec_bundle.h"
#include "plc_shm_internal.h"
#include <cstdlib>
#include <cstring>

#if defined(_WIN32)
  #include <windows.h>
#else
  #include <dlfcn.h>
#endif

static bool load_library(const char *path, IecBundle &iec, std::string &error) {
    /* Libraries are never unloaded: descriptor tables point into them. */
#if defined(_WIN32)
    HMODULE h = LoadLibraryA(path);
    if (!h) { error = "LoadLibrary failed"; return false; }
    auto sym = [h](const char *n) { return (void *)GetProcAddress(h, n); };
#else
    void *h = dlopen(path, RTLD_NOW | RTLD_LOCAL);
    if (!h) { error = std::string("dlopen: ") + dlerror(); return false; }
    auto sym = [h](const char *n) { return dlsym(h, n); };
#endif
    auto u32 = [&](const char *n, uint32_t &out) {
        const uint32_t *p = (const uint32_t *)sym(n);
        if (p) out = *p; else error = std::string("missing symbol ") + n;
    };
    u32("plc_variable_descriptor_count", iec.descriptor_count);
    u32("plc_shm_required_size", iec.shm_required_size);
    u32("plc_shm_generation", iec.generation);
    u32("plc_force_table_offset", iec.force_table_offset);
    u32("plc_cmd_ring_offset", iec.cmd_ring_offset);
    u32("plc_cmd_ring_capacity", iec.cmd_ring_capacity);
    iec.descriptors = (const PlcVariableDescriptor *)sym("plc_variable_descriptors");
    /* Functions: the symbol address is the pointer itself. */
    iec.config_init = (void (*)(void))sym("config_init__");
    iec.config_run = (void (*)(unsigned long))sym("config_run__");
    iec.variables_init = (void (*)(void))sym("plc_variables_init");
    iec.current_time = sym("__CURRENT_TIME");
    const unsigned long long *tick = (const unsigned long long *)sym("common_ticktime__");
    iec.cycle_ns = tick && *tick ? (uint64_t)*tick : 10000000ULL;

    if (error.empty() && (!iec.descriptors || !iec.config_init || !iec.config_run ||
                          !iec.variables_init || !iec.current_time))
        error = "missing symbol in IEC library";
    if (error.empty() && (!iec.descriptor_count || iec.shm_required_size < PLC_SHM_HEADER_SIZE))
        error = "empty descriptor table or bad memory size";
    return error.empty();
}

PlcProgram *plc_program_load(const char *path, std::string &error) {
    PlcProgram *p = new PlcProgram();
    if (!load_library(path, p->iec, error)) { delete p; return nullptr; }
    const IecBundle &iec = p->iec;
    p->mem = (uint8_t *)calloc(1, iec.shm_required_size);
    p->before_force = (uint64_t *)calloc(iec.descriptor_count, sizeof(uint64_t));
    p->is_forced = (uint8_t *)calloc(iec.descriptor_count, 1);
    if (!p->mem || !p->before_force || !p->is_forced) {
        error = "out of memory";
        plc_program_free(p);
        return nullptr;
    }
    plc_shm_init(p->mem, iec);
    iec.config_init();
    iec.variables_init();
    for (uint32_t i = 0; i < iec.descriptor_count; ++i)
        if (iec.descriptors[i].path) p->by_path.emplace(iec.descriptors[i].path, i);
    return p;
}

void plc_program_free(PlcProgram *p) {
    if (!p) return;
    free(p->mem);
    free(p->before_force);
    free(p->is_forced);
    delete p;
}

void plc_program_plan_migration(const PlcProgram *old_program, PlcProgram *p) {
    p->migration.clear();
    p->skipped = 0;
    for (const auto &entry : p->by_path) {
        const PlcVariableDescriptor &to = p->iec.descriptors[entry.second];
        auto found = old_program->by_path.find(entry.first);
        if (found == old_program->by_path.end()) { ++p->skipped; continue; }
        const PlcVariableDescriptor &from = old_program->iec.descriptors[found->second];
        if (from.type != to.type || from.value_kind != to.value_kind ||
            from.value_size != to.value_size || !from.iec_value || !to.iec_value) {
            ++p->skipped;
            continue;
        }
        p->migration.push_back({found->second, entry.second});
    }
}
