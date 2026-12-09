import { issueSignedToken } from "@vercel/blob";
import { handleUploadPresigned, type HandleUploadPresignedBody } from "@vercel/blob/client";
import type { NextRequest } from "next/server";
import { fromOwner } from "@/lib/owner";
import { isFilePath } from "@/lib/universe/model";
import { ALLOWED_TYPES, saveFile, storage } from "@/lib/universe/store";

// Uploads for the universe.
// With the private store: hands the page a short-lived signed address to upload straight to it,
// good for that one file name only, which skips Vercel's 4.5 MB limit on what a page can send.
// Without it (npm run dev, no key yet): the file comes here and is saved in .universe/.

const MAX = 300 * 1024 * 1024;
const noStore = { "Cache-Control": "private, no-store" };

export async function POST(req: NextRequest) {
  if (!(await fromOwner(req))) return Response.json({ error: "Not found" }, { status: 404, headers: noStore });

  if (storage === "blob") {
    try {
      const body = (await req.json()) as HandleUploadPresignedBody;
      const answer = await handleUploadPresigned({
        body,
        request: req,
        // only checks "upload finished" calls, which this page never asks for
        webhookPublicKey: process.env.BLOB_WEBHOOK_PUBLIC_KEY ?? "unused",
        getSignedToken: async (pathname) => {
          if (!isFilePath(pathname)) throw new Error("Bad file name");
          // valid for an hour (the default), for this one name, for uploading only
          const token = await issueSignedToken({ pathname, operations: ["put"], allowedContentTypes: ALLOWED_TYPES, maximumSizeInBytes: MAX });
          return { token, urlOptions: { addRandomSuffix: false, allowOverwrite: true } };
        },
      });
      return Response.json(answer, { headers: noStore });
    } catch (e) {
      return Response.json({ error: e instanceof Error ? e.message : "Upload refused" }, { status: 400, headers: noStore });
    }
  }

  if (storage === "local") {
    const form = await req.formData().catch(() => null);
    const file = form?.get("file");
    const pathname = form?.get("pathname");
    if (!(file instanceof File) || typeof pathname !== "string" || !isFilePath(pathname) || !ALLOWED_TYPES.includes(file.type)) {
      return Response.json({ error: "Upload refused" }, { status: 400, headers: noStore });
    }
    await saveFile(pathname, new Uint8Array(await file.arrayBuffer()), file.type);
    return Response.json({ pathname }, { headers: noStore });
  }

  return Response.json({ error: "storage" }, { status: 503, headers: noStore });
}
