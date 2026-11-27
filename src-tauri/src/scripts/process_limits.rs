//! Resource limits for the dedicated script worker, not file/network access isolation.
//! Only call `configure_worker` in the worker process, before creating its JS engine.

use super::protocol::ScriptError;
use std::process::Child;

#[cfg(any(target_os = "linux", windows))]
const PROCESS_MEMORY_BYTES: usize = 512 * 1024 * 1024;
#[cfg(any(target_os = "linux", target_os = "macos"))]
const PROCESS_CPU_SECONDS: libc::rlim_t = 3;

/// Configure the worker before it announces readiness or receives source text.
/// The parent must keep the spawning thread alive until this worker is reaped.
pub fn configure_worker(expected_parent: u32) -> Result<(), ScriptError> {
    if expected_parent == 0 || expected_parent == std::process::id() {
        return Err(ScriptError::new(
            "scriptProcessLimit",
            "脚本执行程序的父进程编号无效。",
        ));
    }
    configure_platform(expected_parent)
}

#[cfg(target_os = "linux")]
fn configure_platform(expected_parent: u32) -> Result<(), ScriptError> {
    // PR_SET_PDEATHSIG follows the creating parent thread, not its final sibling.
    // Set the signal first, then reject a parent that exited during startup.
    let result = unsafe {
        libc::prctl(
            libc::PR_SET_PDEATHSIG,
            libc::SIGKILL as libc::c_ulong,
            0 as libc::c_ulong,
            0 as libc::c_ulong,
            0 as libc::c_ulong,
        )
    };
    if result != 0 {
        return Err(system_error("无法设置主程序退出后的脚本停止规则"));
    }
    verify_parent(expected_parent)?;
    set_limit(
        libc::RLIMIT_CORE as libc::c_int,
        0,
        "无法关闭脚本进程的崩溃转储",
    )?;
    set_limit(
        libc::RLIMIT_AS as libc::c_int,
        PROCESS_MEMORY_BYTES as libc::rlim_t,
        "无法设置脚本进程的内存上限",
    )?;
    set_limit(
        libc::RLIMIT_CPU as libc::c_int,
        PROCESS_CPU_SECONDS,
        "无法设置脚本进程的处理器时间上限",
    )?;
    verify_parent(expected_parent)
}

#[cfg(target_os = "macos")]
fn configure_platform(expected_parent: u32) -> Result<(), ScriptError> {
    verify_parent(expected_parent)?;
    set_limit(libc::RLIMIT_CORE, 0, "无法关闭脚本进程的崩溃转储")?;
    set_limit(
        libc::RLIMIT_CPU,
        PROCESS_CPU_SECONDS,
        "无法设置脚本进程的处理器时间上限",
    )?;
    // macOS is a development host. Do not impose a Linux address-space cap on
    // its large shared-library mappings or claim Windows/Linux memory coverage.
    verify_parent(expected_parent)
}

#[cfg(windows)]
fn configure_platform(_expected_parent: u32) -> Result<(), ScriptError> {
    // The parent must successfully attach the Job before granting execution.
    // This check alone neither authenticates parentage nor establishes a limit.
    Ok(())
}

#[cfg(not(any(target_os = "linux", target_os = "macos", windows)))]
fn configure_platform(_expected_parent: u32) -> Result<(), ScriptError> {
    Err(ScriptError::new(
        "scriptProcessLimit",
        "当前系统尚未支持脚本进程的资源限制。",
    ))
}

#[cfg(any(target_os = "linux", target_os = "macos"))]
fn verify_parent(expected_parent: u32) -> Result<(), ScriptError> {
    if unsafe { libc::getppid() } as u32 != expected_parent {
        return Err(ScriptError::new(
            "scriptProcessLimit",
            "主程序已退出，脚本执行已停止。",
        ));
    }
    Ok(())
}

