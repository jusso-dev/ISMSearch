// Zero-dependency ASD-format SSP Annex (.xlsx) builder for the Next.js workbench.
// Leaf module (type-only imports) so it can be unit-tested directly under `node --test`.
import type { SspRow } from "./ism/types";

const encoder = new TextEncoder();
const FORMULA_PREFIX = /^[=+\-@\t\r]/;

const CRC_TABLE = new Uint32Array(256);
for (let i = 0; i < 256; i += 1) {
  let c = i;
  for (let bit = 0; bit < 8; bit += 1) {
    c = (c & 1) !== 0 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
  }
  CRC_TABLE[i] = c >>> 0;
}

function crc32(bytes: Uint8Array): number {
  let crc = 0xffffffff;
  for (let i = 0; i < bytes.length; i += 1) {
    crc = CRC_TABLE[(crc ^ bytes[i]) & 0xff] ^ (crc >>> 8);
  }
  return (crc ^ 0xffffffff) >>> 0;
}

function xmlEscape(value: unknown): string {
  return String(value ?? "")
    .replace(/[\x00-\x08\x0B\x0C\x0E-\x1F\x7F]/g, "")
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&apos;");
}

function safeCell(value: unknown): string {
  const text = value === null || value === undefined ? "" : String(value);
  return FORMULA_PREFIX.test(text) ? `'${text}` : text;
}

function columnLetters(index: number): string {
  let n = index + 1;
  let out = "";
  while (n > 0) {
    const rem = (n - 1) % 26;
    out = String.fromCharCode(65 + rem) + out;
    n = Math.floor((n - 1) / 26);
  }
  return out;
}

type SheetSpec = {
  name: string;
  rows: string[][];
  widths: number[];
  freezeHeader: boolean;
  autoFilter: boolean;
};

