// Minimal zero-dependency OOXML (.xlsx) generator.
// Browser- and Node-compatible (uses only Uint8Array, DataView, TextEncoder).
// Writes a valid Store-mode ZIP containing styled, frozen-header, auto-filtered
// Excel worksheets with spreadsheet formula-injection neutralisation.

const encoder = new TextEncoder();
const FORMULA_PREFIX = /^[=+\-@\t\r]/;

// Standard IEEE 802.3 CRC-32 lookup table.
const CRC_TABLE = new Uint32Array(256);
for (let i = 0; i < 256; i += 1) {
  let c = i;
  for (let bit = 0; bit < 8; bit += 1) {
    c = (c & 1) !== 0 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
  }
  CRC_TABLE[i] = c >>> 0;
}

function crc32(bytes) {
  let crc = 0xffffffff;
  for (let i = 0; i < bytes.length; i += 1) {
    crc = CRC_TABLE[(crc ^ bytes[i]) & 0xff] ^ (crc >>> 8);
  }
  return (crc ^ 0xffffffff) >>> 0;
}

function xmlEscape(value) {
  // Strip XML 1.0 illegal control characters (keeping \t, \n, \r).
  return String(value ?? "")
    .replace(/[\x00-\x08\x0B\x0C\x0E-\x1F\x7F]/g, "")
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&apos;");
}

function safeCellText(value) {
  const text = value === null || value === undefined ? "" : String(value);
  return FORMULA_PREFIX.test(text) ? `'${text}` : text;
}

export function columnIndexToLetters(index) {
  let n = index + 1;
  let out = "";
  while (n > 0) {
    const rem = (n - 1) % 26;
    out = String.fromCharCode(65 + rem) + out;
    n = Math.floor((n - 1) / 26);
  }
  return out;
}

function sanitizeSheetName(name, used) {
  let clean = String(name ?? "Sheet")
    .replace(/[\\/?*[\]:]/g, " ")
    .replace(/\s+/g, " ")
    .trim()
    .slice(0, 31) || "Sheet";
  if (!used.has(clean.toLowerCase())) {
    used.add(clean.toLowerCase());
    return clean;
  }
  for (let i = 2; i < 100; i += 1) {
    const suffix = ` ${i}`;
    const candidate = `${clean.slice(0, 31 - suffix.length)}${suffix}`;
    if (!used.has(candidate.toLowerCase())) {
      used.add(candidate.toLowerCase());
      return candidate;
    }
  }
  return clean;
}

function buildWorksheetXml({ rows = [], widths = [], freezeHeader = false, autoFilter = false }) {
  const colCount = rows.reduce((max, row) => Math.max(max, row.length), 0);
  const colsXml = widths.length
    ? `<cols>${widths
        .map((w, i) => `<col min="${i + 1}" max="${i + 1}" width="${Math.max(8, Math.min(100, Number(w) || 18))}" customWidth="1"/>`)
        .join("")}</cols>`
    : "";

  const viewXml = freezeHeader
    ? `<sheetViews><sheetView workbookViewId="0"><pane ySplit="1" topLeftCell="A2" activePane="bottomLeft" state="frozen"/></sheetView></sheetViews>`
    : `<sheetViews><sheetView workbookViewId="0"/></sheetViews>`;

  const rowXmlParts = [];
  for (let r = 0; r < rows.length; r += 1) {
    const row = rows[r];
    const rowNum = r + 1;
    const isHeader = freezeHeader && r === 0;
    const styleAttr = isHeader ? ' s="1"' : ' s="2"';
    const cells = [];
    for (let c = 0; c < row.length; c += 1) {
      const ref = `${columnIndexToLetters(c)}${rowNum}`;
      const text = xmlEscape(safeCellText(row[c]));
      const preserve = /^\s|\s$/.test(text) ? ' xml:space="preserve"' : "";
      cells.push(`<c r="${ref}" t="inlineStr"${styleAttr}><is><t${preserve}>${text}</t></is></c>`);
    }
    rowXmlParts.push(`<row r="${rowNum}"${isHeader ? ' ht="24" customHeight="1"' : ""}>${cells.join("")}</row>`);
  }

  const filterXml =
    autoFilter && colCount > 0 && rows.length > 0
      ? `<autoFilter ref="A1:${columnIndexToLetters(colCount - 1)}${rows.length}"/>`
      : "";

  return [
    '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>',
    '<worksheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main">',
    viewXml,
    colsXml,
    `<sheetData>${rowXmlParts.join("")}</sheetData>`,
    filterXml,
    "</worksheet>",
  ].join("");
}

