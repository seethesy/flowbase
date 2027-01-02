import type { AttachmentVariant } from "../../../../worker/db/schema";
import { madeUpId, type Samples } from "../stand-in-db";

const variants = (index: number): AttachmentVariant[] => (["thumb", "display", "original"] as const)
  .map((name) => ({ name, key: `made-up/${index}/${name}`, contentType: "image/jpeg", size: 1000 }));

export default {
  values: {
    "attachments.variants": variants,
    "variants": variants,
    "attachments.record_type": () => "event",
    "attachments.group": () => "",
  },
  routes: {
    "/api/attachments": { queries: [`recordType=event&recordId=${madeUpId(0)}`] },
    "/api/attachments/:id": { values: { "attachments.status": () => "ready" } },
    "/api/attachments/covers": { queries: [`recordType=inventory_item&ids=${madeUpId(0)},${madeUpId(1)}`] },
    "/api/attachments/names": { queries: [`recordType=event&recordId=${madeUpId(0)}`] },
    "/api/documents": { queries: ["", "docType=menu", "docType=beo", "search=wedding&updated=90"] },
    "/api/photos": { queries: ["area=kitchen", "area=inventory", "area=bar"] },
    "/api/photos/:id/markup": { values: { "attachments.status": () => "ready", "attachments.record_type": () => "document", "attachments.group": () => "inventory" } },
    "/api/content/albums/:id": { params: { id: `event:${madeUpId(0)}` } },
    "/api/content/items": { queries: ["album=general", `album=event:${madeUpId(0)}`, `album=folder:${madeUpId(0)}`] },
  },
} satisfies Samples;
