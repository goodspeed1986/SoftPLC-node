/* A loaded user program: IEC library plus its own exchange memory. */
#ifndef PLC_IEC_BUNDLE_H
#define PLC_IEC_BUNDLE_H

#include <stddef.h>
#include <stdint.h>
#include <string>
#include <unordered_map>
#include <vector>
#include "plc_abi.h"

struct IecBundle {
    void (*config_init)(void);
    void (*config_run)(unsigned long);
    void (*variables_init)(void);
    const PlcVariableDescriptor *descriptors;
    uint32_t descriptor_count;
    uint32_t shm_required_size;
    uint32_t generation;
    uint32_t force_table_offset;
    uint32_t cmd_ring_offset;
    uint32_t cmd_ring_capacity;
    void *current_time;          /* IEC_TIME __CURRENT_TIME in the IEC library */
    uint64_t cycle_ns;           /* common_ticktime__: base period of the TASKs */
};

struct PlcMigration { uint32_t from, to; };

struct PlcProgram {
    IecBundle iec = {};
    uint8_t *mem = nullptr;          /* header, output image, force table, command ring */
    uint64_t *before_force = nullptr;
    uint8_t *is_forced = nullptr;
    std::unordered_map<std::string, uint32_t> by_path;
    std::vector<PlcMigration> migration; /* from the program being replaced */
    uint32_t skipped = 0;            /* variables that start with initial values */
};

/* Loads and initialises a program without touching the running one. */
PlcProgram *plc_program_load(const char *path, std::string &error);
void plc_program_free(PlcProgram *p);
void plc_program_plan_migration(const PlcProgram *old_program, PlcProgram *new_program);

#endif
