// Fixed main MarkdownImageProcessing: rotate by quarter turns, crop by the
// normalized rectangle the user sees, scale with high-quality interpolation and
// always write PNG. Real pixels are used; there is no display-scale doubling.
use super::error;
use crate::files::FileError;
use base64::Engine;
use image::{imageops, DynamicImage, ImageFormat, ImageReader, RgbaImage};
use serde::Deserialize;
use std::io::Cursor;

const PREVIEW_MAX_SIDE: u32 = 1600;
const MAX_TARGET_SIDE: u32 = 99_999;

#[derive(Clone, Copy, Debug, Deserialize, PartialEq)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct CropRect {
    pub x: f64,
    pub y: f64,
    pub width: f64,
    pub height: f64,
}

#[derive(Clone, Copy, Debug, Deserialize, PartialEq, Eq)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct TargetSize {
    pub width: u32,
    pub height: u32,
}

/// Decoding failures are not errors for insertion: such files are copied as-is.
pub(super) fn decode(bytes: &[u8]) -> Option<RgbaImage> {
    let reader = ImageReader::new(Cursor::new(bytes))
        .with_guessed_format()
        .ok()?;
    let image = reader.decode().ok()?;
    (image.width() > 0 && image.height() > 0).then(|| image.into_rgba8())
}

pub(super) fn rotate(image: &RgbaImage, quarter_turns: u8) -> RgbaImage {
    match quarter_turns % 4 {
        1 => imageops::rotate90(image),
        2 => imageops::rotate180(image),
        3 => imageops::rotate270(image),
        _ => image.clone(),
    }
}

fn normalized(crop: Option<CropRect>) -> (f64, f64, f64, f64) {
    let Some(crop) = crop.filter(|crop| {
        [crop.x, crop.y, crop.width, crop.height]
            .iter()
            .all(|value| value.is_finite())
    }) else {
        return (0.0, 0.0, 1.0, 1.0);
    };
    let left = crop.x.min(crop.x + crop.width).clamp(0.0, 1.0);
    let right = crop.x.max(crop.x + crop.width).clamp(0.0, 1.0);
    let top = crop.y.min(crop.y + crop.height).clamp(0.0, 1.0);
    let bottom = crop.y.max(crop.y + crop.height).clamp(0.0, 1.0);
    if right - left <= 0.001 || bottom - top <= 0.001 {
        (0.0, 0.0, 1.0, 1.0)
    } else {
        (left, top, right - left, bottom - top)
    }
}

pub(super) fn cropped_size(width: u32, height: u32, crop: Option<CropRect>) -> (u32, u32) {
    let (_, _, crop_width, crop_height) = normalized(crop);
    (
        ((f64::from(width) * crop_width).round() as u32).max(1),
        ((f64::from(height) * crop_height).round() as u32).max(1),
    )
}

fn pixel_rect(width: u32, height: u32, crop: Option<CropRect>) -> (u32, u32, u32, u32) {
    let (x, y, crop_width, crop_height) = normalized(crop);
    let (width_f, height_f) = (f64::from(width), f64::from(height));
    let left = ((x * width_f).floor() as u32).min(width.saturating_sub(1));
    let top = ((y * height_f).floor() as u32).min(height.saturating_sub(1));
    let right = (((x + crop_width) * width_f).ceil() as u32).clamp(left + 1, width);
    let bottom = (((y + crop_height) * height_f).ceil() as u32).clamp(top + 1, height);
    (left, top, right - left, bottom - top)
}

/// Renders the edited image as PNG bytes. `target` is the saved pixel size.
pub(super) fn render_png(
    image: &RgbaImage,
    quarter_turns: u8,
    crop: Option<CropRect>,
    target: Option<TargetSize>,
) -> Result<(Vec<u8>, u32, u32), FileError> {
    let rotated = rotate(image, quarter_turns);
    let (left, top, width, height) = pixel_rect(rotated.width(), rotated.height(), crop);
    let cropped = imageops::crop_imm(&rotated, left, top, width, height).to_image();
    let (target_width, target_height) = match target {
        Some(size) => (size.width, size.height),
        None => cropped_size(rotated.width(), rotated.height(), crop),
    };
    if target_width == 0
        || target_height == 0
        || target_width > MAX_TARGET_SIDE
        || target_height > MAX_TARGET_SIDE
    {
        return Err(error("markdownImageInvalidSize"));
    }
    let output = if (target_width, target_height) == cropped.dimensions() {
        cropped
    } else {
        imageops::resize(
            &cropped,
            target_width,
            target_height,
            imageops::FilterType::Lanczos3,
        )
    };
    Ok((encode_png(&output)?, target_width, target_height))
}

