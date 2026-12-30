import { localApi } from "../../../lib/server/http";
import { parseUpload } from "../../../lib/server/input";
import { listVersions, saveVersion } from "../../../lib/server/store";

export async function GET(request: Request) {
  return localApi(request, async () => {
    return Response.json({ versions: await listVersions() });
  });
}

export async function POST(request: Request) {
  return localApi(request, async () => {
    const { version, created } = await saveVersion(await parseUpload(request));
    return Response.json({ version }, { status: created ? 201 : 200 });
  });
}
