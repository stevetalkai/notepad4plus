# libxml2 2.15.4 needs the ICU C converter component. On Windows, its standard
# <unicode/ucnv.h> include is adapted to the official SDK's <icu.h>, and all
# functions link against the combined Windows 10 1903+ icu.lib / icu.dll.
# Other targets retain CMake's normal ICU discovery, without this wrapper.
if(NOT WIN32)
    include("${CMAKE_ROOT}/Modules/FindICU.cmake")
    return()
endif()

include(CMakePushCheckState)
include(CheckCSourceCompiles)
include(FindPackageHandleStandardArgs)

get_filename_component(_notepad_icu_include
    "${CMAKE_CURRENT_LIST_DIR}/../windows-icu" ABSOLUTE)

# Use the configured compiler's Windows SDK import-library search path, just as
# the Rust executable does. Do not fall back to icuuc, icuin or a bundled ICU.
set(ICU_INCLUDE_DIRS "${_notepad_icu_include}")
set(ICU_UC_LIBRARY icu)
set(ICU_LIBRARIES "${ICU_UC_LIBRARY}")

# Compile AND link; never try_run (this also works during cross compilation).
# The probe covers every converter/callback/error API used by the fixed
# libxml2 encoding.c, so a missing SDK declaration or symbol fails configuration.
function(_notepad_check_windows_icu)
    cmake_push_check_state(RESET)
    # Some cross toolchains default probes to static libraries. Require an
    # executable link here so absent SDK import symbols cannot be missed.
    set(CMAKE_TRY_COMPILE_TARGET_TYPE EXECUTABLE)
    set(CMAKE_REQUIRED_INCLUDES "${ICU_INCLUDE_DIRS}")
    set(CMAKE_REQUIRED_LIBRARIES "${ICU_LIBRARIES}")
    check_c_source_compiles([=[
#include <stddef.h>
#include <unicode/ucnv.h>
int main(void) {
    UErrorCode status = U_ZERO_ERROR;
    UConverter *source_cnv = ucnv_open("GBK", &status);
    UConverter *target_cnv;
    const char source_data[] = "a";
    const char *source = source_data;
    char target_data[32];
    char *target = target_data;
    UChar pivot[32];
    UChar *pivot_source = pivot;
    UChar *pivot_target = pivot;
    const UErrorCode errors[] = {
        U_TRUNCATED_CHAR_FOUND, U_BUFFER_OVERFLOW_ERROR,
        U_INVALID_CHAR_FOUND, U_ILLEGAL_CHAR_FOUND,
        U_ILLEGAL_ESCAPE_SEQUENCE, U_UNSUPPORTED_ESCAPE_SEQUENCE,
        U_MEMORY_ALLOCATION_ERROR, U_FILE_ACCESS_ERROR
    };
    if (U_FAILURE(status)) return 1;
    ucnv_setToUCallBack(source_cnv, UCNV_TO_U_CALLBACK_STOP,
                      NULL, NULL, NULL, &status);
    ucnv_setFromUCallBack(source_cnv, UCNV_FROM_U_CALLBACK_STOP,
                        NULL, NULL, NULL, &status);
    target_cnv = ucnv_open("UTF-8", &status);
    if (U_SUCCESS(status)) {
        ucnv_convertEx(target_cnv, source_cnv,
                       &target, target_data + sizeof(target_data),
                       &source, source_data + sizeof(source_data) - 1,
                       pivot, &pivot_source, &pivot_target, pivot + 32,
                       0, 1, &status);
    }
    ucnv_close(target_cnv);
    ucnv_close(source_cnv);
    return U_FAILURE(status) || errors[0] == U_ZERO_ERROR;
}
]=] NOTEPAD_WINDOWS_ICU_CONVERTERS_LINK)
    cmake_pop_check_state()
endfunction()
_notepad_check_windows_icu()

foreach(_notepad_icu_component IN LISTS ICU_FIND_COMPONENTS)
    set(ICU_${_notepad_icu_component}_FOUND FALSE)
endforeach()
set(ICU_uc_FOUND "${NOTEPAD_WINDOWS_ICU_CONVERTERS_LINK}")

# The combined SDK header has no U_ICU_VERSION. Never invent a version or claim
# that the installed OS's data matches a particular standalone ICU release.
set(_notepad_icu_unversioned TRUE)
if(ICU_FIND_VERSION)
    set(_notepad_icu_unversioned FALSE)
endif()
find_package_handle_standard_args(ICU
    REQUIRED_VARS NOTEPAD_WINDOWS_ICU_CONVERTERS_LINK _notepad_icu_unversioned
    HANDLE_COMPONENTS
    REASON_FAILURE_MESSAGE
        "The Windows 10 1903+ SDK must expose the combined ICU converter C APIs and icu import library. SDK ICU has no standalone package version.")

if(ICU_FOUND AND NOT TARGET ICU::uc)
    add_library(ICU::uc INTERFACE IMPORTED)
    set_target_properties(ICU::uc PROPERTIES
        INTERFACE_INCLUDE_DIRECTORIES "${ICU_INCLUDE_DIRS}"
        INTERFACE_LINK_LIBRARIES "${ICU_LIBRARIES}")
endif()
