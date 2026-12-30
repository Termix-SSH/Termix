use super::*;
use ironrdp::cliprdr::pdu::OwnedFormatDataResponse;

fn backend() -> (ClipboardBackend, SharedClip) {
    let state = SharedClip::default();
    (ClipboardBackend::new(Arc::clone(&state)), state)
}

fn png(width: u32, height: u32) -> Vec<u8> {
    let mut out = Vec::new();
    let mut encoder = png::Encoder::new(&mut out, width, height);
    encoder.set_color(png::ColorType::Rgba);
    encoder.set_depth(png::BitDepth::Eight);
    let mut writer = encoder.write_header().unwrap();
    let pixels: Vec<u8> = (0..width * height)
        .flat_map(|i| [i as u8, (i * 3) as u8, 200, 255])
        .collect();
    writer.write_image_data(&pixels).unwrap();
    writer.finish().unwrap();
    out
}

#[cfg_attr(target_arch = "wasm32", wasm_bindgen_test::wasm_bindgen_test)]
#[cfg_attr(not(target_arch = "wasm32"), test)]
fn a_picture_survives_both_bitmap_kinds() {
    let source = png(5, 3);
    for (format, v5) in [(ClipboardFormatId::CF_DIB, false), (ClipboardFormatId::CF_DIBV5, true)] {
        let bitmap = png_to_bitmap(&source, format).unwrap();
        assert_eq!(bitmap[0], if v5 { 124 } else { 40 });
        let back = crate::bitmap::to_png(&bitmap).unwrap();
        let again = crate::bitmap::to_png(&png_to_bitmap(&back, format).unwrap());
        assert_eq!(again.unwrap(), back);
    }
    assert!(png_to_bitmap(&source, ClipboardFormatId::CF_UNICODETEXT).is_none());
    assert!(png_to_bitmap(b"not a picture", ClipboardFormatId::CF_DIB).is_none());
}

#[cfg_attr(target_arch = "wasm32", wasm_bindgen_test::wasm_bindgen_test)]
#[cfg_attr(not(target_arch = "wasm32"), test)]
fn says_what_the_server_copied() {
    let (mut backend, state) = backend();
    let list = ClipboardFormatId::new(0xC111);
    backend.on_remote_copy(&[
        ClipboardFormat::new(ClipboardFormatId::CF_DIB),
        ClipboardFormat::new(list).with_name(ClipboardFormatName::FILE_LIST),
    ]);
    let events = std::mem::take(&mut state.lock().unwrap().events);
    let ClipEvent::RemoteCopy(has) = &events[0] else {
        panic!("not a copy");
    };
    assert_eq!(
        *has,
        RemoteFormats { text: false, dib: true, dibv5: false, files: Some(list) }
    );
}

#[cfg_attr(target_arch = "wasm32", wasm_bindgen_test::wasm_bindgen_test)]
#[cfg_attr(not(target_arch = "wasm32"), test)]
fn pairs_answers_with_what_was_asked() {
    let (mut backend, state) = backend();
    state.lock().unwrap().asked.extend([Asked::Files, Asked::Picture, Asked::Text]);
    // A refused file list still counts as an answer.
    backend.on_format_data_response(OwnedFormatDataResponse::new_error());
    backend.on_format_data_response(FormatDataResponse::new_data(vec![1, 2, 3]));
    backend.on_format_data_response(OwnedFormatDataResponse::new_unicode_string("hi"));
    let state = state.lock().unwrap();
    assert!(state.asked.is_empty());
    assert!(matches!(&state.events[0], ClipEvent::Picture(data) if data == &[1, 2, 3]));
    assert!(matches!(&state.events[1], ClipEvent::Text(text) if text == "hi"));
}
