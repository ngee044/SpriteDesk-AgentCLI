import type { Raster } from "./pixels";

const palette: Record<string, string> = {
  x: "3b2036", b: "763548", t: "a5553c", s: "e19051", h: "ffd281",
  k: "28233c", d: "534266", g: "9485a3", w: "e6dce0",
  r: "b73134", f: "ef4923", o: "ff8628", y: "ffcc35", l: "fff294", a: "fffbe0",
};

const handle = [
  "kkkkkkkkkkkkkk",
  "kgwwggggggdddk",
  "kkdggddddddkkk",
  ".kbbttshttbxk.",
  ".kggwwgggdddk.",
  "..kkkkkkkkkk..",
  "...xsthstbx...",
  "...xsttsbbx...",
  "...xthstbbx...",
  "...xttsbtbx...",
  "....xstbbx....",
  "....xhtbbx....",
  "....xstbbx....",
  "....kggddk....",
  "....kkkkkk....",
];

const fire = [
  ".........r....",
  "........ro....",
  ".......rof....",
  "......roof....",
  ".....rooyf....",
  ".....royyof...",
  "....foylyof..r",
  ".r..foylyofoof",
  ".foroyllyooofr",
  ".fooylllyyyofr",
  "rfyyylllallyof",
  "rooyllaaallyof",
  "royllaaaallyof",
  ".folaaaaallyfr",
  ".ffyylllllyof.",
  "..rfyyyyyyfr..",
];

export function torchSheet(): Raster {
  const width = 128;
  const height = 32;
  const data = new Uint8ClampedArray(width * height * 4);
  function pixel(x: number, y: number, key: string) {
    if (!palette[key]) return;
    const c = parseInt(palette[key], 16);
    data.set([c >> 16, (c >> 8) & 255, c & 255, 255], (width * y + x) * 4);
  }
  for (let frame = 0; frame < 4; frame++) {
    const left = frame * 32 + 9;
    fire.forEach((row, y) => {
      const sway = Math.round(Math.sin(frame * Math.PI / 2 + y * 0.32) * (1 - y / 15) * 3);
      row.split("").forEach((key, x) => pixel(left + x + sway, y + 1, key));
    });
    handle.forEach((row, y) => row.split("").forEach((key, x) => pixel(left + x, y + 16, key)));
    for (const [x, y] of [[-2, 11], [2, 5], [14, 8], [16, 14]]) {
      const py = (y - frame * 2 + 14) % 14 + 1;
      pixel(left + x, py, "f");
      pixel(left + x, py - 1, "y");
    }
  }
  return { width, height, data };
}
