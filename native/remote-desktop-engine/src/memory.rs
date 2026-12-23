//! The module's memory has a maximum (.cargo/config.toml), so one session
//! can't take the server's. Running into it aborts like any other trap; this
//! notes the refused allocation, so JS can say why the session ended.

use std::alloc::{GlobalAlloc, Layout, System};
use std::sync::atomic::{AtomicBool, Ordering};

use wasm_bindgen::prelude::*;

static REFUSED: AtomicBool = AtomicBool::new(false);

struct Noted;

fn note(ptr: *mut u8) -> *mut u8 {
    if ptr.is_null() {
        REFUSED.store(true, Ordering::Relaxed);
    }
    ptr
}

// SAFETY: every call goes to the system allocator unchanged.
unsafe impl GlobalAlloc for Noted {
    unsafe fn alloc(&self, layout: Layout) -> *mut u8 {
        note(unsafe { System.alloc(layout) })
    }

    unsafe fn alloc_zeroed(&self, layout: Layout) -> *mut u8 {
        note(unsafe { System.alloc_zeroed(layout) })
    }

    unsafe fn dealloc(&self, ptr: *mut u8, layout: Layout) {
        unsafe { System.dealloc(ptr, layout) }
    }

    unsafe fn realloc(&self, ptr: *mut u8, layout: Layout, new_size: usize) -> *mut u8 {
        note(unsafe { System.realloc(ptr, layout, new_size) })
    }
}

#[global_allocator]
static ALLOCATOR: Noted = Noted;

/// Whether the module was ever refused memory. Still answers after a trap.
#[wasm_bindgen]
pub fn out_of_memory() -> bool {
    REFUSED.load(Ordering::Relaxed)
}
