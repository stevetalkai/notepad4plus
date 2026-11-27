/* libxml2 allocation quota, matching main's xmllint --maxmem 134217728.
 * xmlMemSetup is installed before xmlInitParser. Rust/std allocations are separate.
 * The dedicated worker and Rust engine mutex serialize all libxml calls. */
#include "memory.h"
#include <libxml/xmlmemory.h>
#include <stdint.h>
#include <stddef.h>
#include <stdlib.h>
#include <string.h>

#define NP_MEMORY_LIMIT ((size_t)128 * 1024 * 1024)
typedef union { max_align_t alignment; size_t size; } NPAllocation;
static size_t allocated;
static int failed;
static int installed;

static void *limited_malloc(size_t size) {
    NPAllocation *header;
    if (size > NP_MEMORY_LIMIT || size > NP_MEMORY_LIMIT - allocated ||
        size > SIZE_MAX - sizeof(*header)) {
        failed = 1;
        return NULL;
    }
    header = malloc(sizeof(*header) + size);
    if (header == NULL) { failed = 1; return NULL; }
    header->size = size;
    allocated += size;
    return header + 1;
}

static void limited_free(void *ptr) {
    NPAllocation *header;
    if (ptr == NULL) return;
    header = (NPAllocation *)ptr - 1;
    allocated -= header->size;
    free(header);
}

static void *limited_realloc(void *ptr, size_t size) {
    NPAllocation *header, *replacement;
    size_t previous;
    if (ptr == NULL) return limited_malloc(size);
    if (size == 0) { limited_free(ptr); return NULL; }
    header = (NPAllocation *)ptr - 1;
    previous = header->size;
    if (size > NP_MEMORY_LIMIT || size > NP_MEMORY_LIMIT - (allocated - previous) ||
        size > SIZE_MAX - sizeof(*header)) {
        failed = 1;
        return NULL;
    }
    replacement = realloc(header, sizeof(*header) + size);
    if (replacement == NULL) { failed = 1; return NULL; }
    replacement->size = size;
    allocated = allocated - previous + size;
    return replacement + 1;
}

static char *limited_strdup(const char *text) {
    size_t length = strlen(text);
    char *copy;
    if (length == SIZE_MAX) { failed = 1; return NULL; }
    copy = limited_malloc(length + 1);
    if (copy != NULL) memcpy(copy, text, length + 1);
    return copy;
}

int np_xml_memory_install(void) {
    if (installed) return 0;
    if (xmlMemSetup(limited_free, limited_malloc, limited_realloc, limited_strdup) != 0)
        return -1;
    installed = 1;
    return 0;
}

void np_xml_memory_begin(void) { failed = 0; }
int np_xml_memory_failed(void) { return failed; }
