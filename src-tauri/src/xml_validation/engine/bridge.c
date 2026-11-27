/* Full validation, using official libxml2 2.15.4 headers and matching static library.
 * Behavior source: fixed main de52d696 Sources/Core/XML/XMLValidationService.swift.
 * No filename/URL default input function is ever used: every resource is Rust IO.
 */
#include "bridge.h"
#include "memory.h"
#include <libxml/parser.h>
#include <libxml/parserInternals.h>
#include <libxml/tree.h>
#include <libxml/valid.h>
#include <libxml/xmlerror.h>
#include <libxml/xmlschemas.h>
#include <libxml/xmlmemory.h>
#ifdef LIBXML_CATALOG_ENABLED
#include <libxml/catalog.h>
#endif
#include <string.h>

#if LIBXML_VERSION != 21504
#error "XML bridge requires the pinned libxml2 2.15.4 headers"
#endif

#define NP_DIAGNOSTIC_BYTES ((size_t)256 * 1024)
#define NP_ISSUES 100
typedef struct {
    const NPXmlInput *input;
    const NPXmlCallbacks *callbacks;
    void *user;
    xmlParserCtxt *parser;
    xmlDoc *document;
    size_t diagnostic_bytes;
    unsigned int issues;
    int too_many_errors;
    int source_document;
} NPValidation;

typedef struct { NPValidation *state; void *handle; } NPStream;

static size_t bounded_length(const char *text) {
    size_t length = 0;
    if (text == NULL) return 0;
    while (length <= NP_DIAGNOSTIC_BYTES && text[length] != 0) length++;
    return length;
}

static void report_error(void *data, const xmlError *error) {
    NPValidation *state = data;
    NPXmlIssue issue;
    const xmlNode *node;
    const char *file;
    size_t message_length, file_length;
    if (error == NULL || error->level == XML_ERR_NONE || state->too_many_errors) return;
    message_length = bounded_length(error->message);
    file = error->file;
    node = error->node;
    issue.is_document = file != NULL && strcmp(file, state->input->document_uri) == 0;
    if (node != NULL && node->doc == state->document && state->document != NULL)
        issue.is_document = 1;
    if (file == NULL && state->source_document) {
        file = state->input->document_uri;
        issue.is_document = 1;
    }
    file_length = bounded_length(file);
    if (message_length > NP_DIAGNOSTIC_BYTES || file_length > NP_DIAGNOSTIC_BYTES ||
        message_length + file_length + 64 > NP_DIAGNOSTIC_BYTES - state->diagnostic_bytes) {
        state->too_many_errors = 1;
        if (state->parser != NULL) xmlStopParser(state->parser);
        return;
    }
    state->diagnostic_bytes += message_length + file_length + 64;
    state->issues++;
    if (state->issues > NP_ISSUES) return;
    issue.line = error->line > 0 ? error->line : 1;
    issue.column = error->int2 > 0 ? error->int2 : 1;
    issue.message = error->message != NULL ? error->message : "";
    issue.file = file != NULL ? file : "";
    state->callbacks->issue(state->user, &issue);
}

static int read_stream(void *data, char *buffer, int length) {
    NPStream *stream = data;
    int count = stream->state->callbacks->read(stream->state->user,
                    stream->handle, (unsigned char *)buffer, length);
    return count < 0 ? -XML_IO_UNKNOWN : count;
}

static int close_stream(void *data) {
    NPStream *stream = data;
    int result = stream->state->callbacks->close(stream->state->user, stream->handle);
    xmlFree(stream);
    return result;
}

static xmlParserErrors resource_loader(void *data, const char *url,
        const char *public_id, xmlResourceType type, xmlParserInputFlags flags,
        xmlParserInput **output) {
    NPValidation *state = data;
    const char *final_uri = NULL;
    void *handle;
    NPStream *stream;
    int top_rule;
    *output = NULL;
    if (url == NULL || state->too_many_errors) return XML_IO_ENOENT;
    top_rule = state->input->rule_uri != NULL && strcmp(url, state->input->rule_uri) == 0;
    handle = state->callbacks->open(state->user, url, public_id, (int)type,
                    (int)flags, top_rule, &final_uri);
    if (handle == NULL) return XML_IO_ENOENT;
    stream = xmlMalloc(sizeof(*stream));
    if (stream == NULL) {
        state->callbacks->close(state->user, handle);
        return XML_ERR_NO_MEMORY;
    }
    stream->state = state;
    stream->handle = handle;
    /* The matched 2.15.4 implementation owns IO even when input allocation fails.
     * It invokes close on every failure; never close handle a second time here. */
    *output = xmlNewInputFromIO(final_uri, read_stream, close_stream, stream, 0);
    return *output == NULL ? XML_ERR_NO_MEMORY : XML_ERR_OK;
}

/* Defense for any legacy libxml code path. Context loaders above are authoritative;
 * neither this guard nor an error ever falls back to libxml filesystem/network IO. */
