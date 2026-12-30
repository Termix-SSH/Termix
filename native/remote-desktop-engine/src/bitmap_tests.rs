use super::*;

/// Size, colour type and pixels of a PNG.
fn read(png: &[u8]) -> (u32, u32, png::ColorType, Vec<u8>) {
    let mut reader = png::Decoder::new(std::io::Cursor::new(png)).read_info().unwrap();
    let mut pixels = vec![0; reader.output_buffer_size().unwrap()];
    let info = reader.next_frame(&mut pixels).unwrap();
    (info.width, info.height, info.color_type, pixels)
}

fn png(width: u32, height: u32, color: png::ColorType, pixels: &[u8]) -> Vec<u8> {
    let mut out = Vec::new();
    let mut encoder = png::Encoder::new(&mut out, width, height);
    encoder.set_color(color);
    encoder.set_depth(png::BitDepth::Eight);
    encoder.write_header().unwrap().write_image_data(pixels).unwrap();
    out
}

/// A bitmap with the short header. `after` is what stands before the pixels.
fn dib(width: i32, height: i32, bits: u16, compression: u32, after: &[u32], pixels: &[u8]) -> Vec<u8> {
    let mut out = Vec::new();
    for value in [40, width as u32, height as u32, 1 | u32::from(bits) << 16, compression, 0, 0, 0, 0, 0] {
        out.extend_from_slice(&value.to_le_bytes());
    }
    for value in after {
        out.extend_from_slice(&value.to_le_bytes());
    }
    out.extend_from_slice(pixels);
    out
}

const RED_OVER_BLUE: [u8; 6] = [255, 0, 0, 0, 0, 255];

#[test]
fn reads_what_windows_copies() {
    // A copied picture or a screenshot: 32 bits, the colour masks after the header.
    let masks = [0x00ff_0000, 0x0000_ff00, 0x0000_00ff];
    let copied = dib(1, 2, 32, BI_BITFIELDS, &masks, &[255, 0, 0, 0, 0, 0, 255, 0]);
    let (width, height, color, pixels) = read(&to_png(&copied).unwrap());
    assert_eq!((width, height, color), (1, 2, png::ColorType::Rgb));
    assert_eq!(pixels, RED_OVER_BLUE);
}

#[test]
fn reads_the_other_kinds() {
    let red_over_blue = |bitmap: Vec<u8>| assert_eq!(read(&to_png(&bitmap).unwrap()).3, RED_OVER_BLUE);
    red_over_blue(dib(1, 2, 24, BI_RGB, &[], &[255, 0, 0, 0, 0, 0, 255, 0]));
    // A negative height starts at the top.
    red_over_blue(dib(1, -2, 24, BI_RGB, &[], &[0, 0, 255, 0, 255, 0, 0, 0]));
    red_over_blue(dib(1, 2, 16, BI_RGB, &[], &[0x1f, 0, 0, 0, 0, 0x7c, 0, 0]));
    red_over_blue(dib(1, 2, 16, BI_BITFIELDS, &[0xf800, 0x07e0, 0x001f], &[0x1f, 0, 0, 0, 0, 0xf8, 0, 0]));
}

#[test]
fn keeps_transparency_and_ignores_an_empty_one() {
    let pixels = [10, 20, 30, 40, 50, 60, 70, 255];
    let source = png(2, 1, png::ColorType::Rgba, &pixels);
    let mut bitmap = from_png(&source, true).unwrap();
    let (_, _, color, back) = read(&to_png(&bitmap).unwrap());
    assert_eq!((color, back.as_slice()), (png::ColorType::Rgba, pixels.as_slice()));

    bitmap[V5_HEADER + 3] = 0;
    bitmap[V5_HEADER + 7] = 0;
    let (_, _, color, back) = read(&to_png(&bitmap).unwrap());
    assert_eq!((color, back.as_slice()), (png::ColorType::Rgb, [10, 20, 30, 50, 60, 70].as_slice()));
}

#[test]
fn takes_every_kind_of_png() {
    for v5 in [false, true] {
        for (color, one) in [
            (png::ColorType::Grayscale, vec![90]),
            (png::ColorType::GrayscaleAlpha, vec![90, 255]),
            (png::ColorType::Rgb, vec![90, 90, 90]),
            (png::ColorType::Rgba, vec![90, 90, 90, 255]),
        ] {
            let bitmap = from_png(&png(3, 2, color, &one.repeat(6)), v5).unwrap();
            let (width, height, _, pixels) = read(&to_png(&bitmap).unwrap());
            assert_eq!((width, height), (3, 2));
            assert!(pixels.iter().all(|byte| *byte == 90 || *byte == 255));
        }
    }
}

#[test]
fn a_photo_fits() {
    // 24 megapixels, more than 64 MB with four bytes for each.
    let (width, height) = (6000, 4000);
    let row = [200, 100, 50].repeat(width);
    let photo = png(width as u32, height as u32, png::ColorType::Rgb, &row.repeat(height));
    let bitmap = from_png(&photo, false).unwrap();
    assert_eq!(bitmap.len(), V1_HEADER + width * 3 * height);
    let (w, h, _, pixels) = read(&to_png(&bitmap).unwrap());
    assert_eq!((w as usize, h as usize), (width, height));
    assert_eq!(pixels[..3], [200, 100, 50]);
}

#[test]
fn refuses_what_is_too_large_or_cut_off() {
    assert!(to_png(&[]).is_none());
    assert!(to_png(&[40, 0, 0, 0, 1]).is_none());
    assert!(to_png(&dib(1, 2, 24, BI_RGB, &[], &[0; 7])).is_none());
    assert!(to_png(&dib(i32::MAX, i32::MIN, 32, BI_RGB, &[], &[0; 64])).is_none());
    assert!(to_png(&dib(2, 2, 8, BI_RGB, &[], &[0; 64])).is_none());
    // Colour bits that are not in one piece.
    assert!(to_png(&dib(1, 1, 32, BI_BITFIELDS, &[0x00ff_00ff, 0xff00, 0xff], &[0; 4])).is_none());
    assert!(from_png(b"not a picture", false).is_none());

    let line = vec![0; 20_000];
    let mut huge = Vec::new();
    let mut encoder = png::Encoder::new(&mut huge, 20_000, 20_000);
    encoder.set_color(png::ColorType::Grayscale);
    let mut writer = encoder.write_header().unwrap();
    let mut stream = writer.stream_writer().unwrap();
    for _ in 0..20_000 {
        std::io::Write::write_all(&mut stream, &line).unwrap();
    }
    stream.finish().unwrap();
    writer.finish().unwrap();
    assert!(from_png(&huge, false).is_none());
    huge.truncate(200);
    assert!(from_png(&huge, false).is_none());
}