#[cfg(any(target_os = "linux", target_os = "macos"))]
fn set_limit(resource: libc::c_int, cap: libc::rlim_t, message: &str) -> Result<(), ScriptError> {
    let mut limit = libc::rlimit {
        rlim_cur: 0,
        rlim_max: 0,
    };
    if unsafe { libc::getrlimit(resource as _, &mut limit) } != 0 {
        return Err(system_error(message));
    }
    // Preserve any stricter inherited limits; never raise a soft or hard cap.
    limit.rlim_cur = limit.rlim_cur.min(cap);
    limit.rlim_max = limit.rlim_max.min(cap);
    if unsafe { libc::setrlimit(resource as _, &limit) } != 0 {
        return Err(system_error(message));
    }
    Ok(())
}

#[cfg(any(target_os = "linux", target_os = "macos", windows))]
fn system_error(message: &str) -> ScriptError {
    let detail: String = std::io::Error::last_os_error()
        .to_string()
        .chars()
        .take(240)
        .collect();
    ScriptError::new("scriptProcessLimit", format!("{message}：{detail}"))
}

/// Keep this guard until the worker has completely exited and been waited on.
/// Windows owns a non-inherited Job handle; dropping it kills remaining members.
#[cfg(windows)]
pub struct ProcessGuard {
    _job: std::os::windows::io::OwnedHandle,
}

/// Unix limits are installed inside the child; the parent still owns kill/wait.
#[cfg(not(windows))]
pub struct ProcessGuard;

#[cfg(not(windows))]
pub fn attach(_child: &Child) -> Result<ProcessGuard, ScriptError> {
    Ok(ProcessGuard)
}

/// Attach a child which is still waiting for execution permission. Any failure
/// must make the caller kill and wait for that child without sending user code.
#[cfg(windows)]
pub fn attach(child: &Child) -> Result<ProcessGuard, ScriptError> {
    use std::os::windows::io::{AsRawHandle, FromRawHandle, OwnedHandle};
    use windows_sys::Win32::System::JobObjects::{
        AssignProcessToJobObject, CreateJobObjectW, JobObjectExtendedLimitInformation,
        SetInformationJobObject, JOBOBJECT_EXTENDED_LIMIT_INFORMATION,
        JOB_OBJECT_LIMIT_KILL_ON_JOB_CLOSE, JOB_OBJECT_LIMIT_PROCESS_MEMORY,
    };

    // Null security attributes make this unnamed Job handle non-inheritable.
    let handle = unsafe { CreateJobObjectW(std::ptr::null(), std::ptr::null()) };
    if handle.is_null() {
        return Err(system_error("无法创建脚本进程的资源管理对象"));
    }
    // OwnedHandle closes on every later error as well as normal cleanup.
    let job = unsafe { OwnedHandle::from_raw_handle(handle) };
    let mut limits = JOBOBJECT_EXTENDED_LIMIT_INFORMATION::default();
    limits.BasicLimitInformation.LimitFlags =
        JOB_OBJECT_LIMIT_PROCESS_MEMORY | JOB_OBJECT_LIMIT_KILL_ON_JOB_CLOSE;
    limits.ProcessMemoryLimit = PROCESS_MEMORY_BYTES;
    let configured = unsafe {
        SetInformationJobObject(
            job.as_raw_handle(),
            JobObjectExtendedLimitInformation,
            (&limits as *const JOBOBJECT_EXTENDED_LIMIT_INFORMATION).cast(),
            std::mem::size_of::<JOBOBJECT_EXTENDED_LIMIT_INFORMATION>() as u32,
        )
    };
    if configured == 0 {
        return Err(system_error("无法设置脚本进程的内存和退出限制"));
    }
    if unsafe { AssignProcessToJobObject(job.as_raw_handle(), child.as_raw_handle()) } == 0 {
        return Err(system_error("无法为脚本进程启用资源限制"));
    }
    Ok(ProcessGuard { _job: job })
}
