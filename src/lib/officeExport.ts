/**
 * PowerPoint (.pptx) and Word (.docx) files written by hand (Office Open XML in a ZIP).
 *   - PowerPoint: one slide per graph or layout page, with its title; the picture is a high-resolution PNG
 *     that also carries the vector SVG (PowerPoint 2016 and later show the SVG, older versions the PNG).
 *   - Word: each graph as a picture with a numbered caption; analysis results as real Word tables.
 * The builders are pure (bytes in, bytes out); rendering the pictures is done by the caller.
 */
import type { ResultSection } from "./analyses";
import { xmlEscape as x, zip, type ZipEntry } from "./zip";

const EMU_PER_PT = 12700;

export interface OfficePicture {
  title: string;
  png: Uint8Array;
  /** Vector version of the picture (PowerPoint only). */
  svg?: string;
  /** Size of the picture in points. */
  wPt: number;
  hPt: number;
}

const XML = '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>\n';
const NS_A = "http://schemas.openxmlformats.org/drawingml/2006/main";
const NS_R = "http://schemas.openxmlformats.org/officeDocument/2006/relationships";
const NS_P = "http://schemas.openxmlformats.org/presentationml/2006/main";
const REL = "http://schemas.openxmlformats.org/officeDocument/2006/relationships";
const SVG_EXT = "{96DAC541-7B7A-43D3-8B79-37D633B846F1}";

function rels(list: Array<{ id: string; type: string; target: string }>): string {
  return `${XML}<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">${list.map((r) => `<Relationship Id="${r.id}" Type="${REL}/${r.type}" Target="${x(r.target)}"/>`).join("")}</Relationships>`;
}

/** Fit a w × h picture into a box, keeping its proportions (never enlarging past `maxScale`). */
export function fitBox(w: number, h: number, boxW: number, boxH: number, maxScale = Infinity): { w: number; h: number } {
  const s = Math.min(boxW / w, boxH / h, maxScale);
  return { w: w * s, h: h * s };
}

const THEME = `${XML}<a:theme xmlns:a="${NS_A}" name="Finch"><a:themeElements><a:clrScheme name="Finch"><a:dk1><a:srgbClr val="000000"/></a:dk1><a:lt1><a:srgbClr val="FFFFFF"/></a:lt1><a:dk2><a:srgbClr val="1D3557"/></a:dk2><a:lt2><a:srgbClr val="EEF2F7"/></a:lt2><a:accent1><a:srgbClr val="2F6FBD"/></a:accent1><a:accent2><a:srgbClr val="E07B39"/></a:accent2><a:accent3><a:srgbClr val="4CAF50"/></a:accent3><a:accent4><a:srgbClr val="8E5EA2"/></a:accent4><a:accent5><a:srgbClr val="C62828"/></a:accent5><a:accent6><a:srgbClr val="607D8B"/></a:accent6><a:hlink><a:srgbClr val="2F6FBD"/></a:hlink><a:folHlink><a:srgbClr val="8E5EA2"/></a:folHlink></a:clrScheme><a:fontScheme name="Finch"><a:majorFont><a:latin typeface="Arial"/><a:ea typeface=""/><a:cs typeface=""/></a:majorFont><a:minorFont><a:latin typeface="Arial"/><a:ea typeface=""/><a:cs typeface=""/></a:minorFont></a:fontScheme><a:fmtScheme name="Finch"><a:fillStyleLst><a:solidFill><a:schemeClr val="phClr"/></a:solidFill><a:solidFill><a:schemeClr val="phClr"/></a:solidFill><a:solidFill><a:schemeClr val="phClr"/></a:solidFill></a:fillStyleLst><a:lnStyleLst><a:ln w="9525"><a:solidFill><a:schemeClr val="phClr"/></a:solidFill></a:ln><a:ln w="19050"><a:solidFill><a:schemeClr val="phClr"/></a:solidFill></a:ln><a:ln w="28575"><a:solidFill><a:schemeClr val="phClr"/></a:solidFill></a:ln></a:lnStyleLst><a:effectStyleLst><a:effectStyle><a:effectLst/></a:effectStyle><a:effectStyle><a:effectLst/></a:effectStyle><a:effectStyle><a:effectLst/></a:effectStyle></a:effectStyleLst><a:bgFillStyleLst><a:solidFill><a:schemeClr val="phClr"/></a:solidFill><a:solidFill><a:schemeClr val="phClr"/></a:solidFill><a:solidFill><a:schemeClr val="phClr"/></a:solidFill></a:bgFillStyleLst></a:fmtScheme></a:themeElements><a:objectDefaults/><a:extraClrSchemeLst/></a:theme>`;

