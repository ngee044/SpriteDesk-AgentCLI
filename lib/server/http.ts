export class ApiError extends Error {
  constructor(readonly status: number, message: string) {
    super(message);
  }
}

export function check(condition: unknown, message: string, status = 400): asserts condition {
  if (!condition) throw new ApiError(status, message);
}

export function uuid(value: string): string {
  check(/^[0-9a-f]{8}-(?:[0-9a-f]{4}-){3}[0-9a-f]{12}$/i.test(value), "올바른 UUID가 필요합니다.");
  return value.toLowerCase();
}

export async function localApi(request: Request, handle: () => Response | Promise<Response>) {
  try {
    const host = request.headers.get("host")?.toLowerCase();
    const origin = request.headers.get("origin");
    const site = request.headers.get("sec-fetch-site");
    check(host && /^(localhost|127\.0\.0\.1|\[::1\])(:\d{1,5})?$/.test(host),
      "로컬 주소에서만 사용할 수 있습니다.", 403);
    check((!site || site === "same-origin" || site === "none") &&
      (origin === null || origin === new URL(request.url).protocol + "//" + host),
      "이 요청의 출처를 허용하지 않습니다.", 403);
    const response = await handle();
    response.headers.set("Cache-Control", "no-store");
    response.headers.set("Cross-Origin-Resource-Policy", "same-origin");
    response.headers.set("X-Content-Type-Options", "nosniff");
    return response;
  } catch (error) {
    if (error instanceof ApiError) {
      return Response.json({ error: error.message }, { status: error.status });
    }
    return Response.json({ error: "로컬 저장소를 처리할 수 없습니다. 폴더 권한과 여유 공간을 확인하세요." }, { status: 500 });
  }
}

// Content-Length가 없는 스트리밍 요청에도 같은 크기 제한을 적용합니다.
export async function limitedBody(request: Request, max: number): Promise<Response> {
  const length = Number(request.headers.get("content-length"));
  const tooLarge = "요청 본문이 너무 큽니다.";
  check(length <= max, tooLarge, 413);
  const reader = request.body?.getReader();
  check(reader, "요청 본문이 필요합니다.");
  const chunks: Uint8Array[] = [];
  let size = 0;
  while (true) {
    const { done, value } = await reader.read();
    if (done) break;
    size += value.byteLength;
    if (size > max) {
      await reader.cancel();
      throw new ApiError(413, tooLarge);
    }
    chunks.push(value);
  }
  return new Response(Buffer.concat(chunks), {
    headers: { "Content-Type": request.headers.get("content-type") ?? "" },
  });
}