static xmlParserInput *deny_default_loader(const char *url, const char *id,
                                         xmlParserCtxt *context) {
    (void)url; (void)id; (void)context;
    return NULL;
}

static xmlParserCtxt *new_parser(NPValidation *state, int options) {
    xmlParserCtxt *parser = xmlNewParserCtxt();
    if (parser == NULL) return NULL;
    xmlCtxtSetErrorHandler(parser, report_error, state);
    xmlCtxtSetResourceLoader(parser, resource_loader, state);
    if (xmlCtxtSetOptions(parser, options | XML_PARSE_NONET | XML_PARSE_NO_SYS_CATALOG) != 0) {
        xmlFreeParserCtxt(parser);
        return NULL;
    }
    return parser;
}

static int validate_schema(NPValidation *state) {
    xmlSchemaParserCtxt *parser;
    xmlSchemaValidCtxt *validator = NULL;
    xmlSchema *schema;
    int valid = 0;
    state->source_document = 0;
    parser = xmlSchemaNewParserCtxt(state->input->rule_uri);
    if (parser == NULL) return 0;
    xmlSchemaSetParserStructuredErrors(parser, report_error, state);
    xmlSchemaSetResourceLoader(parser, resource_loader, state);
    schema = xmlSchemaParse(parser);
    if (schema != NULL && !state->too_many_errors) {
        state->source_document = 1;
        validator = xmlSchemaNewValidCtxt(schema);
        if (validator != NULL) {
            xmlSchemaSetValidStructuredErrors(validator, report_error, state);
            xmlSchemaValidateSetFilename(validator, state->input->document_uri);
            valid = xmlSchemaValidateDoc(validator, state->document) == 0;
        }
    }
    if (validator != NULL) xmlSchemaFreeValidCtxt(validator);
    if (schema != NULL) xmlSchemaFree(schema);
    xmlSchemaFreeParserCtxt(parser);
    return valid;
}

static int validate_separate_dtd(NPValidation *state) {
    xmlParserInput *input = NULL;
    xmlParserCtxt *parser = new_parser(state, XML_PARSE_DTDLOAD);
    xmlDtd *dtd = NULL;
    int valid = 0;
    if (parser == NULL) return 0;
    state->source_document = 0;
    state->parser = parser;
    if (resource_loader(state, state->input->rule_uri, NULL, XML_RESOURCE_DTD, 0, &input) == XML_ERR_OK)
        dtd = xmlCtxtParseDtd(parser, input, NULL, (const xmlChar *)state->input->rule_uri);
    if (dtd != NULL && !state->too_many_errors) {
        state->source_document = 1;
        valid = xmlCtxtValidateDtd(parser, state->document, dtd) == 1;
    }
    if (dtd != NULL) xmlFreeDtd(dtd);
    xmlFreeParserCtxt(parser);
    state->parser = NULL;
    return valid;
}

int np_xml_validate(const NPXmlInput *input, const NPXmlCallbacks *callbacks, void *user) {
    NPValidation state = {0};
    xmlParserCtxt *parser = NULL;
    xmlParserInput *document_input;
    int valid = 0, result;
    if (input == NULL || callbacks == NULL || input->document_uri == NULL ||
        input->text == NULL || input->mode < 0 || input->mode > 3 ||
        (input->mode >= 2 && input->rule_uri == NULL)) return 4;
    if (np_xml_memory_install() != 0) return 4;
    np_xml_memory_begin();
    xmlInitParser();
#ifdef LIBXML_CATALOG_ENABLED
    xmlCatalogSetDefaults(XML_CATA_ALLOW_NONE);
#endif
    /* These settings are confined to the dedicated process, and serialized in tests. */
    xmlSetExternalEntityLoader(deny_default_loader);
    state.input = input;
    state.callbacks = callbacks;
    state.user = user;
    state.source_document = 1;
    xmlSetStructuredErrorFunc(&state, report_error);
    parser = new_parser(&state, input->mode == 1 ? XML_PARSE_DTDVALID : 0);
    if (parser == NULL) goto cleanup;
    state.parser = parser;
    document_input = xmlNewInputFromMemory(input->document_uri, input->text,
                                          input->text_length, XML_INPUT_BUF_STATIC);
    if (document_input == NULL) goto cleanup;
    state.document = xmlCtxtParseDocument(parser, document_input);
    valid = state.document != NULL && xmlCtxtGetStatus(parser) == 0;
    state.parser = NULL;
    xmlFreeParserCtxt(parser);
    parser = NULL;
    if (valid && !state.too_many_errors) {
        if (input->mode == 2) valid = validate_schema(&state);
        else if (input->mode == 3) valid = validate_separate_dtd(&state);
    }
cleanup:
    if (parser != NULL) xmlFreeParserCtxt(parser);
    if (state.document != NULL) xmlFreeDoc(state.document);
    xmlSetStructuredErrorFunc(NULL, NULL);
    result = np_xml_memory_failed() ? 2 : state.too_many_errors ? 3 :
             valid && state.issues == 0 ? 0 : 1;
    xmlCleanupParser();
    return result;
}