pub(super) fn encode_png(image: &RgbaImage) -> Result<Vec<u8>, FileError> {
    let mut bytes = Vec::new();
    DynamicImage::ImageRgba8(image.clone())
        .write_to(&mut Cursor::new(&mut bytes), ImageFormat::Png)
        .map_err(|_| error("markdownImageWriteFailed"))?;
    Ok(bytes)
}

/// Display copy for the edit window; saving always uses the full image.
pub(super) fn preview_data_url(image: &RgbaImage) -> Result<String, FileError> {
    let (width, height) = image.dimensions();
    let scale = f64::from(PREVIEW_MAX_SIDE) / f64::from(width.max(height));
    let preview = if scale < 1.0 {
        imageops::resize(
            image,
            ((f64::from(width) * scale).round() as u32).max(1),
            ((f64::from(height) * scale).round() as u32).max(1),
            imageops::FilterType::Triangle,
        )
    } else {
        image.clone()
    };
    Ok(format!(
        "data:image/png;base64,{}",
        base64::engine::general_purpose::STANDARD.encode(encode_png(&preview)?)
    ))
}

pub(super) fn a4_fitted(width: u32, height: u32) -> (u32, u32) {
    if width <= super::assets::A4_CONTENT_MAX_WIDTH {
        return (width.max(1), height.max(1));
    }
    let scale = f64::from(super::assets::A4_CONTENT_MAX_WIDTH) / f64::from(width);
    (
        super::assets::A4_CONTENT_MAX_WIDTH,
        ((f64::from(height) * scale).round() as u32).max(1),
    )
}

#[cfg(test)]
mod tests {
    use super::*;
    use image::Rgba;

    fn sample() -> RgbaImage {
        // 4 x 2: left half red, right half blue.
        RgbaImage::from_fn(4, 2, |x, _| {
            if x < 2 {
                Rgba([255, 0, 0, 255])
            } else {
                Rgba([0, 0, 255, 255])
            }
        })
    }

    #[test]
    fn crops_the_visible_rectangle_and_rotates_real_pixels() {
        let crop = CropRect {
            x: 0.5,
            y: 0.0,
            width: 0.5,
            height: 1.0,
        };
        let (png, width, height) = render_png(&sample(), 0, Some(crop), None).unwrap();
        assert_eq!((width, height), (2, 2));
        let decoded = decode(&png).unwrap();
        assert!(decoded
            .pixels()
            .all(|pixel| *pixel == Rgba([0, 0, 255, 255])));
        let (_, width, height) = render_png(&sample(), 1, None, None).unwrap();
        assert_eq!((width, height), (2, 4));
        // After a clockwise turn the left (red) half becomes the top half.
        let rotated = rotate(&sample(), 1);
        assert_eq!(rotated.get_pixel(0, 0), &Rgba([255, 0, 0, 255]));
        assert_eq!(rotated.get_pixel(0, 3), &Rgba([0, 0, 255, 255]));
    }

    #[test]
    fn target_size_scales_and_invalid_values_are_rejected() {
        let (png, width, height) = render_png(
            &sample(),
            0,
            None,
            Some(TargetSize {
                width: 8,
                height: 4,
            }),
        )
        .unwrap();
        assert_eq!((width, height), (8, 4));
        assert_eq!(decode(&png).unwrap().dimensions(), (8, 4));
        assert_eq!(
            render_png(
                &sample(),
                0,
                None,
                Some(TargetSize {
                    width: 0,
                    height: 4
                })
            )
            .unwrap_err()
            .code,
            "markdownImageInvalidSize"
        );
        let tiny = CropRect {
            x: 0.2,
            y: 0.2,
            width: 0.0001,
            height: 0.5,
        };
        assert_eq!(cropped_size(4, 2, Some(tiny)), (4, 2));
        assert_eq!(a4_fitted(1396, 1000), (698, 500));
        assert_eq!(a4_fitted(300, 200), (300, 200));
        assert!(preview_data_url(&sample())
            .unwrap()
            .starts_with("data:image/png;base64,"));
    }
}
