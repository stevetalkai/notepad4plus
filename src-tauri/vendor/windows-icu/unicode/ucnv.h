/*
 * Adapt libxml2's ICU include name to the Windows SDK's combined C API.
 * The declarations, types, callbacks and import attributes come from the SDK;
 * this file does not copy or substitute ICU declarations.
 * https://learn.microsoft.com/windows/win32/intl/international-components-for-unicode--icu-
 */
#ifndef NOTEPAD_WINDOWS_SDK_UCNV_H
#define NOTEPAD_WINDOWS_SDK_UCNV_H

#ifndef _WIN32
#error "The Windows SDK ICU wrapper must only be used on Windows"
#endif

#include <sdkddkver.h>

#ifndef NTDDI_WIN10_19H1
#error "A Windows SDK with the Windows 10 1903 combined ICU library is required"
#elif NTDDI_VERSION < NTDDI_WIN10_19H1
#error "The combined ICU library requires a Windows 10 1903 or newer target"
#endif

#include <icu.h>

#endif
