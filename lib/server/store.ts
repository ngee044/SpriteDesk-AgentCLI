import { randomUUID } from "node:crypto";
import { mkdir } from "node:fs/promises";
import { join, resolve } from "node:path";
import { DatabaseSync, type SQLOutputValue } from "node:sqlite";
import type { SpriteVersion } from "../types";
import { check, uuid } from "./http";
import type { Review, Upload } from "./input";

const schema = `
  CREATE TABLE IF NOT EXISTS images (
    sha256 TEXT PRIMARY KEY, png BLOB NOT NULL
  ) STRICT;
  CREATE TABLE IF NOT EXISTS versions (
    id TEXT PRIMARY KEY, assetId TEXT NOT NULL, version INTEGER NOT NULL,
    requestId TEXT NOT NULL UNIQUE, createdAt TEXT NOT NULL,
    status TEXT NOT NULL DEFAULT 'pending' CHECK(status IN ('pending','approved','rejected')),
    reason TEXT, baseId TEXT REFERENCES versions(id), derivedFrom TEXT REFERENCES versions(id),
    sha256 TEXT NOT NULL REFERENCES images(sha256),
    name TEXT NOT NULL, author TEXT NOT NULL, source TEXT NOT NULL,
    license TEXT NOT NULL, tags TEXT NOT NULL,
    width INTEGER NOT NULL, height INTEGER NOT NULL,
    frameWidth INTEGER NOT NULL, frameHeight INTEGER NOT NULL, fps INTEGER NOT NULL,
    UNIQUE(assetId, version)
  ) STRICT;
`;

async function storage<T>(write: boolean, work: (db: DatabaseSync) => T): Promise<T> {
  const root = resolve(/* turbopackIgnore: true */ process.env.SPRITEDESK_DATA_DIR || ".spritedesk");
  await mkdir(root, { recursive: true, mode: 0o700 });
  const db = new DatabaseSync(join(root, "sprites.sqlite"), { timeout: 1500 });
  try {
    db.exec(schema);
    // 같은 기준본을 읽고 승인하는 두 요청을 동일한 쓰기 트랜잭션으로 직렬화합니다.
    if (write) db.exec("BEGIN IMMEDIATE");
    const result = work(db);
    if (write) db.exec("COMMIT");
    return result;
  } catch (error) {
    if (db.isTransaction) db.exec("ROLLBACK");
    throw error;
  } finally {
    db.close();
  }
}

function versionOf(row: Record<string, SQLOutputValue>): SpriteVersion {
  const { status } = row;
  if (status !== "pending" && status !== "approved" && status !== "rejected") {
    throw new Error("잘못된 검수 상태");
  }
  return {
    id: String(row.id), assetId: String(row.assetId), version: Number(row.version),
    name: String(row.name), author: String(row.author), source: String(row.source),
    license: String(row.license), tags: row.tags ? String(row.tags).split(",") : [],
    width: Number(row.width), height: Number(row.height),
    frameWidth: Number(row.frameWidth), frameHeight: Number(row.frameHeight),
    fps: Number(row.fps), createdAt: String(row.createdAt), sha256: String(row.sha256),
    status, reason: row.reason === null ? null : String(row.reason),
    baseId: row.baseId === null ? null : String(row.baseId),
    derivedFrom: row.derivedFrom === null ? null : String(row.derivedFrom),
  };
}

function find(db: DatabaseSync, id: string): SpriteVersion {
  const row = db.prepare("SELECT * FROM versions WHERE id = ?").get(id);
  check(row, "버전을 찾지 못했습니다.", 404);
  return versionOf(row);
}

function currentId(db: DatabaseSync, assetId: string): string | null {
  const row = db.prepare("SELECT id FROM versions WHERE assetId = ? AND status = 'approved' ORDER BY version DESC LIMIT 1").get(assetId);
  return row ? String(row.id) : null;
}

export function listVersions() {
  return storage(false, (db) => db.prepare("SELECT * FROM versions ORDER BY rowid DESC").all().map(versionOf));
}

export function saveVersion({ requestId, metadata, bytes }: Upload) {
  return storage(true, (db) => {
    const fields = { ...metadata, tags: metadata.tags.join(",") };
    const saved = db.prepare("SELECT * FROM versions WHERE requestId = ?").get(requestId);
    if (saved) {
      check(Object.entries(fields).every(([key, value]) => value === saved[key]),
        "다른 파일이나 정보에 이미 사용한 요청 ID입니다.", 409);
      return { version: versionOf(saved), created: false };
    }

    const { baseId, derivedFrom } = metadata;
    const sourceId = baseId ?? derivedFrom;
    let assetId: string = randomUUID();
    if (sourceId) {
      const source = find(db, sourceId);
      check(source.status === "approved", "승인된 원본이 필요합니다.", 409);
      if (baseId) {
        assetId = source.assetId;
        check(currentId(db, assetId) === baseId, "기준 버전이 바뀌었습니다. 최신 승인본을 확인하세요.", 409);
      }
    }
    const id = randomUUID();
    db.prepare("INSERT INTO images (sha256, png) VALUES (?, ?) ON CONFLICT(sha256) DO NOTHING")
      .run(metadata.sha256, bytes);
    db.prepare(`
      INSERT INTO versions (
        id, assetId, version, requestId, createdAt, baseId, derivedFrom, sha256,
        name, author, source, license, tags, width, height, frameWidth, frameHeight, fps
      ) VALUES (
        $id, $assetId, (SELECT COALESCE(MAX(version), 0) + 1 FROM versions WHERE assetId = $assetId),
        $requestId, $createdAt, $baseId, $derivedFrom, $sha256, $name, $author, $source, $license,
        $tags, $width, $height, $frameWidth, $frameHeight, $fps
      )`).run({ ...fields, id, assetId, requestId, createdAt: new Date().toISOString() });
    return { version: find(db, id), created: true };
  });
}

export function reviewVersion(id: string, { decision, reason }: Review) {
  return storage(true, (db) => {
    const version = find(db, uuid(id));
    check(version.status === "pending", "이미 검수를 마친 버전입니다.", 409);
    if (decision === "approved") {
      check(currentId(db, version.assetId) === version.baseId, "기준 버전이 바뀌었습니다. 최신 승인본을 확인하세요.", 409);
    }
    db.prepare("UPDATE versions SET status = ?, reason = ? WHERE id = ?")
      .run(decision, reason, version.id);
    return { ...version, status: decision, reason };
  });
}

export function readPng(id: string) {
  return storage(false, (db) => {
    const version = find(db, uuid(id));
    const bytes = db.prepare("SELECT png FROM images WHERE sha256 = ?").get(version.sha256)?.png;
    if (!(bytes instanceof Uint8Array)) throw new Error("원본 PNG가 없습니다.");
    return { version, bytes };
  });
}
