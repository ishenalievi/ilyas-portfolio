// The visual universe: a private 3D net of the concepts, campaigns, typefaces, designers
// and aesthetics Ilyas likes. Never linked from the site; proxy.ts shows everyone but the
// owner "page not found". Its data lives in a private Vercel Blob store (lib/universe/store.ts).

import { UniverseApp } from "@/components/universe/UniverseApp";

export default function UniversePage() {
  return <UniverseApp />;
}
