import { createHash, randomUUID } from "node:crypto";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { crc32 } from "node:zlib";
import { encode } from "fast-png";
import { afterEach, beforeEach, expect, test, vi } from "vitest";
import { GET as list, POST as upload } from "../app/api/sprites/route";
import { GET as read } from "../app/api/sprites/[id]/png/route";
import { POST as review } from "../app/api/sprites/[id]/review/route";
import type { SpriteVersion } from "../lib/types";

const host = "127.0.0.1:3000";
const base = `http://${host}/api/sprites`;
const headers = { host, origin: `http://${host}` };
const png = Buffer.from(encode({ width: 4, height: 2, data: new Uint8Array(32) }));
const metadata = { name: "횃불", author: "작가", source: "원화", license: "자체 제작", tags: "불, 횃불, 불" };

beforeEach(async () => {
  const dir = await mkdtemp(join(tmpdir(), "spritedesk-"));
  vi.stubEnv("SPRITEDESK_DATA_DIR", dir);
  return () => rm(dir, { recursive: true, force: true });
});
afterEach(() => vi.unstubAllEnvs());

function push(fields: Record<string, string> = {}, bytes = png) {
  const body = new FormData();
  body.set("file", new Blob([new Uint8Array(bytes)], { type: "image/png" }), "torch.png");
  for (const [key, value] of Object.entries({ ...metadata, requestId: randomUUID(), ...fields })) {
    body.set(key, value);
  }
  return upload(new Request(base, { method: "POST", headers, body }));
}

function decide(id: string, decision = "approved", reason?: string) {
  return review(new Request(`${base}/${id}/review`, {
    method: "POST", headers: { ...headers, "content-type": "application/json" },
    body: JSON.stringify({ decision, reason }),
  }), { params: Promise.resolve({ id }) });
}

async function create(fields: Record<string, string> = {}): Promise<SpriteVersion> {
  const response = await push(fields);
  expect(response.status).toBe(201);
  return (await response.json()).version;
}

async function history(): Promise<SpriteVersion[]> {
  const response = await list(new Request(base, { headers: { host } }));
  expect(response.status).toBe(200);
  return (await response.json()).versions;
}

test("단일 PNG를 등록하면 원본 바이트와 메타데이터가 다시 열립니다", async () => {
  expect(await history()).toEqual([]);
  const version = await create();
  expect(version).toMatchObject({
    ...metadata, tags: ["불", "횃불"], width: 4, height: 2, frameWidth: 4, frameHeight: 2,
    fps: 8, status: "pending", version: 1, baseId: null, derivedFrom: null,
    sha256: createHash("sha256").update(png).digest("hex"),
  });
  expect(await history()).toEqual([version]);
  const { id } = version;
  const response = await read(new Request(`${base}/${id}/png?download=1`, { headers }),
    { params: Promise.resolve({ id }) });
  expect(response.status).toBe(200);
  expect(response.headers.get("content-type")).toBe("image/png");
  expect(response.headers.get("content-disposition")).toContain("attachment");
  expect(Buffer.from(await response.arrayBuffer())).toEqual(png);
});

test("같은 요청을 재시도하면 기존 버전을 돌려주며 다른 내용과 키를 공유하지 않습니다", async () => {
  const requestId = randomUUID();
  const fields = { requestId, frameWidth: "2", frameHeight: "2", fps: "12" };
  const first = await create(fields);
  expect(first).toMatchObject({ frameWidth: 2, frameHeight: 2, fps: 12 });
  expect((await decide(first.id)).status).toBe(200);
  const retry = await push(fields);
  expect(retry.status).toBe(200);
  expect((await retry.json()).version).toMatchObject({ id: first.id, status: "approved" });
  expect((await push({ ...fields, name: "다른 항목" })).status).toBe(409);
  expect(await history()).toHaveLength(1);
});

test("수정 후보의 동시 승인 중 하나만 적용되며 파생은 원본에서 분리됩니다", async () => {
  const first = await create();
  expect((await push({ baseId: first.id })).status).toBe(409);
  expect((await decide(first.id)).status).toBe(200);
  const second = await create({ baseId: first.id });
  const third = await create({ baseId: first.id });
  expect(second).toMatchObject({ assetId: first.assetId, version: 2 });
  const decisions = await Promise.all([decide(second.id), decide(third.id)]);
  expect(decisions.map((item) => item.status).sort()).toEqual([200, 409]);
  expect((await push({ baseId: first.id })).status).toBe(409);
  const derived = await create({ derivedFrom: first.id, name: "얼음 횃불" });
  expect(derived.assetId).not.toBe(first.assetId);
  expect(derived).toMatchObject({ version: 1, baseId: null, derivedFrom: first.id });
  expect((await decide(derived.id)).status).toBe(200);
  const versions = await history();
  expect(versions.map((item) => item.id)).toEqual([derived.id, third.id, second.id, first.id]);
  expect(versions.filter((v) => v.status === "approved")).toHaveLength(3);
});

