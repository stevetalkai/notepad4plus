//! XML process lifetime protection. XML has its own 10-second parent deadline;
//! do not apply the ordinary script worker's CPU or address-space limits here.

use super::protocol::ProtocolResult;
use std::process::Child;

/// The spawning parent thread stays alive until kill/wait and pipe joins finish.
pub(super) fn configure_worker(expected_parent: u32) -> ProtocolResult<()> {
    if expected_parent == 0 || expected_parent == std::process::id() {
        return Err("unavailable");
    }
    configure_platform(expected_parent)
}

#[cfg(target_os = "linux")]
fn configure_platform(expected_parent: u32) -> ProtocolResult<()> {
    // The signal follows the creating thread. Verify again after installing it
    // so a parent that exited during setup cannot leave an orphan worker.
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
        return Err("unavailable");
    }
    verify_parent(expected_parent)?;
    disable_core_dump()?;
    verify_parent(expected_parent)
}

#[cfg(all(unix, not(target_os = "linux")))]
fn configure_platform(expected_parent: u32) -> ProtocolResult<()> {
    // macOS is only the development host; there is no Linux parent-death claim.
    verify_parent(expected_parent)?;
    disable_core_dump()?;
    verify_parent(expected_parent)
}

#[cfg(windows)]
fn configure_platform(_expected_parent: u32) -> ProtocolResult<()> {
    // Readiness alone grants nothing: the parent attaches its Job before stdin.
    Ok(())
}

#[cfg(not(any(unix, windows)))]
fn configure_platform(_expected_parent: u32) -> ProtocolResult<()> {
    Err("unavailable")
}

#[cfg(unix)]
fn verify_parent(expected_parent: u32) -> ProtocolResult<()> {
    if unsafe { libc::getppid() } as u32 != expected_parent {
        return Err("unavailable");
    }
    Ok(())
}

#[cfg(unix)]
fn disable_core_dump() -> ProtocolResult<()> {
    let limit = libc::rlimit {
        rlim_cur: 0,
        rlim_max: 0,
    };
    if unsafe { libc::setrlimit(libc::RLIMIT_CORE as _, &limit) } != 0 {
        return Err("unavailable");
    }
    Ok(())
}

/// Kept alive until the child is reaped and all of its pipe threads are joined.
#[cfg(windows)]
pub(super) struct ProcessGuard {
    _job: std::os::windows::io::OwnedHandle,
}

#[cfg(not(windows))]
pub(super) struct ProcessGuard;

#[cfg(not(windows))]
pub(super) fn attach(_child: &Child) -> ProtocolResult<ProcessGuard> {
    Ok(ProcessGuard)
}

#[cfg(windows)]
pub(super) fn attach(child: &Child) -> ProtocolResult<ProcessGuard> {
    use std::os::windows::io::{AsRawHandle, FromRawHandle, OwnedHandle};
    use windows_sys::Win32::System::JobObjects::{
        AssignProcessToJobObject, CreateJobObjectW, JobObjectExtendedLimitInformation,
        SetInformationJobObject, JOBOBJECT_EXTENDED_LIMIT_INFORMATION,
        JOB_OBJECT_LIMIT_KILL_ON_JOB_CLOSE,
    };

    let handle = unsafe { CreateJobObjectW(std::ptr::null(), std::ptr::null()) };
    if handle.is_null() {
        return Err("unavailable");
    }
    let job = unsafe { OwnedHandle::from_raw_handle(handle) };
    let mut limits = JOBOBJECT_EXTENDED_LIMIT_INFORMATION::default();
    limits.BasicLimitInformation.LimitFlags = JOB_OBJECT_LIMIT_KILL_ON_JOB_CLOSE;
    let configured = unsafe {
        SetInformationJobObject(
            job.as_raw_handle(),
            JobObjectExtendedLimitInformation,
            (&limits as *const JOBOBJECT_EXTENDED_LIMIT_INFORMATION).cast(),
            std::mem::size_of::<JOBOBJECT_EXTENDED_LIMIT_INFORMATION>() as u32,
        )
    };
    if configured == 0
        || unsafe { AssignProcessToJobObject(job.as_raw_handle(), child.as_raw_handle()) } == 0
    {
        return Err("unavailable");
    }
    Ok(ProcessGuard { _job: job })
}
