import { expect, test, type Page } from "@playwright/test";
import { execFileSync } from "node:child_process";
import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { decode, encode } from "fast-png";
import type { SpriteVersion } from "../lib/types";
import { torchSheet } from "../lib/sample";

function button(page: Page, name: string) {
  return page.getByRole("button", { name, exact: true });
}

async function submit(page: Page, name: string) {
  await button(page, "검수 요청").click();
  await page.getByLabel("이름", { exact: true }).fill(name);
  await button(page, "검수함에 등록").click();
  await page.locator(".card").filter({ hasText: name }).first().click();
}

async function approve(page: Page, name: string) {
  await button(page, "승인").click();
  await expect(page.getByRole("heading", { name: "보관함" })).toBeVisible();
  await expect(page.locator(".card").filter({ hasText: name }).first()).toBeVisible();
}

test("웹 승인 → CLI 계획·파생·멱등 재시도 → 웹 비교·승인 → 고정 버전 내려받기", async ({ page, baseURL, request }, info) => {
  const cli = (...args: string[]) => execFileSync(resolve("cli/target/debug/sprite"), args, {
    env: { ...process.env, SPRITEDESK_URL: baseURL },
    encoding: "utf8", timeout: 15000, stdio: "pipe",
  });
  const versions = async (): Promise<SpriteVersion[]> => (await (await request.get("/api/sprites")).json()).versions;
  await page.goto("/");
  await submit(page, "원본 횃불");
  await approve(page, "원본 횃불");
  const [v] = (await versions()).filter(row => row.name === "원본 횃불");
  expect(cli("find","원본 횃불")).toContain(v.assetId);
  const args = ["assist", v.assetId, "--from", "ff8628", "--to", "4583ff", "--name", "얼음 횃불"];
  const plan = cli(...args, "--expect-id", v.id);
  expect(plan).toContain("계획");
  const options = plan.trim().split("실행 옵션 ").at(-1)?.split(" ") ?? [];
  expect(options).toEqual(["--submit", "--request-id", expect.stringMatching(/^[a-f0-9-]{36}$/)]);
  expect((await versions()).filter(row => row.derivedFrom === v.id)).toHaveLength(0);
  args.push("--expect-id", v.id, ...options);
  cli(...args);
  cli(...args);
  const copies = (await versions()).filter(row => row.derivedFrom === v.id);
  expect(copies).toHaveLength(1);
  const [copy] = copies;
  expect(copy).toMatchObject({ status: "pending", frameWidth: 32, frameHeight: 32, fps: 8 });
  expect(copy.assetId).not.toBe(v.assetId);
  await page.locator("nav").getByText("검수함").click();
  await page.locator(".card").filter({ hasText: "얼음 횃불" }).click();
  await expect(page.getByRole("dialog").getByRole("img")).toHaveCount(2);
  await approve(page, "얼음 횃불");
  const target = info.outputPath("ice.png");
  cli("pull", copy.assetId, "--version", "1", "--out", target);
  const actual = decode(readFileSync(target));
  const original = torchSheet();
  expect([actual.width, actual.height]).toEqual([128,32]);
  let changed = 0;
  for (let i = 0; i < original.data.length; i += 4) {
    const [r,g,b,a] = original.data.subarray(i,i+4);
    if (r === 255 && g === 134 && b === 40 && a) {
      original.data.set([69,131,255],i);
      changed++;
    }
  }
  expect(changed).toBeGreaterThan(0);
  expect(Buffer.from(actual.data)).toEqual(Buffer.from(original.data));
  expect(cli("push", target, "--name", "수동 업로드", "--author", "작가", "--source", "테스트", "--license", "내부용")).toContain("pending");
});

test("업로드·색상·배경·크기·시트 분할 및 병합 후 PNG를 확인합니다", async ({ page }) => {
  await page.goto("/");
  const file = (name: string) => ({ name, mimeType: "image/png",
    buffer: Buffer.from(encode({width: 2, height: 1, data: new Uint8Array([255,0,0,255,0,0,255,255])})) });
  const picker = page.waitForEvent("filechooser");
  await button(page, "여러 PNG로 새 시트 만들기").click();
  await (await picker).setFiles([file("left.png"),file("right.png")]);
  await expect(page.getByRole("heading",{name:"left"})).toBeVisible();
  await button(page,"색상 교체 적용").click();
  await button(page,"실행 취소").click();
  await button(page,"다시 실행").click();
  await button(page,"배경 제거").click();
  await button(page,"배경 제거 적용").click();
  await button(page,"크기 조절").click();
  await page.getByLabel("가로 (px)").fill("4");
  await button(page,"크기 적용").click();
  await button(page,"시트 편집").click();
  await page.getByLabel("가로 (px)").fill("2");
  await button(page,"시트 분할").click();
  await page.getByLabel("병합 열 수").selectOption("2");
  await button(page,"프레임 재배치").click();
  const download = page.waitForEvent("download");
  await button(page,"다운로드").click();
  const image = decode(readFileSync(await (await download).path()));
  expect([image.width,image.height]).toEqual([4,2]);
  expect([...image.data].filter((_,i) => i%4 === 3)).toEqual([0,0,255,255,0,0,255,255]);
});

