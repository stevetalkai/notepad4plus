use block2::RcBlock;
use objc2::{runtime::Bool, AllocAnyThread, MainThreadMarker};
use objc2_app_kit::{NSApplication, NSCompositingOperation, NSImage};
use objc2_foundation::{NSData, NSPoint, NSRect, NSSize};

// A directly assigned development icon does not get the Dock's application
// icon inset. Keep the artwork at 824/1024 of the canvas, centered, so its
// visible size matches the native Mac app instead of filling the Dock slot.
const CANVAS_SIZE: f64 = 1024.0;
const ARTWORK_SIZE: f64 = 824.0;

pub fn install() {
    let Some(main_thread) = MainThreadMarker::new() else {
        return;
    };
    let data = NSData::with_bytes(include_bytes!("../icons/icon.icns"));
    let Some(source) = NSImage::initWithData(NSImage::alloc(), &data) else {
        eprintln!("Failed to load the development Dock icon");
        return;
    };
    let inset = (CANVAS_SIZE - ARTWORK_SIZE) / 2.0;
    let artwork = NSRect::new(
        NSPoint::new(inset, inset),
        NSSize::new(ARTWORK_SIZE, ARTWORK_SIZE),
    );
    let draw = RcBlock::new(move |_rect: NSRect| {
        source.drawInRect_fromRect_operation_fraction(
            artwork,
            NSRect::new(NSPoint::new(0.0, 0.0), source.size()),
            NSCompositingOperation::SourceOver,
            1.0,
        );
        Bool::YES
    });
    let icon = NSImage::imageWithSize_flipped_drawingHandler(
        NSSize::new(CANVAS_SIZE, CANVAS_SIZE),
        false,
        &draw,
    );
    // RunEvent::Ready is dispatched on the main thread, after Tauri assigns
    // its own full-canvas icon. NSApplication retains this drawing image.
    unsafe { NSApplication::sharedApplication(main_thread).setApplicationIconImage(Some(&icon)) };
}
