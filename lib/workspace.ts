import { decodePng, encodePng } from "./browser-png";
import { gridSize, type Raster } from "./pixels";
import type { SpriteVersion } from "./types";
import { torchSheet } from "./sample";

export type Sheet = {
  image: Raster;
  frameWidth: number;
  frameHeight: number;
  fps: number;
};

export type Document = {
  label: string;
  sheet: Sheet;
  original?: Blob;
  parent?: SpriteVersion;
  example?: boolean;
};

export function sample(): Document {
  return {
    label: "횃불 · 대기 모션",
    sheet: { image: torchSheet(), frameWidth: 32, frameHeight: 32, fps: 8 },
    example: true,
  };
}

export function dimensions(sheet: Sheet) {
  const { frameWidth, frameHeight, image } = sheet;
  return gridSize(image, frameWidth, frameHeight);
}

export function pixelHex(data: Uint8ClampedArray, i: number) {
  return "#" + [data[i], data[i + 1], data[i + 2]].map(c => c.toString(16).padStart(2, "0")).join("");
}

export function palette(image: Raster) {
  const colors = new Set<string>();
  for (let i = 0; i < image.data.length && colors.size < 20; i += 4) {
    if (image.data[i + 3]) colors.add(pixelHex(image.data, i));
  }
  return [...colors];
}

export function message(error: unknown) {
  return error instanceof Error ? error.message : "작업을 완료하지 못했습니다.";
}

const base = "/api/sprites";
export const fileUrl = (id: string) => base + "/" + encodeURIComponent(id) + "/png";

async function request(path: string, init?: RequestInit) {
  const response = await fetch(path, { ...init, cache: "no-store", signal: AbortSignal.timeout(30000) });
  if (!response.ok) {
    const body = await response.json().catch(() => null);
    throw new Error(body?.error || "저장소에 연결하지 못했습니다. 서버를 확인해 주세요.");
  }
  return response;
}

export async function history(): Promise<SpriteVersion[]> {
  const result = await (await request(base)).json();
  if (!Array.isArray(result.versions)) throw new Error("버전 목록을 읽지 못했습니다.");
  return result.versions;
}

export async function loadVersion(v: SpriteVersion): Promise<Document> {
  const original = await (await request(fileUrl(v.id))).blob();
  const image = await decodePng(original);
  const sheet = { image, frameWidth: v.frameWidth, frameHeight: v.frameHeight, fps: v.fps };
  dimensions(sheet);
  return { label: v.name, sheet, original, parent: v };
}

export async function submitVersion(doc: Document, sheet: Sheet, form: FormData) {
  dimensions(sheet);
  const file = doc.original && doc.sheet.image === sheet.image ? doc.original : await encodePng(sheet.image);
  form.set("file", file, "sprite.png");
  for (const key of ["frameWidth", "frameHeight", "fps"] as const) form.set(key, String(sheet[key]));
  return mutation(base, { method: "POST", body: form });
}

export async function review(id: string, decision: "approved" | "rejected", reason: string) {
  return mutation(base + "/" + id + "/review", {
    method: "POST", headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ decision, reason }),
  });
}

async function mutation(path: string, init: RequestInit): Promise<SpriteVersion> {
  const body = await (await request(path, init)).json();
  if (!body.version?.id) throw new Error("저장 결과를 확인하지 못했습니다.");
  return body.version;
}

export async function downloadPng(image: Raster, name: string) {
  const link = document.createElement("a");
  link.href = URL.createObjectURL(await encodePng(image));
  link.download = name.replace(/[/\\:*?"<>|]/g, "_") + ".png";
  link.click();
  setTimeout(() => URL.revokeObjectURL(link.href), 10000);
}
