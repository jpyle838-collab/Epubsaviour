"use strict";

const element = id => document.getElementById(id);
const source = element("source");
const upload = element("file");
const assets = element("assets");
const title = element("title");
const author = element("author");
const paper = element("paper");
const quality = element("quality");
const preview = element("preview");
const download = element("download");
const generate = element("convert");
const cancel = element("cancel");
const sample = element("sample");
const pager = element("pager");
const pageNumber = element("page-number");
const epubType = element("epub-type");
const epubSize = element("epub-size");
const empty = preview.firstElementChild;
const maxSourceSize = 8 * 1024 * 1024;
let revision = 0;
let urls = [];
let pages = [];
let pageUrl = null;
let pageIndex = 0;
let readingFile = false;

function format() {
  return document.querySelector('input[name="format"]:checked').value;
}

function message(text, error = false) {
  const box = element("status");
  box.textContent = text;
  box.classList.toggle("error", error);
}

function releaseUrls() {
  for (const url of urls) URL.revokeObjectURL(url);
  urls = [];
}

function invalidate() {
  revision++;
  download.hidden = true;
  download.removeAttribute("href");
  pager.hidden = true;
  epubType.hidden = true;
  preview.replaceChildren(empty);
  releaseUrls();
  if (pageUrl) URL.revokeObjectURL(pageUrl);
  pageUrl = null;
  pages = [];
  cancel.hidden = true;
  generate.disabled = readingFile;
  element("preview-panel").setAttribute("aria-busy", "false");
}

function updateFormat() {
  const isPdf = format() === "pdf";
  element("paper-setting").hidden = !isPdf;
  element("quality-setting").hidden = !isPdf;
  element("author-setting").hidden = isPdf;
  element("format-chip").textContent = isPdf ? "PDF" : "EPUB";
  generate.firstChild.textContent = isPdf ? "Generate PDF preview " : "Generate EPUB preview ";
  element("preview-description").textContent = "See your document before downloading.";
}

function refresh() {
  const hadPreview = !download.hidden;
  invalidate();
  updateFormat();
  message(hadPreview ? "The source or settings changed. Generate a new preview." : "");
}

function retain(blob) {
  const url = URL.createObjectURL(blob);
  urls.push(url);
  return url;
}