function sanitizeSheetName(name: string, used: Set<string>): string {
  const clean =
    name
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

function buildWorksheetXml(sheet: SheetSpec): string {
  const colCount = sheet.rows.reduce((max, row) => Math.max(max, row.length), 0);
  const colsXml = sheet.widths.length
    ? `<cols>${sheet.widths
        .map((w, i) => `<col min="${i + 1}" max="${i + 1}" width="${Math.max(8, Math.min(100, w))}" customWidth="1"/>`)
        .join("")}</cols>`
    : "";
  const viewXml = sheet.freezeHeader
    ? `<sheetViews><sheetView workbookViewId="0"><pane ySplit="1" topLeftCell="A2" activePane="bottomLeft" state="frozen"/></sheetView></sheetViews>`
    : `<sheetViews><sheetView workbookViewId="0"/></sheetViews>`;

  const rowParts: string[] = [];
  for (let r = 0; r < sheet.rows.length; r += 1) {
    const row = sheet.rows[r];
    const rowNum = r + 1;
    const isHeader = sheet.freezeHeader && r === 0;
    const styleAttr = isHeader ? ' s="1"' : ' s="2"';
    const cells = row.map((val, c) => {
      const ref = `${columnLetters(c)}${rowNum}`;
      const text = xmlEscape(safeCell(val));
      const preserve = /^\s|\s$/.test(text) ? ' xml:space="preserve"' : "";
      return `<c r="${ref}" t="inlineStr"${styleAttr}><is><t${preserve}>${text}</t></is></c>`;
    });
    rowParts.push(`<row r="${rowNum}"${isHeader ? ' ht="24" customHeight="1"' : ""}>${cells.join("")}</row>`);
  }

  const filterXml =
    sheet.autoFilter && colCount > 0 && sheet.rows.length > 0
      ? `<autoFilter ref="A1:${columnLetters(colCount - 1)}${sheet.rows.length}"/>`
      : "";

  return [
    '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>',
    '<worksheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main">',
    viewXml,
    colsXml,
    `<sheetData>${rowParts.join("")}</sheetData>`,
    filterXml,
    "</worksheet>",
  ].join("");
}

const STYLES_XML = [
  '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>',
  '<styleSheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main">',
  '<fonts count="2"><font><sz val="10"/><name val="Calibri"/></font><font><b/><sz val="10"/><color rgb="FFFFFFFF"/><name val="Calibri"/></font></fonts>',
  '<fills count="3"><fill><patternFill patternType="none"/></fill><fill><patternFill patternType="gray125"/></fill><fill><patternFill patternType="solid"><fgColor rgb="FF1F5A45"/><bgColor indexed="64"/></patternFill></fill></fills>',
  '<borders count="2"><border><left/><right/><top/><bottom/><diagonal/></border><border><left style="thin"><color rgb="FFD8DDD9"/></left><right style="thin"><color rgb="FFD8DDD9"/></right><top style="thin"><color rgb="FFD8DDD9"/></top><bottom style="thin"><color rgb="FFD8DDD9"/></bottom><diagonal/></border></borders>',
  '<cellStyleXfs count="1"><xf numFmtId="0" fontId="0" fillId="0" borderId="0"/></cellStyleXfs>',
  '<cellXfs count="3">',
  '<xf numFmtId="0" fontId="0" fillId="0" borderId="0" xfId="0"/>',
  '<xf numFmtId="0" fontId="1" fillId="2" borderId="1" xfId="0" applyFont="1" applyFill="1" applyBorder="1" applyAlignment="1"><alignment vertical="center" wrapText="1"/></xf>',
  '<xf numFmtId="0" fontId="0" fillId="0" borderId="1" xfId="0" applyBorder="1" applyAlignment="1"><alignment vertical="top" wrapText="1"/></xf>',
  "</cellXfs>",
  "</styleSheet>",
].join("");

function createZip(files: { name: string; content: string }[]): Uint8Array<ArrayBuffer> {
  const entries = files.map(({ name, content }) => {
    const nameBytes = encoder.encode(name);
    const dataBytes = encoder.encode(content);
    return { nameBytes, dataBytes, crc: crc32(dataBytes), offset: 0 };
  });

  let localTotal = 0;
  let centralTotal = 0;
  for (const entry of entries) {
    entry.offset = localTotal;
    localTotal += 30 + entry.nameBytes.length + entry.dataBytes.length;
    centralTotal += 46 + entry.nameBytes.length;
  }

  const out = new Uint8Array(new ArrayBuffer(localTotal + centralTotal + 22));
  const view = new DataView(out.buffer);
  let cursor = 0;

  for (const entry of entries) {
    view.setUint32(cursor, 0x04034b50, true);
    view.setUint16(cursor + 4, 20, true);
    view.setUint16(cursor + 6, 0x0800, true);
    view.setUint16(cursor + 8, 0, true);
    view.setUint16(cursor + 12, 0x21, true);
    view.setUint32(cursor + 14, entry.crc, true);
    view.setUint32(cursor + 18, entry.dataBytes.length, true);
    view.setUint32(cursor + 22, entry.dataBytes.length, true);
    view.setUint16(cursor + 26, entry.nameBytes.length, true);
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
    view.setUint16(cursor + 14, 0x21, true);
    view.setUint32(cursor + 16, entry.crc, true);
    view.setUint32(cursor + 20, entry.dataBytes.length, true);
    view.setUint32(cursor + 24, entry.dataBytes.length, true);
    view.setUint16(cursor + 28, entry.nameBytes.length, true);
    view.setUint32(cursor + 42, entry.offset, true);
    out.set(entry.nameBytes, cursor + 46);
    cursor += 46 + entry.nameBytes.length;
  }

  view.setUint32(cursor, 0x06054b50, true);
  view.setUint16(cursor + 8, entries.length, true);
  view.setUint16(cursor + 10, entries.length, true);
  view.setUint32(cursor + 12, centralTotal, true);
  view.setUint32(cursor + 16, cdStart, true);

  return out;
}

function hasCode(row: SspRow, code: string): boolean {
  if (Array.isArray(row.applicability)) {
    return row.applicability.includes("ALL") || row.applicability.includes(code);
  }
  const labelMap: Record<string, string> = {
    NC: "OFFICIAL",
    OS: "OFFICIAL: Sensitive",
    P: "PROTECTED",
    S: "SECRET",
    TS: "TOP SECRET",
  };
  return row.classificationApplicability
    .split(";")
    .map((s) => s.trim())
    .includes(labelMap[code] ?? code);
}

function sectionWithoutTopic(row: SspRow): string {
  const sec = (row.ismSection ?? "").trim();
  const topic = (row.topic ?? "").trim();
  if (topic && sec.endsWith(` / ${topic}`)) return sec.slice(0, -(topic.length + 3)).trim();
  return sec;
}

function principleFunction(row: SspRow): string {
  const text = `${row.topic ?? ""} ${row.ismSection ?? ""}`;
  const match = /\b(govern|identify|protect|detect|respond|recover)\b/i.exec(text);
  if (match) return match[1].toUpperCase();
  const shortId = row.controlId.replace(/^ISM-PRINCIPLE-/i, "");
  if (shortId.startsWith("GOV")) return "GOVERN";
  if (shortId.startsWith("ID")) return "IDENTIFY";
  if (shortId.startsWith("PR")) return "PROTECT";
  if (shortId.startsWith("DE")) return "DETECT";
  if (shortId.startsWith("RS")) return "RESPOND";
  if (shortId.startsWith("RC")) return "RECOVER";
  return "GOVERN";
}

export function buildWorkbenchSspAnnexXlsx(input: {
  boundary: string;
  version: string;
  generatedAt: string;
  mode?: "search" | "baseline";
  rows: SspRow[];
}): Uint8Array<ArrayBuffer> {
  const releaseLabel = input.version.replace(/^v/, "") || "ISM";
  const principles = input.rows.filter((r) => r.controlId.toUpperCase().startsWith("ISM-PRINCIPLE-"));
  const controls = input.rows.filter((r) => !r.controlId.toUpperCase().startsWith("ISM-PRINCIPLE-"));

  const sheets: SheetSpec[] = [
    {
      name: "Info",
      widths: [32, 88],
      freezeHeader: true,
      autoFilter: false,
      rows: [
        ["System Security Plan Annex", ""],
        ["Generated by", "ISM Search Workbench (verify against official ASD ISM publications on cyber.gov.au)"],
        ["Generated at (UTC)", input.generatedAt],
        ["ISM Release", input.version],
        ["Selection Mode", input.mode === "baseline" ? "Full baseline" : "Relevant to system boundary"],
        ["System Boundary", input.boundary],
        ["Included Security Controls", String(controls.length)],
        ["Included Cyber Security Principles", String(principles.length)],
        ["", ""],
        ["Implementation Status Values", "ASD Guidance"],
        ["Implemented", "The system owner has decided to implement the security control."],
        ["Not Implemented", "The system owner has decided not to implement the security control."],
        ["Alternative Measures", "The system owner is implementing alternative security control(s) meeting or exceeding the objective."],
        ["Not Applicable", "This security control does not apply to the system being assessed."],
        ["Not Determined", "Implementation status has not yet been determined."],
      ],
    },
  ];

  if (principles.length > 0) {
    sheets.push({
      name: `Principles - ${releaseLabel}`,
      widths: [14, 14, 34, 72, 20, 22, 22, 20, 34],
      freezeHeader: true,
      autoFilter: true,
      rows: [
        [
          "Function",
          "Identifier",
          "Topic",
          "Description",
          "Responsibility",
          "Implementation Status",
          "Implementation Source",
          "Assessment Outcome",
          "Assessment Comments",
        ],
        ...principles.map((p) => [
          principleFunction(p),
          p.controlId.replace(/^ISM-PRINCIPLE-/i, ""),
          p.controlTitle,
          p.controlStatement,
          p.owner || "Not Determined",
          "Not Determined",
          "Not Determined",
          "Not Assessed",
          p.notes,
        ]),
      ],
    });
  }

  sheets.push({
    name: `Controls - ${releaseLabel}`,
    widths: [30, 28, 28, 13, 10, 11, 6, 6, 6, 6, 6, 15, 72, 20, 22, 22, 20, 34],
    freezeHeader: true,
    autoFilter: true,
    rows: [
      [
        "Guideline",
        "Section",
        "Topic",
        "Identifier",
        "Revision",
        "Updated",
        "NC",
        "OS",
        "P",
        "S",
        "TS",
        "Essential Eight",
        "Description",
        "Responsibility",
        "Implementation Status",
        "Implementation Source",
        "Assessment Outcome",
        "Assessment Comments",
      ],
      ...controls.map((c) => [
        c.chapter ?? "",
        sectionWithoutTopic(c),
        c.topic ?? c.controlTitle,
        c.controlId,
        c.revision ?? "",
        c.updated ?? "",
        hasCode(c, "NC") ? "Yes" : "No",
        hasCode(c, "OS") ? "Yes" : "No",
        hasCode(c, "P") ? "Yes" : "No",
        hasCode(c, "S") ? "Yes" : "No",
        hasCode(c, "TS") ? "Yes" : "No",
        (c.essentialEight ?? []).join("; "),
        c.controlStatement,
        c.owner || "Not Determined",
        "Not Determined",
        "Not Determined",
        "Not Assessed",
        c.notes,
      ]),
    ],
  });

  const used = new Set<string>();
  const resolved = sheets.map((sheet, index) => ({
    ...sheet,
    id: index + 1,
    name: sanitizeSheetName(sheet.name, used),
    path: `xl/worksheets/sheet${index + 1}.xml`,
  }));

  const files = [
    {
      name: "[Content_Types].xml",
      content: [
        '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>',
        '<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types">',
        '<Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/>',
        '<Default Extension="xml" ContentType="application/xml"/>',
        '<Override PartName="/xl/workbook.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.sheet.main+xml"/>',
        '<Override PartName="/xl/styles.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.styles+xml"/>',
        ...resolved.map(
          (s) =>
            `<Override PartName="/${s.path}" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.worksheet+xml"/>`,
        ),
        "</Types>",
      ].join(""),
    },
    {
      name: "_rels/.rels",
      content:
        '<?xml version="1.0" encoding="UTF-8" standalone="yes"?><Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/officeDocument" Target="xl/workbook.xml"/></Relationships>',
    },
    {
      name: "xl/workbook.xml",
      content: [
        '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>',
        '<workbook xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main" xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships"><sheets>',
        ...resolved.map((s) => `<sheet name="${xmlEscape(s.name)}" sheetId="${s.id}" r:id="rId${s.id}"/>`),
        "</sheets></workbook>",
      ].join(""),
    },
    {
      name: "xl/_rels/workbook.xml.rels",
      content: [
        '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>',
        '<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">',
        ...resolved.map(
          (s) =>
            `<Relationship Id="rId${s.id}" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/worksheet" Target="worksheets/sheet${s.id}.xml"/>`,
        ),
        `<Relationship Id="rId${resolved.length + 1}" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/styles" Target="styles.xml"/>`,
        "</Relationships>",
      ].join(""),
    },
    { name: "xl/styles.xml", content: STYLES_XML },
    ...resolved.map((s) => ({ name: s.path, content: buildWorksheetXml(s) })),
  ];

  return createZip(files);
}