const STYLES_XML = [
  '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>',
  '<styleSheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main">',
  '<fonts count="2">',
  '<font><sz val="10"/><name val="Calibri"/></font>',
  '<font><b/><sz val="10"/><color rgb="FFFFFFFF"/><name val="Calibri"/></font>',
  "</fonts>",
  '<fills count="3">',
  '<fill><patternFill patternType="none"/></fill>',
  '<fill><patternFill patternType="gray125"/></fill>',
  '<fill><patternFill patternType="solid"><fgColor rgb="FF1F5A45"/><bgColor indexed="64"/></patternFill></fill>',
  "</fills>",
  '<borders count="2">',
  "<border><left/><right/><top/><bottom/><diagonal/></border>",
  '<border><left style="thin"><color rgb="FFD8DDD9"/></left><right style="thin"><color rgb="FFD8DDD9"/></right><top style="thin"><color rgb="FFD8DDD9"/></top><bottom style="thin"><color rgb="FFD8DDD9"/></bottom><diagonal/></border>',
  "</borders>",
  '<cellStyleXfs count="1"><xf numFmtId="0" fontId="0" fillId="0" borderId="0"/></cellStyleXfs>',
  '<cellXfs count="3">',
  '<xf numFmtId="0" fontId="0" fillId="0" borderId="0" xfId="0"/>',
  '<xf numFmtId="0" fontId="1" fillId="2" borderId="1" xfId="0" applyFont="1" applyFill="1" applyBorder="1" applyAlignment="1"><alignment vertical="center" wrapText="1"/></xf>',
  '<xf numFmtId="0" fontId="0" fillId="0" borderId="1" xfId="0" applyBorder="1" applyAlignment="1"><alignment vertical="top" wrapText="1"/></xf>',
  "</cellXfs>",
  "</styleSheet>",
].join("");