test("최초 승인 뒤 수정 이력 유지, 교체 취소와 반려본 복구", async ({ page }) => {
  await page.goto("/");
  await submit(page,"수정 대상");
  await approve(page,"수정 대상");
  await button(page,"편집기").click();
  await button(page,"색상 교체 적용").click();
  await button(page,"보관함").click();
  await page.locator(".card").filter({hasText:"수정 대상"}).click();
  page.once("dialog", dialog => dialog.dismiss());
  await button(page,"편집하기").click();
  await button(page,"닫기").click();
  await button(page,"편집기").click();
  await submit(page,"수정 후보");
  await expect(page.getByRole("dialog")).toContainText("수정 후보 · v2");
  await page.getByRole("dialog").getByRole("button", { name: "반려", exact: true }).click();
  await page.getByLabel("반려 사유").fill("2번 프레임 조정");
  await button(page,"반려 확정").click();
  await expect(page.getByRole("dialog")).toHaveCount(0);
  await button(page,"반려").click();
  await page.locator(".card").filter({hasText:"수정 후보"}).click();
  await expect(page.getByRole("dialog")).toContainText("2번 프레임 조정");
  const download = page.waitForEvent("download");
  await page.getByRole("link",{name:"반려본 PNG 저장"}).click();
  expect(decode(readFileSync(await (await download).path())).width).toBe(128);
});

test("작은 화면에서 편집과 CLI 안내가 화면 폭 안에 표시됩니다", async ({page}) => {
  await page.setViewportSize({ width:390, height:844 });
  await page.goto("/");
  await button(page,"Agent CLI").click();
  await expect(page.getByRole("dialog")).toContainText("sprite assist");
  await button(page,"닫기").click();
  await button(page,"전체 시트").click();
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBeTruthy();
});

test("다른 탭에서 처음 승인한 뒤 편집하면 같은 리소스의 다음 버전을 제출합니다", async ({ page, request }) => {
  await page.goto("/");
  await submit(page, "외부 승인본");
  await button(page, "닫기").click();
  const rows: SpriteVersion[] = (await (await request.get("/api/sprites")).json()).versions;
  const first = rows.find(row => row.name === "외부 승인본");
  if (!first) throw new Error("대기 중인 최초 후보가 없습니다.");
  const response = await request.post("/api/sprites/" + first.id + "/review", { data: {decision:"approved"} });
  expect(response.ok()).toBeTruthy();
  await button(page, "편집기").click();
  await expect(page.locator(".heading")).toContainText("v1");
  await button(page, "색상 교체 적용").click();
  await submit(page, "외부 승인 후 수정");
  await expect(page.getByRole("dialog")).toContainText("외부 승인 후 수정 · v2");
});

test("검수 요청 창이 열린 동안 승인되어도 기본 선택은 수정으로 유지됩니다", async ({ page, request }) => {
  await page.goto("/");
  await submit(page, "검수 중 원본");
  await button(page, "닫기").click();
  await button(page, "편집기").click();
  await button(page, "색상 교체 적용").click();
  await button(page, "검수 요청").click();
  const rows: SpriteVersion[] = (await (await request.get("/api/sprites")).json()).versions;
  const first = rows.find(row => row.name === "검수 중 원본");
  if (!first) throw new Error("최초 버전이 없습니다.");
  const response = await request.post("/api/sprites/" + first.id + "/review", { data: {decision:"approved"} });
  expect(response.ok()).toBeTruthy();
  await page.evaluate(() => window.dispatchEvent(new Event("focus")));
  await expect(page.getByLabel("저장 방식")).toHaveValue("revision");
  await button(page, "검수함에 등록").click();
  await expect(page.getByRole("dialog")).toHaveCount(0);
  const updated: SpriteVersion[] = (await (await request.get("/api/sprites")).json()).versions;
  expect(updated.find(row => row.baseId === first.id)).toMatchObject({
    version: 2, assetId: first.assetId, derivedFrom: null, status: "pending",
  });
});
