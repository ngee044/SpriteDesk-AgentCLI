import { localApi } from "../../../../../lib/server/http";
import { parseReview } from "../../../../../lib/server/input";
import { reviewVersion } from "../../../../../lib/server/store";

export async function POST(request: Request, { params }: { params: Promise<{ id: string }> }) {
  return localApi(request, async () => {
    const { id } = await params;
    const version = await reviewVersion(id, await parseReview(request));
    return Response.json({ version });
  });
}