function createZip(files) {
  const entries = files.map(({ name, content }) => {
    const nameBytes = encoder.encode(name);
    const dataBytes = content instanceof Uint8Array ? content : encoder.encode(String(content));
    return { nameBytes, dataBytes, crc: crc32(dataBytes) };
  });

  let localTotal = 0;
  let centralTotal = 0;
  for (const entry of entries) {
    entry.offset = localTotal;
    localTotal += 30 + entry.nameBytes.length + entry.dataBytes.length;
    centralTotal += 46 + entry.nameBytes.length;
  }

  const out = new Uint8Array(localTotal + centralTotal + 22);
  const view = new DataView(out.buffer);
  let cursor = 0;

  for (const entry of entries) {
    view.setUint32(cursor, 0x04034b50, true);
    view.setUint16(cursor + 4, 20, true); // version needed
    view.setUint16(cursor + 6, 0x0800, true); // UTF-8 filename flag
    view.setUint16(cursor + 8, 0, true); // method: store
    view.setUint16(cursor + 10, 0, true);
    view.setUint16(cursor + 12, 0x21, true);
    view.setUint32(cursor + 14, entry.crc, true);
    view.setUint32(cursor + 18, entry.dataBytes.length, true);
    view.setUint32(cursor + 22, entry.dataBytes.length, true);
    view.setUint16(cursor + 26, entry.nameBytes.length, true);
    view.setUint16(cursor + 28, 0, true);
    out.set(entry.nameBytes, cursor + 30);
    out.set(entry.dataBytes, cursor + 30 + entry.nameBytes.length);
    cursor += 30 + entry.nameBytes.length + entry.dataBytes.length;
  }

  const cdStart = cursor;
  for (const entry of entries) {
    view.setUint32(cursor, 0x02014b50, true);
    view.setUint16(cursor + 4, 20, true);
    view.setUint16(cursor + 6, 20, true);
    view.setUint16(cursor + 8, 0x0800, true);
    view.setUint16(cursor + 10, 0, true);
    view.setUint16(cursor + 12, 0, true);
    view.setUint16(cursor + 14, 0x21, true);
    view.setUint32(cursor + 16, entry.crc, true);
    view.setUint32(cursor + 20, entry.dataBytes.length, true);
    view.setUint32(cursor + 24, entry.dataBytes.length, true);
    view.setUint16(cursor + 28, entry.nameBytes.length, true);
    view.setUint16(cursor + 30, 0, true);
    view.setUint16(cursor + 32, 0, true);
    view.setUint16(cursor + 34, 0, true);
    view.setUint16(cursor + 36, 0, true);
    view.setUint32(cursor + 38, 0, true);
    view.setUint32(cursor + 42, entry.offset, true);
    out.set(entry.nameBytes, cursor + 46);
    cursor += 46 + entry.nameBytes.length;
  }

  view.setUint32(cursor, 0x06054b50, true);
  view.setUint16(cursor + 4, 0, true);
  view.setUint16(cursor + 6, 0, true);
  view.setUint16(cursor + 8, entries.length, true);
  view.setUint16(cursor + 10, entries.length, true);
  view.setUint32(cursor + 12, centralTotal, true);
  view.setUint32(cursor + 16, cdStart, true);
  view.setUint16(cursor + 20, 0, true);

  return out;
}

/**
 * Build a multi-sheet .xlsx workbook as a Uint8Array.
 * Each sheet: { name: string, rows: string[][], widths?: number[], freezeHeader?: boolean, autoFilter?: boolean }
 */
export function buildXlsxWorkbook(sheets) {
  const usedNames = new Set();
  const normalized = sheets.map((sheet, index) => ({
    ...sheet,
    id: index + 1,
    name: sanitizeSheetName(sheet.name, usedNames),
    path: `xl/worksheets/sheet${index + 1}.xml`,
  }));

  const contentTypes = [
    '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>',
    '<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types">',
    '<Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/>',
    '<Default Extension="xml" ContentType="application/xml"/>',
    '<Override PartName="/xl/workbook.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.sheet.main+xml"/>',
    '<Override PartName="/xl/styles.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.styles+xml"/>',
    ...normalized.map(
      (s) =>
        `<Override PartName="/${s.path}" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.worksheet+xml"/>`,
    ),
    "</Types>",
  ].join("");

  const rootRels = [
    '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>',
    '<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">',
    '<Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/officeDocument" Target="xl/workbook.xml"/>',
    "</Relationships>",
  ].join("");

  const workbookXml = [
    '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>',
    '<workbook xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main" xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships">',
    "<sheets>",
    ...normalized.map((s) => `<sheet name="${xmlEscape(s.name)}" sheetId="${s.id}" r:id="rId${s.id}"/>`),
    "</sheets>",
    "</workbook>",
  ].join("");

  const workbookRels = [
    '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>',
    '<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">',
    ...normalized.map(
      (s) =>
        `<Relationship Id="rId${s.id}" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/worksheet" Target="worksheets/sheet${s.id}.xml"/>`,
    ),
    `<Relationship Id="rId${normalized.length + 1}" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/styles" Target="styles.xml"/>`,
    "</Relationships>",
  ].join("");

  const files = [
    { name: "[Content_Types].xml", content: contentTypes },
    { name: "_rels/.rels", content: rootRels },
    { name: "xl/workbook.xml", content: workbookXml },
    { name: "xl/_rels/workbook.xml.rels", content: workbookRels },
    { name: "xl/styles.xml", content: STYLES_XML },
    ...normalized.map((s) => ({ name: s.path, content: buildWorksheetXml(s) })),
  ];

  return createZip(files);
}
