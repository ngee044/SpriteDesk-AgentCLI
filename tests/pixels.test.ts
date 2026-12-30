import { encode, type ImageData } from "fast-png";
import { expect, test } from "vitest";
import { decodePng, encodePng } from "../lib/browser-png";
import { mergeSheet, recolor, removeBackground, resize, splitSheet, type Raster } from "../lib/pixels";

function sample(width: number, ...pixels: number[]): Raster {
  return {
    width,
    height: pixels.length / width,
    data: new Uint8ClampedArray(pixels.flatMap((red) => [red, 0, 0, 255])),
  };
}

function png(image: ImageData): Blob {
  return new Blob([new Uint8Array(encode(image))]);
}

test("색상 오차는 RGB 각 채널 경계까지 허용하고 투명 영역과 모든 알파는 보존합니다", () => {
  const image = sample(4, 10, 11, 12, 10);
  image.data[3] = 128;
  image.data[15] = 0;
  const before = image.data.slice();
  const result = recolor(image, "#0a0000", "#12aBcD", 1);
  expect([...result.data]).toEqual([18, 171, 205, 128, 18, 171, 205, 255, 12, 0, 0, 255, 10, 0, 0, 0]);
  expect(image.data).toEqual(before);
  expect(() => recolor(image, "#000", "#112233", 0)).toThrow("RRGGBB");
  expect(() => recolor(image, "#000000", "#112233", 256)).toThrow("허용 오차");
});

test("배경 제거는 모서리와 대각선으로만 닿는 같은 색을 보존합니다", () => {
  const image = sample(3, 0, 1, 0, 1, 0, 1, 0, 1, 0);
  const result = removeBackground(image, "#000000", 0);
  expect([...result.data.filter((_, i) => i % 4 === 3)]).toEqual([0, 255, 0, 255, 255, 255, 0, 255, 0]);
  expect(image.data[3]).toBe(255);
});

test("투명 여백을 지나서 이어진 배경까지 제거합니다", () => {
  const image = sample(3, 1, 2, 1, 1, 0, 1, 1, 1, 1);
  image.data[7] = 0;
  expect(removeBackground(image, "#000000", 0).data[19]).toBe(0);
  expect(removeBackground(sample(1, 0), "#000000", 0).data[3]).toBe(0);
});

test("최근접 확대와 축소에서 새로운 색이 생기지 않습니다", () => {
  const image = sample(2, 1, 2);
  const enlarged = resize(image, 4, 2);
  expect(enlarged).toEqual(sample(4, 1, 1, 2, 2, 1, 1, 2, 2));
  expect(resize(enlarged, 2, 1)).toEqual(image);
  expect(() => resize(image, 0, 1)).toThrow("4096");
  expect(() => resize(image, 3, 4097)).toThrow("4096");
  expect(() => resize(image, 1.5, 1)).toThrow("4096");
});

test("여러 행의 시트를 분할·재배열하고 완전한 원본으로 합칩니다", () => {
  const image = sample(4, 1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12, 13, 14, 15, 16);
  const frames = splitSheet(image, 2, 2);
  expect(frames[1]).toEqual(sample(2, 3, 4, 7, 8));
  expect(frames[2]).toEqual(sample(2, 9, 10, 13, 14));
  expect(mergeSheet(frames, 2)).toEqual(image);
  expect(splitSheet(mergeSheet(frames, 1), 2, 2)).toEqual(frames);
  frames[0].data[0] = 255;
  expect(image.data[0]).toBe(1);
});

test("빈 시트, 규격 불일치, 빈칸과 지나치게 큰 시트는 거부합니다", () => {
  const image = sample(2, 1, 2);
  expect(() => splitSheet(image, 3, 1)).toThrow("프레임 크기");
  expect(() => splitSheet(resize(image, 257, 1), 1, 1)).toThrow("256");
  expect(() => mergeSheet([], 1)).toThrow("256");
  expect(() => mergeSheet([image, sample(1, 1)], 2)).toThrow("크기");
  expect(() => mergeSheet([image, image, image], 2)).toThrow("빈칸");
  expect(() => mergeSheet([resize(image, 2049, 1), resize(image, 2049, 1)], 2)).toThrow("4096");
});

test("PNG 왕복에서 투명·반투명 픽셀의 RGB와 알파가 유지됩니다", async () => {
  const image = sample(2, 132, 253);
  image.data[3] = 0;
  image.data[7] = 1;
  const blob = await encodePng(image);
  expect(blob.type).toBe("image/png");
  expect(await decodePng(blob)).toEqual(image);
});

test("회색조, 팔레트 및 RGB PNG를 RGBA로 정규화합니다", async () => {
  const one = { width: 1, height: 1 };
  const gray = await decodePng(png({ ...one, channels: 2, data: Uint8Array.of(96, 128) }));
  expect([...gray.data]).toEqual([96, 96, 96, 128]);
  const indexed = await decodePng(png({ ...one, channels: 1, palette: [[5, 6, 7, 12]], data: Uint8Array.of(0) }));
  expect([...indexed.data]).toEqual([5, 6, 7, 12]);
  const rgb = await decodePng(png({ ...one, channels: 3, data: Uint8Array.of(96, 234, 0) }));
  expect([...rgb.data]).toEqual([96, 234, 0, 255]);
});

test("16비트의 전체 범위와 알파를 8비트로 정규화합니다", async () => {
  const image = await decodePng(png({
    width: 1, height: 1, channels: 4, depth: 16,
    data: Uint16Array.of(65535, 32768, 0, 257),
  }));
  expect([...image.data]).toEqual([255, 128, 0, 1]);
});

test("손상된 압축 스트림에는 PNG 오류를 표시합니다", async () => {
  const bytes = new Uint8Array(await (await encodePng(sample(1, 42))).arrayBuffer());
  const dataStart = new TextDecoder("latin1").decode(bytes).indexOf("IDAT") + 4;
  bytes[dataStart] = 0;
  await expect(decodePng(new Blob([bytes]))).rejects.toThrow("PNG");
});

test("파일 용량과 헤더 크기를 디코딩 전에 제한하고 손상된 파일을 거부합니다", async () => {
  await expect(decodePng(new Blob([new Uint8Array(8 * 1024 * 1024 + 1)]))).rejects.toThrow("8 MiB");
  await expect(decodePng(new Blob(["not png"]))).rejects.toThrow("PNG");
  const bytes = await (await encodePng(sample(1, 42))).arrayBuffer();
  await expect(decodePng(new Blob([bytes.slice(0, -1)]))).rejects.toThrow("PNG");
  new DataView(bytes).setUint32(16, 4097);
  await expect(decodePng(new Blob([bytes]))).rejects.toThrow("4096");
});