const EMPTY_TREE = `<p:nvGrpSpPr><p:cNvPr id="1" name=""/><p:cNvGrpSpPr/><p:nvPr/></p:nvGrpSpPr><p:grpSpPr><a:xfrm><a:off x="0" y="0"/><a:ext cx="0" cy="0"/><a:chOff x="0" y="0"/><a:chExt cx="0" cy="0"/></a:xfrm></p:grpSpPr>`;

/** A PowerPoint file with one slide per picture (16:9 slides). */
export function buildPptx(pictures: OfficePicture[], opts: { title?: string } = {}): Uint8Array {
  const slideW = 12192000;
  const slideH = 6858000;
  const margin = 457200; // 0.5 inch
  const titleH = 640080;
  const files: ZipEntry[] = [];
  const hasSvg = pictures.some((p) => p.svg);
  files.push({
    name: "[Content_Types].xml",
    data: `${XML}<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types"><Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/><Default Extension="xml" ContentType="application/xml"/><Default Extension="png" ContentType="image/png"/>${hasSvg ? '<Default Extension="svg" ContentType="image/svg+xml"/>' : ""}<Override PartName="/ppt/presentation.xml" ContentType="application/vnd.openxmlformats-officedocument.presentationml.presentation.main+xml"/><Override PartName="/ppt/slideMasters/slideMaster1.xml" ContentType="application/vnd.openxmlformats-officedocument.presentationml.slideMaster+xml"/><Override PartName="/ppt/slideLayouts/slideLayout1.xml" ContentType="application/vnd.openxmlformats-officedocument.presentationml.slideLayout+xml"/><Override PartName="/ppt/theme/theme1.xml" ContentType="application/vnd.openxmlformats-officedocument.theme+xml"/><Override PartName="/docProps/core.xml" ContentType="application/vnd.openxmlformats-package.core-properties+xml"/><Override PartName="/docProps/app.xml" ContentType="application/vnd.openxmlformats-officedocument.extended-properties+xml"/>${pictures.map((_, i) => `<Override PartName="/ppt/slides/slide${i + 1}.xml" ContentType="application/vnd.openxmlformats-officedocument.presentationml.slide+xml"/>`).join("")}</Types>`,
  });
  files.push({ name: "_rels/.rels", data: rels([{ id: "rId1", type: "officeDocument", target: "ppt/presentation.xml" }, { id: "rId2", type: "extended-properties", target: "docProps/app.xml" }, { id: "rId3", type: "metadata/core-properties", target: "docProps/core.xml" }]).replace(`${REL}/metadata/core-properties`, "http://schemas.openxmlformats.org/package/2006/relationships/metadata/core-properties") });
  files.push({ name: "docProps/app.xml", data: `${XML}<Properties xmlns="http://schemas.openxmlformats.org/officeDocument/2006/extended-properties"><Application>Finch</Application><Slides>${pictures.length}</Slides></Properties>` });
  files.push({ name: "docProps/core.xml", data: `${XML}<cp:coreProperties xmlns:cp="http://schemas.openxmlformats.org/package/2006/metadata/core-properties" xmlns:dc="http://purl.org/dc/elements/1.1/"><dc:title>${x(opts.title ?? "Finch graphs")}</dc:title><dc:creator>Finch</dc:creator></cp:coreProperties>` });
  files.push({
    name: "ppt/presentation.xml",
    data: `${XML}<p:presentation xmlns:a="${NS_A}" xmlns:r="${NS_R}" xmlns:p="${NS_P}"><p:sldMasterIdLst><p:sldMasterId id="2147483648" r:id="rId1"/></p:sldMasterIdLst><p:sldIdLst>${pictures.map((_, i) => `<p:sldId id="${256 + i}" r:id="rId${i + 3}"/>`).join("")}</p:sldIdLst><p:sldSz cx="${slideW}" cy="${slideH}"/><p:notesSz cx="6858000" cy="9144000"/><p:defaultTextStyle/></p:presentation>`,
  });
  files.push({ name: "ppt/_rels/presentation.xml.rels", data: rels([{ id: "rId1", type: "slideMaster", target: "slideMasters/slideMaster1.xml" }, { id: "rId2", type: "theme", target: "theme/theme1.xml" }, ...pictures.map((_, i) => ({ id: `rId${i + 3}`, type: "slide", target: `slides/slide${i + 1}.xml` }))]) });
  files.push({ name: "ppt/theme/theme1.xml", data: THEME });
  files.push({
    name: "ppt/slideMasters/slideMaster1.xml",
    data: `${XML}<p:sldMaster xmlns:a="${NS_A}" xmlns:r="${NS_R}" xmlns:p="${NS_P}"><p:cSld><p:bg><p:bgRef idx="1001"><a:schemeClr val="bg1"/></p:bgRef></p:bg><p:spTree>${EMPTY_TREE}</p:spTree></p:cSld><p:clrMap bg1="lt1" tx1="dk1" bg2="lt2" tx2="dk2" accent1="accent1" accent2="accent2" accent3="accent3" accent4="accent4" accent5="accent5" accent6="accent6" hlink="hlink" folHlink="folHlink"/><p:sldLayoutIdLst><p:sldLayoutId id="2147483649" r:id="rId1"/></p:sldLayoutIdLst><p:txStyles><p:titleStyle/><p:bodyStyle/><p:otherStyle/></p:txStyles></p:sldMaster>`,
  });
  files.push({ name: "ppt/slideMasters/_rels/slideMaster1.xml.rels", data: rels([{ id: "rId1", type: "slideLayout", target: "../slideLayouts/slideLayout1.xml" }, { id: "rId2", type: "theme", target: "../theme/theme1.xml" }]) });
  files.push({
    name: "ppt/slideLayouts/slideLayout1.xml",
    data: `${XML}<p:sldLayout xmlns:a="${NS_A}" xmlns:r="${NS_R}" xmlns:p="${NS_P}" type="blank" preserve="1"><p:cSld name="Blank"><p:spTree>${EMPTY_TREE}</p:spTree></p:cSld><p:clrMapOvr><a:masterClrMapping/></p:clrMapOvr></p:sldLayout>`,
  });
  files.push({ name: "ppt/slideLayouts/_rels/slideLayout1.xml.rels", data: rels([{ id: "rId1", type: "slideMaster", target: "../slideMasters/slideMaster1.xml" }]) });
  pictures.forEach((pic, i) => {
    const n = i + 1;
    files.push({ name: `ppt/media/image${n}.png`, data: pic.png });
    if (pic.svg) files.push({ name: `ppt/media/image${n}.svg`, data: pic.svg });
    const box = fitBox(pic.wPt * EMU_PER_PT, pic.hPt * EMU_PER_PT, slideW - 2 * margin, slideH - 2 * margin - titleH);
    const cx = Math.round(box.w);
    const cy = Math.round(box.h);
    const offX = Math.round((slideW - cx) / 2);
    const offY = Math.round(margin + titleH + (slideH - 2 * margin - titleH - cy) / 2);
    const svgExt = pic.svg ? `<a:extLst><a:ext uri="${SVG_EXT}"><asvg:svgBlip xmlns:asvg="http://schemas.microsoft.com/office/drawing/2016/SVG/main" r:embed="rId3"/></a:ext></a:extLst>` : "";
    files.push({
      name: `ppt/slides/slide${n}.xml`,
      data: `${XML}<p:sld xmlns:a="${NS_A}" xmlns:r="${NS_R}" xmlns:p="${NS_P}"><p:cSld><p:spTree>${EMPTY_TREE}<p:sp><p:nvSpPr><p:cNvPr id="2" name="Title"/><p:cNvSpPr txBox="1"/><p:nvPr/></p:nvSpPr><p:spPr><a:xfrm><a:off x="${margin}" y="${margin}"/><a:ext cx="${slideW - 2 * margin}" cy="${titleH}"/></a:xfrm><a:prstGeom prst="rect"><a:avLst/></a:prstGeom><a:noFill/></p:spPr><p:txBody><a:bodyPr wrap="square" anchor="ctr"/><a:lstStyle/><a:p><a:r><a:rPr lang="en-US" sz="2400" b="1"><a:solidFill><a:srgbClr val="1D3557"/></a:solidFill></a:rPr><a:t>${x(pic.title)}</a:t></a:r></a:p></p:txBody></p:sp><p:pic><p:nvPicPr><p:cNvPr id="3" name="${x(pic.title || `Graph ${n}`)}" descr="${x(pic.title)}"/><p:cNvPicPr><a:picLocks noChangeAspect="1"/></p:cNvPicPr><p:nvPr/></p:nvPicPr><p:blipFill><a:blip r:embed="rId2">${svgExt}</a:blip><a:stretch><a:fillRect/></a:stretch></p:blipFill><p:spPr><a:xfrm><a:off x="${offX}" y="${offY}"/><a:ext cx="${cx}" cy="${cy}"/></a:xfrm><a:prstGeom prst="rect"><a:avLst/></a:prstGeom></p:spPr></p:pic></p:spTree></p:cSld><p:clrMapOvr><a:masterClrMapping/></p:clrMapOvr></p:sld>`,
    });
    files.push({
      name: `ppt/slides/_rels/slide${n}.xml.rels`,
      data: rels([{ id: "rId1", type: "slideLayout", target: "../slideLayouts/slideLayout1.xml" }, { id: "rId2", type: "image", target: `../media/image${n}.png` }, ...(pic.svg ? [{ id: "rId3", type: "image", target: `../media/image${n}.svg` }] : [])]),
    });
  });
  return zip(files);
}

