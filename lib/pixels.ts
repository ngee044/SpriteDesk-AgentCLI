export type Raster = {
  width: number;
  height: number;
  data: Uint8ClampedArray<ArrayBuffer>;
};

export function checkSize(width: number, height: number): void {
  if (![width, height].every((side) => Number.isInteger(side) && side >= 1 && side <= 4096)) {
    throw new Error("가로와 세로는 각각 1~4096 픽셀의 정수여야 합니다.");
  }
}

export function checkRaster(image: Raster): void {
  checkSize(image.width, image.height);
  if (image.data.length !== image.width * image.height * 4) {
    throw new Error("이미지 크기와 RGBA 데이터 길이가 다릅니다.");
  }
}

function blank(width: number, height: number): Raster {
  checkSize(width, height);
  return { width, height, data: new Uint8ClampedArray(width * height * 4) };
}

function rgb(color: string): [number, number, number] {
  if (!/^#[\da-f]{6}$/i.test(color)) {
    throw new Error("색상은 #RRGGBB 형식으로 입력해 주세요.");
  }
  const value = Number.parseInt(color.slice(1), 16);
  return [value >> 16, (value >> 8) & 255, value & 255];
}

function matchColor(image: Raster, color: string, tolerance: number) {
  checkRaster(image);
  if (!Number.isInteger(tolerance) || tolerance < 0 || tolerance > 255) {
    throw new Error("허용 오차는 0~255 사이의 정수여야 합니다.");
  }
  const [r, g, b] = rgb(color);
  return (i: number) =>
    Math.abs(image.data[i] - r) <= tolerance &&
    Math.abs(image.data[i + 1] - g) <= tolerance &&
    Math.abs(image.data[i + 2] - b) <= tolerance;
}

export function recolor(image: Raster, from: string, to: string, tolerance: number): Raster {
  const matches = matchColor(image, from, tolerance);
  const replacement = rgb(to);
  const data = image.data.slice();
  for (let i = 0; i < data.length; i += 4) {
    if (data[i + 3] && matches(i)) data.set(replacement, i);
  }
  return { ...image, data };
}

export function removeBackground(image: Raster, color: string, tolerance: number): Raster {
  const matches = matchColor(image, color, tolerance);
  const { width, height } = image;
  const data = image.data.slice();
  const count = width * height;
  const seen = new Uint8Array(count);
  const queue = new Uint32Array(count);
  let tail = 0;

  // 투명 여백 너머의 배경에도 도달하되, 불투명한 윤곽선 안쪽까지 지우지 않습니다.
  function visit(p: number) {
    if (seen[p]) return;
    seen[p] = 1;
    const i = p * 4;
    if (data[i + 3] && !matches(i)) return;
    data[i + 3] = 0;
    queue[tail++] = p;
  }

  for (let x = 0; x < width; x++) {
    visit(x);
    visit(count - width + x);
  }
  for (let y = 1; y < height - 1; y++) {
    visit(y * width);
    visit(y * width + width - 1);
  }
  for (let head = 0; head < tail; head++) {
    const p = queue[head];
    if (p % width > 0) visit(p - 1);
    if (p % width < width - 1) visit(p + 1);
    if (p >= width) visit(p - width);
    if (p < count - width) visit(p + width);
  }
  return { width, height, data };
}

export function resize(image: Raster, width: number, height: number): Raster {
  checkRaster(image);
  const result = blank(width, height);
  for (let y = 0; y < height; y++) {
    const row = Math.floor(((y + 0.5) * image.height) / height) * image.width;
    for (let x = 0; x < width; x++) {
      const src = (row + Math.floor(((x + 0.5) * image.width) / width)) * 4;
      const dst = (y * width + x) * 4;
      for (let channel = 0; channel < 4; channel++) {
        result.data[dst + channel] = image.data[src + channel];
      }
    }
  }
  return result;
}

export const maxFrames = 256;

function checkGrid(count: number, columns: number) {
  if (count < 1 || count > maxFrames) {
    throw new Error("시트에는 1~256개의 프레임을 넣을 수 있습니다.");
  }
  if (!Number.isInteger(columns) || columns < 1 || count % columns !== 0) {
    throw new Error("빈칸 없이 모든 프레임을 배치할 수 있는 열 수를 선택해 주세요.");
  }
}

export function gridSize(image: Pick<Raster,"width" | "height">, frameWidth: number, frameHeight: number) {
  checkSize(frameWidth, frameHeight);
  if (image.width % frameWidth || image.height % frameHeight) {
    throw new Error("시트의 가로와 세로를 프레임 크기로 정확히 나눌 수 없습니다.");
  }
  const columns = image.width / frameWidth;
  const rows = image.height / frameHeight;
  const count = columns * rows;
  checkGrid(count, columns);
  return { columns, rows, count };
}

export function splitSheet(image: Raster, frameWidth: number, frameHeight: number): Raster[] {
  checkRaster(image);
  const { columns, count } = gridSize(image, frameWidth, frameHeight);
  return Array.from({ length: count }, (_, index) => {
    const frame = blank(frameWidth, frameHeight);
    copyFrame(image, frame, index, columns, "split");
    return frame;
  });
}

export function mergeSheet(frames: Raster[], columns: number): Raster {
  checkGrid(frames.length, columns);
  const { width, height } = frames[0];
  for (const frame of frames) {
    checkRaster(frame);
    if (frame.width !== width || frame.height !== height) {
      throw new Error("합칠 프레임의 크기가 모두 같아야 합니다.");
    }
  }
  const sheet = blank(width * columns, height * (frames.length / columns));
  frames.forEach((frame, index) => copyFrame(sheet, frame, index, columns, "merge"));
  return sheet;
}

function copyFrame(sheet: Raster, frame: Raster, index: number, columns: number, direction: "split" | "merge") {
  const left = (index % columns) * frame.width;
  const top = Math.floor(index / columns) * frame.height;
  const bytes = frame.width * 4;
  for (let y = 0; y < frame.height; y++) {
    const s = ((top + y) * sheet.width + left) * 4;
    const f = y * bytes;
    if (direction === "split") {
      frame.data.set(sheet.data.subarray(s, s + bytes), f);
    } else {
      sheet.data.set(frame.data.subarray(f, f + bytes), s);
    }
  }
}
