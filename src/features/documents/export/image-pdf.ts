// A PDF whose pages are pictures, written band by band so that no page is ever
// held whole: each band of pixels is packed to RGB and deflated as it comes
// (image-pdf.worker.ts runs this off the page's own thread).

export type ImagePage = {
  // The picture, in pixels.
  pixels: { width: number; height: number };
  // The page and the picture's size on it, in points. The picture starts at the
  // page's top left corner.
  paper: { width: number; height: number };
  drawn: { width: number; height: number };
};

type MadePage = ImagePage & { data: Uint8Array };

const encoder = new TextEncoder();
const points = (value: number) => String(Math.round(value * 1000) / 1000);

// The pixels as RGB: the pages are opaque, so their alpha says nothing.
export function rgbOf(rgba: Uint8ClampedArray): Uint8Array<ArrayBuffer> {
  const rgb = new Uint8Array((rgba.length / 4) * 3);
  for (let from = 0, to = 0; from < rgba.length; from += 4) {
    rgb[to++] = rgba[from];
    rgb[to++] = rgba[from + 1];
    rgb[to++] = rgba[from + 2];
  }
  return rgb;
}

export function createImagePdf() {
  const pages: MadePage[] = [];
  let open: { page: ImagePage; writer: WritableStreamDefaultWriter<BufferSource>; data: Promise<ArrayBuffer>; pixels: number } | null = null;

  return {
    startPage(page: ImagePage) {
      const deflate = new CompressionStream("deflate");
      open = { page, writer: deflate.writable.getWriter(), data: new Response(deflate.readable).arrayBuffer(), pixels: 0 };
    },
    // The next rows of the open page, from its top.
    addBand(rgba: Uint8ClampedArray) {
      if (!open) throw new Error("No page is open.");
      open.pixels += rgba.length / 4;
      // The writer keeps the bands in order; a failure shows when the page ends.
      open.writer.write(rgbOf(rgba)).catch(() => undefined);
    },
    async endPage() {
      if (!open) throw new Error("No page is open.");
      const { page, writer, data, pixels } = open;
      open = null;
      if (pixels !== page.pixels.width * page.pixels.height) throw new Error("The page's picture isn't whole.");
      await writer.close();
      pages.push({ ...page, data: new Uint8Array(await data) });
    },
    // The finished file, as the pieces of a Blob.
    file(): Uint8Array<ArrayBuffer>[] {
      const parts: Uint8Array<ArrayBuffer>[] = [];
      const starts: number[] = [];
      let length = 0;
      const add = (part: Uint8Array) => {
        parts.push(part as Uint8Array<ArrayBuffer>);
        length += part.length;
      };
      const text = (value: string) => add(encoder.encode(value));
      const object = (body: () => void) => {
        starts.push(length);
        text(`${starts.length} 0 obj\n`);
        body();
        text("\nendobj\n");
      };
      const stream = (entries: string, data: Uint8Array) => {
        text(`<< ${entries} /Length ${data.length} >>\nstream\n`);
        add(data);
        text("\nendstream");
      };
      // Four bytes over 127 mark the file as binary.
      add(Uint8Array.from([...encoder.encode("%PDF-1.7\n%"), 0xe2, 0xe3, 0xcf, 0xd3, 0x0a]));
      // Objects 1 and 2, then a page, its content and its picture for each page.
      const pageId = (index: number) => 3 + index * 3;
      object(() => text("<< /Type /Catalog /Pages 2 0 R >>"));
      object(() => text(`<< /Type /Pages /Count ${pages.length} /Kids [${pages.map((_, index) => `${pageId(index)} 0 R`).join(" ")}] >>`));
      pages.forEach(({ pixels, paper, drawn, data }, index) => {
        const id = pageId(index);
        object(() => text(`<< /Type /Page /Parent 2 0 R /MediaBox [0 0 ${points(paper.width)} ${points(paper.height)}] /Resources << /XObject << /Page ${id + 2} 0 R >> >> /Contents ${id + 1} 0 R >>`));
        object(() => stream("", encoder.encode(`q ${points(drawn.width)} 0 0 ${points(drawn.height)} 0 ${points(paper.height - drawn.height)} cm /Page Do Q`)));
        object(() => stream(`/Type /XObject /Subtype /Image /Width ${pixels.width} /Height ${pixels.height} /ColorSpace /DeviceRGB /BitsPerComponent 8 /Filter /FlateDecode`, data));
      });
      const table = length;
      text(`xref\n0 ${starts.length + 1}\n0000000000 65535 f \n${starts.map((at) => `${String(at).padStart(10, "0")} 00000 n \n`).join("")}`);
      text(`trailer\n<< /Size ${starts.length + 1} /Root 1 0 R >>\nstartxref\n${table}\n%%EOF\n`);
      return parts;
    },
  };
}
