use std::fs::File;
use std::io::Cursor;

use png::{BitDepth, ColorType, Decoder, Encoder, Transformations};

use crate::{ColorChange, Result, read_limited};

pub fn rgb(value: &str) -> std::result::Result<[u8; 3], &'static str> {
    let digits = value.strip_prefix('#').unwrap_or(value);
    if digits.len() != 6 || !digits.bytes().all(|c| c.is_ascii_hexdigit()) {
        return Err("색상은 6자리 16진수 RRGGBB로 입력하세요.");
    }
    let [_, r, g, b] = u32::from_str_radix(digits, 16)
        .map_err(|_| "잘못된 색상")?
        .to_be_bytes();
    Ok([r, g, b])
}

struct Image {
    width: u32,
    height: u32,
    rgba: Vec<u8>,
}

fn decode(bytes: Vec<u8>, mask: bool) -> Result<Image> {
    let mut decoder = Decoder::new(Cursor::new(bytes));
    decoder.set_transformations(Transformations::EXPAND);
    let mut reader = decoder.read_info()?;
    let info = reader.info();
    let (width, height) = info.size();
    if width > 4096
        || height > 4096
        || info.animation_control.is_some()
        || info.bit_depth == BitDepth::Sixteen
    {
        return Err("각 변 4096px 이하의 최대 8비트 단일 PNG만 편집할 수 있습니다.".into());
    }
    let mut bytes = vec![0; reader.output_buffer_size().ok_or("PNG 크기 오류")?];
    let output = reader.next_frame(&mut bytes)?;
    reader.finish()?;
    if mask
        && !matches!(
            output.color_type,
            ColorType::Rgba | ColorType::GrayscaleAlpha
        )
    {
        return Err("알파 채널이 있는 PNG 마스크를 지정하세요.".into());
    }
    let rgba = match output.color_type {
        ColorType::Rgba => bytes,
        ColorType::Rgb => bytes
            .as_chunks::<3>()
            .0
            .iter()
            .flat_map(|p| [p[0], p[1], p[2], 255])
            .collect(),
        ColorType::Grayscale => bytes.into_iter().flat_map(|g| [g, g, g, 255]).collect(),
        ColorType::GrayscaleAlpha => bytes
            .as_chunks::<2>()
            .0
            .iter()
            .flat_map(|p| [p[0], p[0], p[0], p[1]])
            .collect(),
        ColorType::Indexed => return Err("팔레트 변환 실패".into()),
    };
    Ok(Image {
        width,
        height,
        rgba,
    })
}

pub fn recolor(bytes: Vec<u8>, change: ColorChange) -> Result<(Vec<u8>, usize)> {
    let ColorChange { from, to, mask } = change;
    if from == to {
        return Err("두 색상이 같습니다.".into());
    }
    let mut input = decode(bytes, false)?;
    let mask = mask
        .map(|path| decode(read_limited(File::open(path)?)?, true))
        .transpose()?;
    if mask
        .as_ref()
        .is_some_and(|m| (m.width, m.height) != (input.width, input.height))
    {
        return Err("마스크와 입력 PNG 크기가 다릅니다.".into());
    }

    let mut count = 0;
    for (i, px) in input.rgba.as_chunks_mut::<4>().0.iter_mut().enumerate() {
        let selected = mask.as_ref().is_none_or(|m| m.rgba[4 * i + 3] > 0);
        if selected && px[3] != 0 && px[..3] == from {
            px[..3].copy_from_slice(&to);
            count += 1;
        }
    }
    if count == 0 {
        return Err("선택 영역에 교체할 픽셀이 없습니다.".into());
    }
    let mut bytes = Vec::new();
    let mut encoder = Encoder::new(&mut bytes, input.width, input.height);
    encoder.set_color(ColorType::Rgba);
    encoder.set_depth(BitDepth::Eight);
    let mut writer = encoder.write_header()?;
    writer.write_image_data(&input.rgba)?;
    writer.finish()?;
    Ok((bytes, count))
}
