"use strict";

const Folio = (() => {
  const encoder = new TextEncoder();
  const asBytes = value => typeof value === "string" ? encoder.encode(value) : value;
  const xmlText = value => String(value).replace(/[^\u0009\u000a\u000d\u0020-\ud7ff\ue000-\ufffd\u{10000}-\u{10ffff}]/gu, "");
  const xml = value => xmlText(value).replace(/[&<>"']/g, char => ({
    "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&apos;"
  })[char]);

  const allowed = new Set("h1 h2 h3 h4 h5 h6 p div section article main header footer aside span strong b em i u s del ins small mark sub sup code kbd samp pre blockquote q ul ol li dl dt dd hr br figure figcaption img table caption thead tbody tfoot tr th td a abbr".split(" "));
  const discard = new Set("head title script style noscript iframe frame frameset object embed applet template svg math canvas audio video source track picture-input input textarea select button option datalist".split(" "));
  const maxAssetSize = 8 * 1024 * 1024;

  function imageType(bytes) {
    if (bytes[0] === 137 && bytes[1] === 80 && bytes[2] === 78 && bytes[3] === 71 &&
        bytes[4] === 13 && bytes[5] === 10 && bytes[6] === 26 && bytes[7] === 10) return "png";
    if (bytes[0] === 255 && bytes[1] === 216 && bytes[2] === 255) return "jpeg";
    if (bytes[0] === 71 && bytes[1] === 73 && bytes[2] === 70 && bytes[3] === 56 &&
        (bytes[4] === 55 || bytes[4] === 57) && bytes[5] === 97) return "gif";
    return "";
  }

  function dataImage(raw) {
    const match = /^data:image\/(png|jpeg|gif);base64,([a-z\d+/=\s]+)$/i.exec(raw);
    if (!match || match[2].length > maxAssetSize * 1.4) return null;
    const encoded = match[2].replace(/\s/g, "");
    try {
      return Uint8Array.from(atob(encoded), character => character.charCodeAt(0));
    } catch {
      return null;
    }
  }

  function basename(raw) {
    let path = raw.split(/[?#]/, 1)[0].split(/[\\/]/).pop();
    try { path = decodeURIComponent(path); } catch { /* Use the original name. */ }
    return path.toLowerCase();
  }

  async function readImages(files) {
    const images = new Map();
    let size = 0;
    for (const file of files) {
      size += file.size;
      if (file.size > maxAssetSize || size > 20 * 1024 * 1024) {
        throw new Error("Local images can be up to 8 MB each and 20 MB in total.");
      }
      const bytes = new Uint8Array(await file.arrayBuffer());
      if (!imageType(bytes)) throw new Error("Choose a valid PNG, JPEG or GIF image.");
      const name = basename(file.name);
      if (images.has(name)) throw new Error("Attached images must have different filenames.");
      images.set(name, bytes);
    }
    return images;
  }

  async function clean(source, files, titleOverride, check) {
    // Template contents stay inert. Only newly built elements enter the document.
    const template = document.createElement("template");
    template.innerHTML = source;
    const input = template.content;
    const title = (xmlText(titleOverride.trim() || input.querySelector("title")?.textContent.trim() ||
      input.querySelector("h1")?.textContent.trim() || "Untitled document").trim() || "Untitled document").slice(0, 160);
    const inertDocument = input.ownerDocument;
    const content = inertDocument.createElement("article");
    const outputImages = [];
    const imagePaths = new Map();
    const headings = [];
    let omittedImages = 0;
    function copyNode(node, target) {
      if (node.nodeType === 3) {
        target.append(inertDocument.createTextNode(xmlText(node.data)));
        return;
      }
      if (node.nodeType !== 1 || node.namespaceURI !== "http://www.w3.org/1999/xhtml") return;
      const tag = node.localName;
      if (discard.has(tag)) return;
      const safe = allowed.has(tag) ? inertDocument.createElement(tag) : target;
      if (tag === "img") {
        const raw = (node.getAttribute("src") || "").trim();
        const alt = xmlText(node.getAttribute("alt") || "");
        const relative = raw && !/^(?:[a-z][a-z\d+.-]*:|[/\\])/i.test(raw);
        const local = relative && files.get(basename(raw));
        const key = local || raw;
        let image = imagePaths.get(key);
        if (!image) {
          const bytes = local || dataImage(raw);
          const type = bytes && imageType(bytes);
          if (!type || outputImages.length >= 80 || bytes.length > maxAssetSize) {
            omittedImages++;
            if (alt) target.append(inertDocument.createTextNode(alt));
            return;
          }
          image = { path: "images/image-" + (outputImages.length + 1) + "." + type, mime: "image/" + type, bytes };
          imagePaths.set(key, image);
          outputImages.push(image);
        }
        safe.setAttribute("src", image.path);
        safe.setAttribute("alt", alt);
      }
      if (tag === "td" || tag === "th") {
        for (const attr of ["colspan", "rowspan"]) {
          const value = node.getAttribute(attr);
          if (value && /^[1-9]\d?$/.test(value)) safe.setAttribute(attr, value);
        }
      }
      if (tag === "ol" && /^-?\d{1,6}$/.test(node.getAttribute("start") || "")) {
        safe.setAttribute("start", node.getAttribute("start"));
      }
      if (safe !== target) target.append(safe);
      return safe;
    }

    // Keep one frame per level, so deeply nested source does not use the JS call stack.
    const stack = [{ next: input.firstChild, target: content, heading: false }];
    let visited = 0;
    while (stack.length) {
      const frame = stack[stack.length - 1];
      if (!frame.next) {
        if (frame.heading) {
          const text = frame.target.textContent.trim();
          if (text) {
            frame.target.id = "section-" + (headings.length + 1);
            headings.push({ id: frame.target.id, text: text.slice(0, 120) });
          }
        }
        stack.pop();
        continue;
      }
      const node = frame.next;
      frame.next = node.nextSibling;
      if (++visited % 4096 === 0) {
        await new Promise(resolve => setTimeout(resolve, 0));
        check();
      }
      const target = copyNode(node, frame.target);
      if (target && node.firstChild) {
        stack.push({ next: node.firstChild, target, heading: /^h[1-6]$/.test(node.localName) });
      }
    }
    if (!content.textContent.trim() && !outputImages.length) throw new Error("Add HTML with text or an embedded image first.");
    const foundLang = source.match(/<html\s[^>]*?\blang\s*=\s*["']?([a-z]{2,8}(?:-[a-z\d]{1,8})*)/i)?.[1];
    return { content, title, images: outputImages, headings, omittedImages, lang: foundLang || "en" };
  }

  const crcTable = Uint32Array.from({ length: 256 }, (_, index) => {
    let value = index;
    for (let bit = 0; bit < 8; bit++) value = (value >>> 1) ^ (value & 1 ? 0xedb88320 : 0);
    return value >>> 0;
  });

  function zip(entries) {
    const parts = [];
    const directory = [];
    let offset = 0;
    let directoryLength = 0;
    const header = (length, fields) => {
      const bytes = new Uint8Array(length);
      const view = new DataView(bytes.buffer);
      for (const [at, size, value] of fields) {
        if (size === 2) view.setUint16(at, value, true);
        else view.setUint32(at, value, true);
      }
      return bytes;
    };
    for (const [path, value] of entries) {
      const name = encoder.encode(path);
      const data = asBytes(value);
      let checksum = 0xffffffff;
      for (const byte of data) checksum = (checksum >>> 8) ^ crcTable[(checksum ^ byte) & 255];
      const crc = (checksum ^ 0xffffffff) >>> 0;
      const local = header(30, [[0,4,0x04034b50],[4,2,10],[12,2,33],[14,4,crc],
        [18,4,data.length],[22,4,data.length],[26,2,name.length]]);
      const central = header(46, [[0,4,0x02014b50],[4,2,20],[6,2,10],[14,2,33],[16,4,crc],
        [20,4,data.length],[24,4,data.length],[28,2,name.length],[42,4,offset]]);
      parts.push(local, name, data);
      directory.push(central, name);
      offset += local.length + name.length + data.length;
      directoryLength += central.length + name.length;
    }
    const end = header(22, [[0,4,0x06054b50],[8,2,entries.length],[10,2,entries.length],
      [12,4,directoryLength],[16,4,offset]]);
    return new Blob([...parts, ...directory, end], { type: "application/epub+zip" });
  }

  function uid() {
    const bytes = crypto.getRandomValues(new Uint8Array(16));
    bytes[6] = (bytes[6] & 15) | 64;
    bytes[8] = (bytes[8] & 63) | 128;
    const hex = Array.from(bytes, byte => byte.toString(16).padStart(2, "0")).join("");
    return "urn:uuid:" + hex.replace(/^(........)(....)(....)(....)/, "$1-$2-$3-$4-");
  }

  // The reading app supplies the base font, size, and line spacing.
  const ebookStyles = [
    "body { overflow-wrap: break-word; overflow-wrap: anywhere; }",
    "img { max-width: 100%; height: auto; }",
    "pre { white-space: pre-wrap; }",
    "pre, code, kbd, samp { font-size: 1em; }",
    "blockquote { margin-inline: 0; padding-inline-start: 1em; border-inline-start: 2px solid #96aa9b; }",
    "table { border-collapse: collapse; width: 100%; }",
    "td, th { border: 1px solid #aaa; padding: .3em; }"
  ].join("\n");

  function epub(book, author) {
    const lang = xml(book.lang);
    const title = xml(book.title);
    const chapter = new XMLSerializer().serializeToString(book.content);
    const xhtml = (body, extra = "") => '<?xml version="1.0" encoding="UTF-8"?>\n' +
      '<html xmlns="http://www.w3.org/1999/xhtml" xmlns:epub="http://www.idpf.org/2007/ops" lang="' + lang +
      '" xml:lang="' + lang + '"><head><title>' + title + '</title>' + extra + '</head><body>' + body + '</body></html>';
    const toc = book.headings.length ? book.headings : [{ id: "", text: book.title }];
    const modified = new Date().toISOString().replace(/\.\d+Z$/, "Z");
    const manifestImages = book.images.map((image, index) =>
      '<item id="image-' + index + '" href="' + image.path + '" media-type="' + image.mime + '"/>').join("");
    const entries = [
      ["mimetype", "application/epub+zip"],
      ["META-INF/container.xml", '<?xml version="1.0"?><container version="1.0" xmlns="urn:oasis:names:tc:opendocument:xmlns:container"><rootfiles><rootfile full-path="EPUB/package.opf" media-type="application/oebps-package+xml"/></rootfiles></container>'],
      ["EPUB/package.opf", '<?xml version="1.0" encoding="UTF-8"?><package xmlns="http://www.idpf.org/2007/opf" version="3.0" unique-identifier="book-id" xml:lang="' + lang +
        '"><metadata xmlns:dc="http://purl.org/dc/elements/1.1/"><dc:identifier id="book-id">' + uid() + '</dc:identifier><dc:title>' + title +
        '</dc:title><dc:language>' + lang + '</dc:language>' + (author.trim() ? '<dc:creator>' + xml(author.trim()) + '</dc:creator>' : '') +
        '<meta property="dcterms:modified">' + modified + '</meta></metadata><manifest>' +
        '<item id="nav" href="nav.xhtml" properties="nav" media-type="application/xhtml+xml"/>' +
        '<item id="book" href="book.xhtml" media-type="application/xhtml+xml"/>' +
        '<item id="styles" href="book.css" media-type="text/css"/>' + manifestImages + '</manifest><spine><itemref idref="book"/></spine></package>'],
      ["EPUB/nav.xhtml", xhtml('<nav epub:type="toc" id="toc"><h1>Contents</h1><ol>' + toc.map(item =>
        '<li><a href="book.xhtml' + (item.id ? '#' + item.id : '') + '">' + xml(item.text) + '</a></li>').join("") + '</ol></nav>')],
      ["EPUB/book.xhtml", xhtml(chapter, '<link rel="stylesheet" type="text/css" href="book.css"/>')],
      ["EPUB/book.css", ebookStyles],
      ...book.images.map(image => ["EPUB/" + image.path, image.bytes])
    ];
    return zip(entries);
  }

  async function decodeImage(url) {
    const image = new Image();
    image.src = url;
    try {
      await image.decode();
    } catch {
      throw new Error("An image could not be decoded. Replace it with a valid PNG, JPEG or GIF.");
    }
    if (image.naturalWidth * image.naturalHeight > 24000000) {
      throw new Error("An image is too large to render. Resize it to fewer than 24 megapixels.");
    }
    return image;
  }

  function* blocks(root) {
    const wrappers = new Set(["article","section","main","div","aside","header","footer","figure","dl"]);
    const textBlock = /^(h[1-6]|p|pre|blockquote|figcaption|dt|dd)$/;
    function* walk(parent, indent = 0) {
      let buffer = "";
      for (const node of parent.childNodes) {
        if (node.nodeType === 3) {
          buffer += node.data;
          continue;
        }
        const tag = node.localName;
        if (tag === "br") {
          buffer += "\n";
          continue;
        }
        const nested = wrappers.has(tag) || (tag !== "img" && tag !== "table" && node.querySelector("img"));
        if (!nested && !textBlock.test(tag) && !["img", "hr", "ol", "ul", "table"].includes(tag)) {
          buffer += node.textContent;
          continue;
        }
        if (buffer.trim()) yield { type: "p", text: buffer.trim(), indent };
        buffer = "";
        if (tag === "img") {
          yield { type: "img", path: node.getAttribute("src"), alt: node.alt, indent };
        } else if (tag === "hr") {
          yield { type: "hr", indent };
        } else if (tag === "ol" || tag === "ul") {
          let number = node.hasAttribute("start") ? Number(node.getAttribute("start")) : 1;
          for (const item of node.children) {
            if (item.localName !== "li") continue;
            const text = tag === "ol" ? (number++) + "." : "•";
            let first = true;
            for (const block of walk(item, Math.min(indent + 20, 100))) {
              if (first) yield { type: "marker", text, indent };
              first = false;
              yield block;
            }
          }
        } else if (tag === "table") {
          const caption = node.querySelector(":scope > caption");
          if (caption?.textContent.trim()) yield { type: "figcaption", text: caption.textContent.trim(), indent };
          for (const row of node.rows) {
            const cells = Array.from(row.cells, cell => ({ text: cell.textContent.trim(), heading: cell.localName === "th", span: cell.colSpan }));
            if (cells.length) yield { type: "row", cells, indent };
          }
        } else if (nested) {
          yield* walk(node, indent);
        } else {
          const value = tag === "pre" ? node.textContent : Array.from(node.childNodes, child =>
            child.localName === "br" ? "\n" : child.textContent).join("").trim();
          if (value.trim()) yield { type: tag, text: value, indent };
        }
      }
      if (buffer.trim()) yield { type: "p", text: buffer.trim(), indent };
    }
    yield* walk(root);
  }

  function canvasPdf(pages, width, height) {
    const parts = [];
    const offsets = [0];
    let position = 0;
    const add = chunk => {
      parts.push(chunk);
      position += typeof chunk === "string" ? encoder.encode(chunk).length : chunk.size;
    };
    const object = (id, info, stream) => {
      offsets[id] = position;
      add(id + " 0 obj\n" + info);
      if (stream) {
        add("\nstream\n");
        add(stream);
        add("\nendstream");
      }
      add("\nendobj\n");
    };
    add("%PDF-1.4\n%âãÏÓ\n");
    object(1, "<< /Type /Catalog /Pages 2 0 R >>");
    object(2, "<< /Type /Pages /Count " + pages.length + " /Kids [" +
      pages.map((_, index) => (index * 3 + 3) + " 0 R").join(" ") + "] >>");
    pages.forEach((page, index) => {
      const id = index * 3 + 3;
      object(id, "<< /Type /Page /Parent 2 0 R /MediaBox [0 0 " + width + " " + height +
        "] /Resources << /XObject << /DocumentPage " + (id + 1) + " 0 R >> >> /Contents " + (id + 2) + " 0 R >>");
      object(id + 1, "<< /Type /XObject /Subtype /Image /Width " + page.width + " /Height " + page.height +
        " /ColorSpace /DeviceRGB /BitsPerComponent 8 /Filter /DCTDecode /Length " + page.image.size + " >>", page.image);
      const drawing = "q\n" + width + " 0 0 " + height + " 0 0 cm\n/DocumentPage Do\nQ";
      object(id + 2, "<< /Length " + drawing.length + " >>", drawing);
    });
    const crossRef = position;
    add("xref\n0 " + offsets.length + "\n0000000000 65535 f \n" + offsets.slice(1)
      .map(offset => String(offset).padStart(10, "0") + " 00000 n \n").join("") +
      "trailer\n<< /Size " + offsets.length + " /Root 1 0 R >>\nstartxref\n" + crossRef + "\n%%EOF\n");
    return new Blob(parts, { type: "application/pdf" });
  }

  async function pdf(book, { paper, compact, images, check, onPage }) {
    const [width, height] = paper === "letter" ? [612, 792] : [595, 842];
    const scale = compact ? 1.5 : 2;
    const quality = compact ? 0.82 : 0.92;
    const margin = 48, bottom = height - margin;
    const pages = [];
    const canvas = document.createElement("canvas");
    canvas.width = Math.round(width * scale);
    canvas.height = Math.round(height * scale);
    const ctx = canvas.getContext("2d", { alpha: false });
    if (!ctx) throw new Error("The browser could not start the PDF renderer.");
    ctx.scale(canvas.width / width, canvas.height / height);
    let y = margin;

    function blankPage() {
      ctx.fillStyle = "#fff";
      ctx.fillRect(0, 0, width, height);
      ctx.textBaseline = "top";
      ctx.textAlign = "left";
      y = margin;
    }

    async function finishPage() {
      check();
      ctx.font = "9px sans-serif";
      ctx.fillStyle = "#526158";
      ctx.textAlign = "right";
      ctx.fillText(String(pages.length + 1), width - margin, height - 30);
      const image = await new Promise(resolve => canvas.toBlob(resolve, "image/jpeg", quality));
      check();
      if (!image) throw new Error("The browser could not render a PDF page.");
      pages.push({ width: canvas.width, height: canvas.height, image });
      onPage(pages.length);
      blankPage();
    }

    function wrap(text, available, preserve = false) {
      const lines = [];
      for (const paragraph of text.split("\n")) {
        let line = "";
        const content = preserve ? paragraph.replace(/\t/g, "    ") : paragraph.trim().replace(/\s+/g, " ");
        for (const word of content.split(/( +)/)) {
          const candidate = line + word;
          if (ctx.measureText(candidate).width <= available) {
            line = candidate;
            continue;
          }
          if (line.trim() || (preserve && line)) lines.push(preserve ? line : line.trimEnd());
          line = preserve ? word : word.trimStart();
          if (ctx.measureText(line).width <= available) continue;
          let fragment = "";
          for (const char of line) {
            if (fragment && ctx.measureText(fragment + char).width > available) {
              lines.push(fragment);
              fragment = "";
            }
            fragment += char;
          }
          line = fragment;
        }
        lines.push(preserve ? line : line.trimEnd());
      }
      return lines;
    }

    const fonts = { h1: 29, h2: 23, h3: 19, h4: 16, h5: 14, h6: 13 };
    blankPage();
    try {
      let marker = null;
      for (const block of blocks(book.content)) {
        check();
        const x = margin + block.indent;
        const available = width - margin - x;
        if (block.type === "marker") {
          marker = block;
          continue;
        }
        if (block.type === "img") {
          const image = await decodeImage(images.get(block.path));
          check();
          const ratio = Math.min(available / image.naturalWidth, (bottom - margin - 12) / image.naturalHeight, 1);
          const size = image.naturalHeight * ratio;
          if (y + size > bottom) await finishPage();
          ctx.drawImage(image, x, y, image.naturalWidth * ratio, size);
          y += size + 9;
        } else if (block.type === "hr") {
          if (y + 11 > bottom) await finishPage();
          ctx.fillStyle = "#bbc6bd";
          ctx.fillRect(x, y + 4, available, 1);
          y += 11;
        } else if (block.type === "row") {
          const total = block.cells.reduce((sum, cell) => sum + cell.span, 0);
          const rows = block.cells.map(cell => {
            const cellWidth = available * cell.span / total;
            const font = (cell.heading ? "bold " : "") + "10px sans-serif";
            ctx.font = font;
            return { cellWidth, font, lines: wrap(cell.text, Math.max(7, cellWidth - 10)), heading: cell.heading };
          });
          const count = Math.max(...rows.map(cell => cell.lines.length));
          if (count * 16 + 2 <= bottom - margin && y + count * 16 + 2 > bottom) await finishPage();
          for (let line = 0; line < count; line++) {
            if (y + 16 > bottom) await finishPage();
            let offset = x;
            for (const cell of rows) {
              ctx.fillStyle = cell.heading ? "#e8efe9" : "#fff";
              ctx.fillRect(offset, y, cell.cellWidth, 16);
              ctx.strokeStyle = "#bbc6bd";
              ctx.strokeRect(offset, y, cell.cellWidth, 16);
              ctx.fillStyle = "#222b24";
              ctx.font = cell.font;
              if (cell.lines[line]) ctx.fillText(cell.lines[line], offset + 4, y + 2, Math.max(1, cell.cellWidth - 8));
              offset += cell.cellWidth;
            }
            y += 16;
          }
          y += 2;
        } else {
          const size = fonts[block.type] || (block.type === "pre" ? 10 : 12);
          const lineHeight = size * 1.41;
          const font = (fonts[block.type] || block.type === "dt" ? "bold " : block.type === "figcaption" || block.type === "blockquote" ? "italic " : "") +
            size + "px " + (block.type === "pre" ? "monospace" : "Georgia, serif");
          ctx.font = font;
          const lines = wrap(block.text, available, block.type === "pre");
          if (fonts[block.type] && y + lineHeight * Math.min(lines.length + 1, 4) > bottom) await finishPage();
          for (const line of lines) {
            if (y + lineHeight > bottom) await finishPage();
            ctx.fillStyle = "#222b24";
            if (marker) {
              ctx.font = "10px sans-serif";
              ctx.fillText(marker.text, margin + marker.indent, y + 2);
              marker = null;
            }
            ctx.font = font;
            ctx.fillText(line, x, y);
            y += lineHeight;
          }
          y += fonts[block.type] ? 8 : 6;
        }
        marker = null;
      }
      if (y > margin || !pages.length) await finishPage();
      return { pages, file: canvasPdf(pages, width, height) };
    } finally {
      canvas.width = 1;
      canvas.height = 1;
    }
  }

  return { readImages, clean, epub, decodeImage, pdf };
})();
