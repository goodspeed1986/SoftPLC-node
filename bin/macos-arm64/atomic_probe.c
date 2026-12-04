
#include <stdint.h>
#include <stdio.h>

#if defined(__GNUC__) || defined(__TINYC__)
#define COMPILER_HAS_GNU_ATOMICS 1
#else
#define COMPILER_HAS_GNU_ATOMICS 0
#endif

static uint32_t value = 0;

int main(void) {
    uint32_t old_value;

    __atomic_store_n(&value, 10u, __ATOMIC_RELEASE);

    old_value = __atomic_load_n(&value, __ATOMIC_ACQUIRE);

    if (old_value != 10u) {
        printf("FAIL: atomic load/store\n");
        return 1;
    }

    old_value = __atomic_fetch_add(
        &value,
        5u,
        __ATOMIC_ACQ_REL
    );

    if (old_value != 10u || value != 15u) {
        printf("FAIL: atomic fetch_add\n");
        return 2;
    }

    printf("Compiler atomic macros: %d\n", COMPILER_HAS_GNU_ATOMICS);
    printf("Atomic load/store: OK\n");
    printf("Atomic fetch_add: OK\n");
    printf("Final value: %u\n", value);

    return 0;
}