// ---------------------------------------------------------------- Word

export type DocItem = ({ kind: "picture" } & OfficePicture) | { kind: "results"; title: string; subtitle?: string; sections: ResultSection[] };

const NS_W = "http://schemas.openxmlformats.org/wordprocessingml/2006/main";
const NS_WP = "http://schemas.openxmlformats.org/drawingml/2006/wordprocessingDrawing";
const NS_PIC = "http://schemas.openxmlformats.org/drawingml/2006/picture";

const run = (text: string, props = "") => `<w:r>${props ? `<w:rPr>${props}</w:rPr>` : ""}<w:t xml:space="preserve">${x(text)}</w:t></w:r>`;
const para = (content: string, pPr = "") => `<w:p>${pPr ? `<w:pPr>${pPr}</w:pPr>` : ""}${content}</w:p>`;

function wordTable(headers: string[], rows: string[][]): string {
  const n = Math.max(headers.length, ...rows.map((r) => r.length), 1);
  const border = '<w:top w:val="single" w:sz="4" w:space="0" w:color="808080"/><w:left w:val="single" w:sz="4" w:space="0" w:color="808080"/><w:bottom w:val="single" w:sz="4" w:space="0" w:color="808080"/><w:right w:val="single" w:sz="4" w:space="0" w:color="808080"/><w:insideH w:val="single" w:sz="4" w:space="0" w:color="808080"/><w:insideV w:val="single" w:sz="4" w:space="0" w:color="808080"/>';
  const cell = (text: string, head: boolean) => `<w:tc><w:tcPr><w:tcW w:w="0" w:type="auto"/>${head ? '<w:shd w:val="clear" w:color="auto" w:fill="E8EEF6"/>' : ""}</w:tcPr>${para(run(text, `${head ? "<w:b/>" : ""}<w:sz w:val="18"/>`), '<w:spacing w:before="0" w:after="0"/>')}</w:tc>`;
  const row = (cells: string[], head: boolean) => `<w:tr>${head ? "<w:trPr><w:tblHeader/></w:trPr>" : ""}${Array.from({ length: n }, (_, i) => cell(cells[i] ?? "", head)).join("")}</w:tr>`;
  return `<w:tbl><w:tblPr><w:tblW w:w="0" w:type="auto"/><w:tblBorders>${border}</w:tblBorders><w:tblCellMar><w:left w:w="80" w:type="dxa"/><w:right w:w="80" w:type="dxa"/></w:tblCellMar></w:tblPr><w:tblGrid>${Array.from({ length: n }, () => '<w:gridCol w:w="1500"/>').join("")}</w:tblGrid>${headers.length ? row(headers, true) : ""}${rows.map((r) => row(r, false)).join("")}</w:tbl>`;
}

