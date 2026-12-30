import { localApi } from "../../../../../lib/server/http";
import { readPng } from "../../../../../lib/server/store";

export async function GET(request: Request, { params }: { params: Promise<{ id: string }> }) {
  return localApi(request, async () => {
    const { id } = await params;
    const { bytes, version } = await readPng(id);
    const headers = new Headers({
      "Content-Type": "image/png",
      "Content-Length": String(bytes.byteLength),
      "ETag": `"${version.sha256}"`,
    });
    if (new URL(request.url).searchParams.get("download") === "1") {
      headers.set("Content-Disposition", `attachment; filename="sprite-${version.id}-v${version.version}.png"`);
    }
    return new Response(bytes, { headers });
  });
}
