import { createHash } from "node:crypto";
import { crc32 } from "node:zlib";
import { decodePng } from "../browser-png";
import { gridSize } from "../pixels";
import type { SpriteVersion } from "../types";
import { ApiError, check, limitedBody, uuid } from "./http";

const fileLimit = 8 * 1024 * 1024;
const signature = Buffer.from("89504e470d0a1a0a0000000d49484452", "hex");
const malformed = "올바른 PNG 파일을 선택하세요.";

export type Upload = {
  requestId: string;
  bytes: Buffer;
  metadata: Omit<SpriteVersion, "id" | "assetId" | "version" | "createdAt" | "status" | "reason">;
};

async function inspectPng(file: Blob, bytes: Buffer) {
  check(bytes.length >= 45 && bytes.subarray(0, 16).equals(signature), malformed);
  const width = bytes.readUInt32BE(16);
  const height = bytes.readUInt32BE(20);
  check(width && height && width <= 4096 && height <= 4096, "PNG의 가로와 세로는 각각 1~4096px여야 합니다.");
  check(!(bytes[24] < 8 && bytes[28] === 1), "8비트 미만의 인터레이스 PNG는 비인터레이스 PNG로 변환해 주세요.");
  // 두 번째 IHDR로 크기 제한을 우회하거나, APNG가 한 프레임으로 잘리는 것을 예방합니다.
  let offset = 8;
  let endSeen = false;
  let paletteSeen = false;
  while (offset + 12 <= bytes.length) {
    const length = bytes.readUInt32BE(offset);
    const chunk = bytes.toString("latin1", offset + 4, offset + 8);
    const end = offset + length + 12;
    check(end <= bytes.length && (offset === 8 || chunk !== "IHDR"), malformed);
    check(/^[a-zA-Z]{4}$/.test(chunk) && (/^[a-z]/.test(chunk) ||
      ["IHDR", "PLTE", "IDAT", "IEND"].includes(chunk)), malformed);
    check(crc32(bytes.subarray(offset + 4, end - 4)) === bytes.readUInt32BE(end - 4), malformed);
    check(chunk !== "acTL", "애니메이션 PNG는 스프라이트 시트로 변환해 주세요.");
    if (chunk === "PLTE") {
      check(!paletteSeen && length > 0 && length <= 768 && length % 3 === 0, malformed);
      paletteSeen = true;
    }
    offset = end;
    if (chunk === "IEND") {
      endSeen = length === 0 && offset === bytes.length;
      break;
    }
  }
  check(endSeen, malformed);
  await decodePng(file).catch(() => { throw new ApiError(400, malformed); });
  return { width, height };
}

function field(form: FormData, key: string, limit: number, fallback?: string): string {
  const entry = form.get(key);
  if (entry === null && fallback !== undefined) return fallback;
  check(typeof entry === "string" && entry.trim() && !entry.includes("\0") && entry.length <= limit,
    `${key} 항목은 1~${limit}자로 입력하세요.`);
  return entry.trim();
}

function positive(form: FormData, key: string, fallback: number): number {
  const text = field(form, key, 4, String(fallback));
  check(/^[1-9]\d*$/.test(text), `${key} 값은 양의 정수여야 합니다.`);
  return Number(text);
}

export async function parseUpload(request: Request): Promise<Upload> {
  check(/^multipart\/form-data\s*;/i.test(request.headers.get("content-type") ?? ""),
    "PNG 파일과 양식이 필요합니다.", 415);
  const body = await limitedBody(request, fileLimit + 64 * 1024);
  const form = await body.formData().catch(() => { throw new ApiError(400, "업로드 양식이 올바르지 않습니다."); });
  const fields = new Set<string>();
  for (const key of form.keys()) {
    check(!fields.has(key), "중복된 입력 항목이 있습니다.");
    fields.add(key);
  }
  const file = form.get("file");
  check(file && typeof file !== "string", malformed);
  check(file.size <= fileLimit, "PNG 파일은 8 MiB까지 등록할 수 있습니다.", 413);
  const requestId = uuid(field(form, "requestId", 36));
  const baseId = form.has("baseId") ? uuid(field(form, "baseId", 36)) : null;
  const derivedFrom = form.has("derivedFrom") ? uuid(field(form, "derivedFrom", 36)) : null;
  check(!(baseId && derivedFrom), "수정과 파생 중 하나를 선택하세요.");
  const rawTags = form.get("tags") ?? "";
  check(typeof rawTags === "string" && !rawTags.includes("\0"), "태그는 쉼표로 구분해 주세요.");
  const tags = [...new Set(rawTags.split(",").map((tag) => tag.trim()).filter(Boolean))];
  check(tags.length <= 20 && tags.every((tag) => tag.length <= 30), "태그는 각각 30자 이내로 20개까지 가능합니다.");
  const fps = positive(form, "fps", 8);
  check(fps <= 60, "재생 속도는 1~60 FPS여야 합니다.");
  const bytes = Buffer.from(await file.arrayBuffer());
  const { width, height } = await inspectPng(file, bytes);
  const frameWidth = positive(form, "frameWidth", width);
  const frameHeight = positive(form, "frameHeight", height);
  try {
    gridSize({ width, height }, frameWidth, frameHeight);
  } catch (error) {
    throw new ApiError(400, error instanceof Error ? error.message : "프레임 크기가 맞지 않습니다.");
  }
  return {
    requestId,
    bytes,
    metadata: {
      name: field(form, "name", 100),
      author: field(form, "author", 100),
      source: field(form, "source", 500),
      license: field(form, "license", 500),
      tags, width, height, frameWidth, frameHeight, fps, baseId, derivedFrom,
      sha256: createHash("sha256").update(bytes).digest("hex"),
    },
  };
}

export type Review = { decision: "approved" | "rejected"; reason: string | null };

export async function parseReview(request: Request): Promise<Review> {
  check(/^application\/json(?:\s*;|$)/i.test(request.headers.get("content-type") ?? ""), "JSON 형식이 필요합니다.", 415);
  const body = await limitedBody(request, 8192);
  const value: unknown = await body.json().catch(() => null);
  check(value && typeof value === "object" && "decision" in value &&
    (value.decision === "approved" || value.decision === "rejected"), "승인 또는 반려를 선택하세요.");
  if (value.decision === "approved") return { decision: value.decision, reason: null };
  const reason = "reason" in value && typeof value.reason === "string" ? value.reason.trim() : "";
  check(reason && !reason.includes("\0") && reason.length <= 500, "반려 사유를 1~500자로 입력하세요.");
  return { decision: value.decision, reason };
}
