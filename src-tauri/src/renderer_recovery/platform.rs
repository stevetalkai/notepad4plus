use tauri::WebviewWindow;

#[cfg(target_os = "linux")]
pub(super) fn install(window: &WebviewWindow) -> tauri::Result<()> {
    use webkit2gtk::WebViewExt;
    let handle = window.clone();
    window.with_webview(move |webview| {
        webview
            .inner()
            .connect_web_process_terminated(move |_, _| super::recover(&handle));
    })
}

#[cfg(target_os = "windows")]
pub(super) fn install(window: &WebviewWindow) -> tauri::Result<()> {
    use webview2_com::{
        Microsoft::Web::WebView2::Win32::COREWEBVIEW2_PROCESS_FAILED_KIND_RENDER_PROCESS_EXITED,
        ProcessFailedEventHandler,
    };
    let handle = window.clone();
    window.with_webview(move |webview| {
        let handler = ProcessFailedEventHandler::create(Box::new(move |_, args| {
            if let Some(args) = args {
                let mut kind = Default::default();
                unsafe {
                    args.ProcessFailedKind(&mut kind)?;
                }
                if kind == COREWEBVIEW2_PROCESS_FAILED_KIND_RENDER_PROCESS_EXITED {
                    super::recover(&handle);
                }
            }
            Ok(())
        }));
        let mut token = 0;
        let result = unsafe {
            webview
                .controller()
                .CoreWebView2()
                .and_then(|core| core.add_ProcessFailed(&handler, &mut token))
        };
        if let Err(error) = result {
            eprintln!("Renderer recovery listener failed: {error}");
        }
    })
}

#[cfg(not(any(target_os = "linux", target_os = "windows")))]
pub(super) fn install(_window: &WebviewWindow) -> tauri::Result<()> {
    Ok(())
}
