/* Private bridge ABI. No libxml structure layout is reproduced in Rust. */
#ifndef NOTEPAD_XML_BRIDGE_H
#define NOTEPAD_XML_BRIDGE_H
#include <stddef.h>

typedef struct {
    const unsigned char *text;
    size_t text_length;
    const char *document_uri;
    const char *rule_uri;
    int mode; /* 0 syntax, 1 declared DTD, 2 XSD, 3 separate DTD */
} NPXmlInput;

typedef struct {
    int line, column;
    const char *message;
    const char *file;
    int is_document;
} NPXmlIssue;

typedef struct {
    void *(*open)(void *user, const char *url, const char *public_id,
                  int type, int flags, int top_rule, const char **final_uri);
    int (*read)(void *user, void *handle, unsigned char *buffer, int length);
    int (*close)(void *user, void *handle);
    void (*issue)(void *user, const NPXmlIssue *issue);
} NPXmlCallbacks;

int np_xml_validate(const NPXmlInput *, const NPXmlCallbacks *, void *);
#endif