test("반려 사유를 보존하고 처리한 후보의 재검수를 막습니다", async () => {
  const { id } = await create();
  expect((await decide(id, "rejected", " ")).status).toBe(400);
  expect((await decide(id, "rejected", "격자 오류")).status).toBe(200);
  expect((await decide(id)).status).toBe(409);
  expect((await history())[0]).toMatchObject({ status: "rejected", reason: "격자 오류" });
});

test("손상되거나 한도를 넘는 PNG를 등록하지 않습니다", async () => {
  const broken = Buffer.from(png);
  broken[29] ^= 1;
  const huge = Buffer.from(png);
  huge.writeUInt32BE(4097, 16);
  const badImage = Buffer.from(png);
  const chunk = badImage.indexOf("IDAT");
  const end = chunk + 4 + badImage.readUInt32BE(chunk - 4);
  badImage[chunk + 4] ^= 1;
  badImage.writeUInt32BE(crc32(badImage.subarray(chunk, end)), end);
  for (const invalid of [Buffer.from("not png"), png.subarray(0, -1), broken, huge, badImage]) {
    expect((await push({}, invalid)).status).toBe(400);
  }
  expect((await push({}, Buffer.alloc(8 * 1024 * 1024 + 1))).status).toBe(413);
  expect(await history()).toEqual([]);
});

test("청크 CRC가 맞아도 남는 픽셀 행과 잘못된 압축 종료는 거부합니다", async () => {
  const extraRow = Buffer.from(png);
  extraRow.writeUInt32BE(1, 20);
  extraRow.writeUInt32BE(crc32(extraRow.subarray(12, 29)), 29);
  const badEnd = Buffer.from(png);
  const start = badEnd.indexOf("IDAT");
  const end = start + 4 + badEnd.readUInt32BE(start - 4);
  badEnd[end - 1] ^= 1;
  badEnd.writeUInt32BE(crc32(badEnd.subarray(start, end)), end);
  const adam7 = Buffer.from(encode({ width: 1, height: 2, data: new Uint8Array(8) }));
  adam7[28] = 1;
  adam7.writeUInt32BE(1, 20);
  adam7.writeUInt32BE(crc32(adam7.subarray(12, 29)), 29);
  for (const invalid of [extraRow, badEnd, adam7]) {
    expect((await push({}, invalid)).status).toBe(400);
  }
  expect(await history()).toEqual([]);
  adam7.writeUInt32BE(2, 20);
  adam7.writeUInt32BE(crc32(adam7.subarray(12, 29)), 29);
  expect((await push({}, adam7)).status).toBe(201);
});

test("웹 편집기에서 처리할 수 없는 8비트 미만 인터레이스 파일을 차단합니다", async () => {
  const packed = Buffer.from(png);
  packed[24] = 4;
  packed[28] = 1;
  const response = await push({}, packed);
  expect(response.status).toBe(400);
  expect((await response.json()).error).toContain("인터레이스");
});

test("잘못된 메타데이터와 불완전한 격자를 거부합니다", async () => {
  const invalidCases: Record<string, string>[] = [
    { author: " " }, { name: "잘못된\0이름" }, { license: "" }, { requestId: "unknown" }, { frameWidth: "3" },
    { frameHeight: "0" }, { fps: "61" }, { fps: "2.5" }, { baseId: randomUUID(), derivedFrom: randomUUID() },
  ];
  for (const invalid of invalidCases) {
    expect((await push(invalid)).status).toBe(400);
  }
  expect(await history()).toEqual([]);
});

test("루프백 밖의 Host와 다른 사이트의 요청은 거절합니다", async () => {
  expect((await list(new Request(base, { headers: { host: "other.invalid" } }))).status).toBe(403);
  expect((await upload(new Request(base, {
    method: "POST", headers: { host, origin: "https://other.invalid" },
  }))).status).toBe(403);
  expect((await list(new Request(base, { headers: { host, "sec-fetch-site": "cross-site" } }))).status).toBe(403);
});
