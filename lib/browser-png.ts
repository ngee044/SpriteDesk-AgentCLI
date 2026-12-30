import { convertIndexedToRgb, decode, encode, hasPngSignature, type DecodedPng } from "fast-png";
import { checkRaster, checkSize, type Raster } from "./pixels";

const byteLimit = 8 * 1024 * 1024;
const invalid = "손상되었거나 지원하지 않는 PNG 파일입니다.";

// Adam7은 각 패스의 비어 있지 않은 행에만 필터 바이트를 하나씩 둡니다.
function adam7FilterBytes(width: number, height: number): number {
  const passes = [
    [0, 0, 8], [4, 0, 8], [0, 4, 8], [2, 0, 4], [0, 2, 4], [1, 0, 2], [0, 1, 2],
  ];
  let rows = 0;
  for (const [firstColumn, firstRow, rowStep] of passes) {
    if (width > firstColumn && height > firstRow) rows += Math.ceil((height - firstRow) / rowStep);
  }
  return rows;
}

// 헤더를 검사한 후에도 실제 압축 해제 크기와 중복 헤더를 확인합니다.
async function imageChunks(bytes: Uint8Array<ArrayBuffer>, width: number, height: number) {
  const view = new DataView(bytes.buffer);
  const parts = [bytes.subarray(0, 33)];
  const idat: Uint8Array<ArrayBuffer>[] = [];
  let ended = false;
  for (let pos = 33; pos + 12 <= bytes.length;) {
    const length = view.getUint32(pos);
    const type = String.fromCharCode(...bytes.subarray(pos + 4, pos + 8));
    const end = pos + length + 12;
    if (end > bytes.length || type === "IHDR") throw new Error(invalid);
    if (type === "acTL") throw new Error("애니메이션 PNG는 스프라이트 시트로 변환해 주세요.");
    if (type === "IDAT") idat.push(bytes.subarray(pos + 8, end - 4));
    if (type === "IEND") {
      if (length !== 0 || end !== bytes.length) throw new Error(invalid);
      ended = true;
    }
    // 편집에는 이미지와 팔레트만 필요하므로 압축된 색상 프로필 등은 읽지 않습니다.
    if (["PLTE", "tRNS", "IDAT", "IEND"].includes(type)) parts.push(bytes.subarray(pos, end));
    pos = end;
  }
  if (!ended || !idat.length) throw new Error(invalid);

  const depth = bytes[24];
  const type = bytes[25];
  const channels = [1, 0, 3, 1, 2, 0, 4][type];
  if (!channels || ![1, 2, 4, 8, 16].includes(depth) || (depth < 8 && channels > 1) ||
      (type === 3 && depth === 16) || bytes[26] !== 0 || bytes[27] !== 0 || bytes[28] > 1) {
    throw new Error(invalid);
  }
  const rowBytes = Math.ceil(width * channels * depth / 8);
  const filterBytes = bytes[28] === 1 ? adam7FilterBytes(width, height) : height;
  try {
    await checkInflatedSize(new Blob(idat), rowBytes * height + filterBytes);
  } catch {
    throw new Error(invalid);
  }
  return new Blob(parts).arrayBuffer();
}

async function checkInflatedSize(idat: Blob, limit: number) {
  const stream = idat.stream().pipeThrough(new DecompressionStream("deflate"));
  const reader = stream.getReader();
  let total = 0;
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    total += value.byteLength;
    if (total > limit) {
      await reader.cancel();
      throw new Error(invalid);
    }
  }
  if (total !== limit) throw new Error(invalid);
}

function rgba(png: DecodedPng, indexed: boolean): Raster {
  const { width, height, depth, transparency } = png;
  const source = indexed ? convertIndexedToRgb(png) : png.data;
  const channels = indexed ? source.length / (width * height) : png.channels;
  if (channels === 4 && (indexed || depth === 8)) {
    return { width, height, data: new Uint8ClampedArray(source) };
  }
  const data = new Uint8ClampedArray(width * height * 4);
  const max = indexed ? 255 : (1 << depth) - 1;
  const scale = (n: number) => Math.round((n * 255) / max);
  for (let p = 0; p < width * height; p++) {
    const src = p * channels;
    const dst = p * 4;
    let r = source[src];
    if (depth < 8 && !indexed) {
      const bit = (p % width) * depth;
      const row = Math.floor(p / width) * Math.ceil((width * depth) / 8);
      r = (source[row + (bit >> 3)] >> (8 - depth - (bit % 8))) & max;
    }
    const g = channels < 3 ? r : source[src + 1];
    const b = channels < 3 ? r : source[src + 2];
    const transparent = transparency && r === transparency[0] &&
      (channels === 1 || (g === transparency[1] && b === transparency[2]));
    data[dst] = scale(r);
    data[dst + 1] = scale(g);
    data[dst + 2] = scale(b);
    const alpha = channels === 2 || channels === 4 ? scale(source[src + channels - 1]) : 255;
    data[dst + 3] = transparent ? 0 : alpha;
  }
  return { width, height, data };
}

export async function decodePng(blob: Blob): Promise<Raster> {
  if (blob.size > byteLimit) throw new Error("PNG 파일은 8 MiB까지 열 수 있습니다.");
  const bytes = new Uint8Array(await blob.arrayBuffer());
  const view = new DataView(bytes.buffer);
  if (bytes.length < 45 || !hasPngSignature(bytes) || view.getUint32(8) !== 13 ||
      String.fromCharCode(...bytes.subarray(12, 16)) !== "IHDR") {
    throw new Error("올바른 PNG 파일을 선택해 주세요.");
  }
  const width = view.getUint32(16);
  const height = view.getUint32(20);
  checkSize(width, height);
  if (bytes[24] < 8 && bytes[28] === 1) {
    throw new Error("8비트 미만의 인터레이스 PNG는 비인터레이스 PNG로 변환해 주세요.");
  }
  const buffer = await imageChunks(bytes, width, height);
  try {
    // Canvas를 거치면 반투명 픽셀의 RGB가 반올림되므로 편집 원본은 직접 해석합니다.
    return rgba(decode(buffer, { checkCrc: true }), bytes[25] === 3);
  } catch {
    throw new Error(invalid);
  }
}

export async function encodePng(image: Raster): Promise<Blob> {
  checkRaster(image);
  const bytes = encode({ width: image.width, height: image.height, data: image.data });
  if (bytes.byteLength > byteLimit) throw new Error("편집 결과가 8 MiB를 초과합니다. 크기를 줄여 주세요.");
  return new Blob([new Uint8Array(bytes)], { type: "image/png" });
}

export function paint(canvas: HTMLCanvasElement, image: Raster): void {
  checkRaster(image);
  const context = canvas.getContext("2d");
  if (!context) throw new Error("미리보기 캔버스를 열 수 없습니다.");
  canvas.width = image.width;
  canvas.height = image.height;
  context.putImageData(new ImageData(image.data, image.width, image.height), 0, 0);
}
