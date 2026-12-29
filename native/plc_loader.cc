#include "plc_shm_internal.h"
#include <cstring>
#include <cstdio>
#include "plc_iec_bundle.h"

#if defined(_WIN32)
  #include <windows.h>
  static HMODULE g_handle = nullptr;
#else
  #include <dlfcn.h>
  static void *g_handle = nullptr;
#endif


static IecBundle g_bundle = {};

extern "C" IecBundle *plc_iec_current(void) {
    return g_bundle.config_run ? &g_bundle : nullptr;
}

static void *lookup_sym(const char *name) {
#if defined(_WIN32)
    return (void *)GetProcAddress(g_handle, name);
#else
    return dlsym(g_handle, name);
#endif
}

extern "C" int plc_iec_load(const char *path) {
    if (!path) return -1;

    /* Do NOT dlclose a previous IEC library. Descriptor table holds pointers
     * into its memory; dlclose would make them dangle. One leaked .so per
     * Online Change — a few KB — is acceptable. */
#if defined(_WIN32)
    HMODULE h = LoadLibraryA(path);
    if (!h) return -2;
#else
    void *h = dlopen(path, RTLD_NOW | RTLD_LOCAL);
    if (!h) { fprintf(stderr, "dlopen(%s): %s\n", path, dlerror()); return -2; }
#endif
    g_handle = h;

    auto *descs = (const PlcVariableDescriptor *)lookup_sym("plc_variable_descriptors");
    auto *count = (const uint32_t *)lookup_sym("plc_variable_descriptor_count");
    auto *size  = (const uint32_t *)lookup_sym("plc_shm_required_size");
    auto *gen   = (const uint32_t *)lookup_sym("plc_shm_generation");
    auto *ft    = (const uint32_t *)lookup_sym("plc_force_table_offset");
    auto *cr    = (const uint32_t *)lookup_sym("plc_cmd_ring_offset");
    auto *cc    = (const uint32_t *)lookup_sym("plc_cmd_ring_capacity");
    auto *ci    = (void (*)(void))lookup_sym("config_init__");
    auto *crn   = (void (*)(unsigned long))lookup_sym("config_run__");
    auto *vi    = (void (*)(void))lookup_sym("plc_variables_init");
    void *now   = lookup_sym("__CURRENT_TIME"); /* a variable: the address is what we need */

    if (!descs || !count || !size || !gen || !ft || !cr || !cc || !ci || !crn || !vi || !now) {
        fprintf(stderr, "plc_iec_load(%s): missing symbol\n", path);
        return -3;
    }

    g_bundle.handle = h;
    g_bundle.config_init = ci;
    g_bundle.config_run = crn;
    g_bundle.variables_init = vi;
    g_bundle.current_time = now;
    g_bundle.descriptors = descs;
    g_bundle.descriptor_count = *count;
    g_bundle.shm_required_size = *size;
    g_bundle.generation = *gen;
    g_bundle.force_table_offset = *ft;
    g_bundle.cmd_ring_offset = *cr;
    g_bundle.cmd_ring_capacity = *cc;
    return 0;
}