/** Word document: pictures with "Figure N." captions and result tables, on A4 / Letter-friendly 6.5-inch text width. */
export function buildDocx(items: DocItem[], opts: { title?: string } = {}): Uint8Array {
  const textW = 6.5 * 72; // points
  const files: ZipEntry[] = [];
  const body: string[] = [];
  const imageRels: Array<{ id: string; type: string; target: string }> = [];
  if (opts.title) body.push(para(run(opts.title, '<w:b/><w:sz w:val="32"/>'), '<w:spacing w:after="240"/>'));
  let fig = 0;
  let tab = 0;
  items.forEach((it, i) => {
    if (it.kind === "picture") {
      fig++;
      const rid = `rIdImg${fig}`;
      files.push({ name: `word/media/image${fig}.png`, data: it.png });
      imageRels.push({ id: rid, type: "image", target: `media/image${fig}.png` });
      const box = fitBox(it.wPt, it.hPt, textW, 8.5 * 72, 1);
      const cx = Math.round(box.w * EMU_PER_PT);
      const cy = Math.round(box.h * EMU_PER_PT);
      body.push(
        para(
          `<w:r><w:drawing><wp:inline distT="0" distB="0" distL="0" distR="0"><wp:extent cx="${cx}" cy="${cy}"/><wp:docPr id="${i + 1}" name="Figure ${fig}" descr="${x(it.title)}"/><wp:cNvGraphicFramePr><a:graphicFrameLocks xmlns:a="${NS_A}" noChangeAspect="1"/></wp:cNvGraphicFramePr><a:graphic xmlns:a="${NS_A}"><a:graphicData uri="${NS_PIC}"><pic:pic xmlns:pic="${NS_PIC}"><pic:nvPicPr><pic:cNvPr id="${i + 1}" name="image${fig}.png"/><pic:cNvPicPr/></pic:nvPicPr><pic:blipFill><a:blip r:embed="${rid}"/><a:stretch><a:fillRect/></a:stretch></pic:blipFill><pic:spPr><a:xfrm><a:off x="0" y="0"/><a:ext cx="${cx}" cy="${cy}"/></a:xfrm><a:prstGeom prst="rect"><a:avLst/></a:prstGeom></pic:spPr></pic:pic></a:graphicData></a:graphic></wp:inline></w:drawing></w:r>`,
          '<w:keepNext/><w:spacing w:before="240" w:after="60"/>',
        ),
      );
      body.push(para(run(`Figure ${fig}. `, "<w:b/>") + run(it.title, "<w:i/>"), '<w:spacing w:after="240"/>'));
    } else {
      tab++;
      body.push(para(run(`Table ${tab}. `, "<w:b/>") + run(it.title + (it.subtitle ? ` (${it.subtitle})` : ""), "<w:b/>"), '<w:keepNext/><w:spacing w:before="240" w:after="120"/>'));
      for (const s of it.sections) {
        body.push(para(run(s.title, '<w:b/><w:sz w:val="20"/>'), '<w:keepNext/><w:spacing w:before="120" w:after="60"/>'));
        if (s.rows?.length) body.push(wordTable([], s.rows.map(([k, v]) => [k, v])));
        if (s.table) body.push(wordTable(s.table.headers, s.table.rows));
        if (s.note) body.push(para(run(s.note, '<w:i/><w:sz w:val="18"/>'), '<w:spacing w:before="60"/>'));
      }
    }
  });
  if (!body.length) body.push(para(""));
  files.unshift(
    {
      name: "[Content_Types].xml",
      data: `${XML}<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types"><Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/><Default Extension="xml" ContentType="application/xml"/><Default Extension="png" ContentType="image/png"/><Override PartName="/word/document.xml" ContentType="application/vnd.openxmlformats-officedocument.wordprocessingml.document.main+xml"/></Types>`,
    },
    { name: "_rels/.rels", data: rels([{ id: "rId1", type: "officeDocument", target: "word/document.xml" }]) },
    { name: "word/_rels/document.xml.rels", data: rels(imageRels) },
    {
      name: "word/document.xml",
      data: `${XML}<w:document xmlns:w="${NS_W}" xmlns:r="${NS_R}" xmlns:wp="${NS_WP}" xmlns:a="${NS_A}" xmlns:pic="${NS_PIC}"><w:body>${body.join("")}<w:sectPr><w:pgSz w:w="12240" w:h="15840"/><w:pgMar w:top="1440" w:right="1440" w:bottom="1440" w:left="1440" w:header="720" w:footer="720" w:gutter="0"/></w:sectPr></w:body></w:document>`,
    },
  );
  return zip(files);
}