function saveName(value) {
  const titlePart = value.replace(/[<>:"/\\|?*\u0000-\u001f]/g, "-").replace(/[. ]+$/g, "").trim();
  const basename = Array.from(titlePart).slice(0, 80).join("");
  return basename && !/^(?:con|prn|aux|nul|com[1-9]|lpt[1-9])(?:\.|$)/i.test(basename) ? basename : "document";
}

async function chooseFile(file) {
  if (!file) return;
  if (!/\.html?$/i.test(file.name) && file.type !== "text/html") {
    message("Choose an HTML file ending in .html or .htm.", true);
    return;
  }
  if (file.size > maxSourceSize) {
    message("The HTML file must be 8 MB or smaller.", true);
    return;
  }
  readingFile = true;
  source.readOnly = true;
  sample.disabled = true;
  invalidate();
  message("Reading the HTML file…");
  try {
    source.value = await file.text();
    element("file-label").textContent = file.name;
    message("HTML loaded. Choose a format and generate a preview.");
  } catch {
    message("The file could not be opened. Try pasting the HTML instead.", true);
  } finally {
    readingFile = false;
    source.readOnly = false;
    sample.disabled = false;
    generate.disabled = false;
    upload.value = "";
  }
}

function showPage() {
  const image = document.createElement("img");
  image.className = "pdf-page";
  const previousUrl = pageUrl;
  pageUrl = URL.createObjectURL(pages[pageIndex].image);
  image.src = pageUrl;
  image.alt = "PDF preview, page " + (pageIndex + 1) + " of " + pages.length;
  preview.replaceChildren(image);
  if (previousUrl) URL.revokeObjectURL(previousUrl);
  preview.scrollTop = 0;
  pageNumber.value = pageIndex + 1;
  pageNumber.max = pages.length;
  element("page-count").textContent = (pageIndex + 1) + " / " + pages.length;
  element("prev").disabled = pageIndex === 0;
  element("next").disabled = pageIndex === pages.length - 1;
}

function showEbook(book, images) {
  const ebook = book.content;
  ebook.className = "ebook";
  ebook.lang = book.lang;
  ebook.dir = "auto";
  for (const image of ebook.querySelectorAll("img")) {
    image.src = images.get(image.getAttribute("src"));
  }
  preview.replaceChildren(ebook);
  preview.scrollTop = 0;
  epubType.hidden = false;
}

epubSize.addEventListener("change", () => {
  preview.dataset.textSize = epubSize.value;
});

for (const input of [source, title, author]) input.addEventListener("input", refresh);
for (const input of [assets, paper, quality, ...document.querySelectorAll('input[name="format"]')]) {
  input.addEventListener("change", refresh);
}
upload.addEventListener("change", () => { if (!readingFile) chooseFile(upload.files[0]); });
const drop = element("drop");
drop.addEventListener("dragover", event => {
  event.preventDefault();
  drop.classList.add("dragging");
});
drop.addEventListener("dragleave", () => drop.classList.remove("dragging"));
drop.addEventListener("drop", event => {
  event.preventDefault();
  drop.classList.remove("dragging");
  if (!readingFile) chooseFile(event.dataTransfer.files[0]);
});

sample.addEventListener("click", () => {
  source.value = `<!doctype html>
<html lang="en">
<head><meta charset="utf-8"><title>A Field Guide to the Night Sky</title></head>
<body>
  <h1>A Field Guide to the Night Sky</h1>
  <p>On a clear evening, give your eyes time to adjust. The longer you look, the more detail you will see.</p>
  <h2>What to look for</h2>
  <ul>
    <li><strong>The Moon.</strong> Look along the line between its light and dark sides for shadows cast by craters.</li>
    <li><strong>Planets.</strong> Check a sky chart to see which planets are visible from your location.</li>
    <li><strong>Constellations.</strong> Pick one familiar pattern and use it to find its neighbours.</li>
  </ul>
  <h2>Keep an observation log</h2>
  <p>Record the date, time, location and sky conditions. Add a sketch showing where you saw each object.</p>
</body>
</html>`;
  assets.value = "";
  title.value = "";
  author.value = "";
  element("file-label").textContent = "or drop it here · up to 8 MB";
  refresh();
  message("Sample loaded. Generate a preview to try it.");
});

element("prev").addEventListener("click", () => { if (pageIndex > 0) { pageIndex--; showPage(); } });
element("next").addEventListener("click", () => { if (pageIndex < pages.length - 1) { pageIndex++; showPage(); } });
pager.addEventListener("submit", event => {
  event.preventDefault();
  const number = pageNumber.valueAsNumber;
  if (Number.isInteger(number) && number >= 1 && number <= pages.length) {
    pageIndex = number - 1;
    showPage();
  }
});

cancel.addEventListener("click", () => {
  invalidate();
  message("Conversion cancelled.");
  generate.focus();
});

generate.addEventListener("click", async () => {
  invalidate();
  updateFormat();
  if (!source.value.trim()) {
    message("Choose an HTML file or paste some HTML first.", true);
    source.focus();
    return;
  }
  if (new Blob([source.value]).size > maxSourceSize) {
    message("The pasted HTML must be 8 MB or smaller.", true);
    return;
  }
  const version = revision;
  const currentFormat = format();
  const check = () => {
    if (version !== revision) throw new Error("The document changed during conversion.");
  };
  generate.disabled = true;
  cancel.hidden = false;
  element("preview-panel").setAttribute("aria-busy", "true");
  message("Generating " + currentFormat.toUpperCase() + "…");

  try {
    // Let the status update paint before parsing or laying out a large document.
    await new Promise(resolve => setTimeout(resolve, 0));
    check();
    const images = await Folio.readImages(assets.files);
    check();
    const book = await Folio.clean(source.value, images, title.value, check);
    check();
    const imageUrls = new Map(book.images.map(image => [image.path, retain(new Blob([image.bytes], { type: image.mime }))]));
    let output;
    if (currentFormat === "pdf") {
      const result = await Folio.pdf(book, {
        paper: paper.value,
        compact: quality.value === "compact",
        images: imageUrls,
        check,
        onPage(count) {
          if (count === 1 || count % 10 === 0) {
            message("Rendering PDF · " + count + (count === 1 ? " page completed…" : " pages completed…"));
          }
        }
      });
      check();
      releaseUrls();
      output = result.file;
      pages = result.pages;
      pageIndex = 0;
      showPage();
      pager.hidden = pages.length < 2;
      element("preview-description").textContent = pages.length + (pages.length === 1 ? " page" : " pages") +
        " · " + (paper.value === "letter" ? "US Letter" : "A4");
    } else {
      for (const url of imageUrls.values()) {
        await Folio.decodeImage(url);
        check();
      }
      output = Folio.epub(book, author.value);
      showEbook(book, imageUrls);
      element("preview-description").textContent = "Your reading app controls the font and text size.";
    }
    download.href = retain(output);
    download.download = saveName(book.title) + "." + currentFormat;
    download.firstChild.textContent = "Download " + currentFormat.toUpperCase() + " ";
    download.hidden = false;
    const skipped = book.omittedImages ? " Images skipped: " + book.omittedImages + ". Attach local PNG, JPEG or GIF files to include them." : "";
    message(currentFormat.toUpperCase() + " ready to download." + skipped);
  } catch (error) {
    if (version === revision) {
      invalidate();
      message(error.message || "Conversion failed. Try a smaller document.", true);
    }
  } finally {
    if (version === revision) {
      generate.disabled = false;
      cancel.hidden = true;
      element("preview-panel").setAttribute("aria-busy", "false");
    }
  }
});
