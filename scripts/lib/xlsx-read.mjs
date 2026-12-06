// Minimal zero-dependency OOXML (.xlsx) reader using Node's built-in zlib.
// Reads stored (0) and deflated (8) ZIP entries and extracts worksheet cell grids.
import { inflateRawSync } from "node:zlib";

const EOCD_SIG = 0x06054b50;
const CD_SIG = 0x02014b50;
const LOCAL_SIG = 0x04034b50;

function decodeXmlEntities(text) {
  return String(text).replace(/&(#x[0-9a-fA-F]+|#\d+|amp|lt|gt|quot|apos);/g, (_, entity) => {
    if (entity === "amp") return "&";
    if (entity === "lt") return "<";
    if (entity === "gt") return ">";
    if (entity === "quot") return '"';
    if (entity === "apos") return "'";
    if (entity.startsWith("#x") || entity.startsWith("#X")) {
      const code = Number.parseInt(entity.slice(2), 16);
      return Number.isFinite(code) ? String.fromCodePoint(code) : "";
    }
    const code = Number.parseInt(entity.slice(1), 10);
    return Number.isFinite(code) ? String.fromCodePoint(code) : "";
  });
}

function parseAttributes(tagAttrs) {
  const attrs = {};
  for (const match of tagAttrs.matchAll(/([A-Za-z_][\w:.-]*)\s*=\s*"([^"]*)"/g)) {
    attrs[match[1]] = decodeXmlEntities(match[2]);
  }
  return attrs;
}

/** Extract entries from a standard ZIP buffer into Map<entryName, Buffer>. */
export function unzipEntries(buffer) {
  const buf = Buffer.isBuffer(buffer) ? buffer : Buffer.from(buffer);
  if (buf.length < 22) throw new Error("Invalid ZIP: buffer too short");

  let eocdOffset = -1;
  const minOffset = Math.max(0, buf.length - 65557);
  for (let offset = buf.length - 22; offset >= minOffset; offset -= 1) {
    if (buf.readUInt32LE(offset) === EOCD_SIG) {
      eocdOffset = offset;
      break;
    }
  }
  if (eocdOffset === -1) throw new Error("Invalid ZIP: end-of-central-directory not found");

  const entryCount = buf.readUInt16LE(eocdOffset + 10);
  const cdOffset = buf.readUInt32LE(eocdOffset + 16);
  const entries = new Map();
  let cursor = cdOffset;

  for (let i = 0; i < entryCount; i += 1) {
    if (cursor + 46 > buf.length || buf.readUInt32LE(cursor) !== CD_SIG) {
      throw new Error("Invalid ZIP: corrupt central directory header");
    }
    const method = buf.readUInt16LE(cursor + 10);
    const compressedSize = buf.readUInt32LE(cursor + 20);
    const nameLen = buf.readUInt16LE(cursor + 28);
    const extraLen = buf.readUInt16LE(cursor + 30);
    const commentLen = buf.readUInt16LE(cursor + 32);
    const localHeaderOffset = buf.readUInt32LE(cursor + 42);
    const name = buf.subarray(cursor + 46, cursor + 46 + nameLen).toString("utf8");
    cursor += 46 + nameLen + extraLen + commentLen;

    if (localHeaderOffset + 30 > buf.length || buf.readUInt32LE(localHeaderOffset) !== LOCAL_SIG) {
      throw new Error(`Invalid ZIP: corrupt local header for ${name}`);
    }
    const localNameLen = buf.readUInt16LE(localHeaderOffset + 26);
    const localExtraLen = buf.readUInt16LE(localHeaderOffset + 28);
    const dataStart = localHeaderOffset + 30 + localNameLen + localExtraLen;
    const raw = buf.subarray(dataStart, dataStart + compressedSize);

    if (method === 0) {
      entries.set(name, Buffer.from(raw));
    } else if (method === 8) {
      entries.set(name, inflateRawSync(raw));
    } else {
      throw new Error(`Unsupported ZIP compression method ${method} for ${name}`);
    }
  }
  return entries;
}

/** Convert an Excel column reference like "A", "Z", "AA" into a 0-based index. */
export function columnLettersToIndex(letters) {
  let index = 0;
  for (const ch of letters.toUpperCase()) {
    index = index * 26 + (ch.charCodeAt(0) - 64);
  }
  return index - 1;
}

function extractTextRuns(xml) {
  const parts = [];
  for (const match of xml.matchAll(/<t(?:\s[^>]*)?>([\s\S]*?)<\/t>/g)) {
    parts.push(decodeXmlEntities(match[1]));
  }
  return parts.join("");
}

function parseSharedStrings(xml) {
  const strings = [];
  for (const match of xml.matchAll(/<si(?:\s[^>]*)?>([\s\S]*?)<\/si>/g)) {
    strings.push(extractTextRuns(match[1]));
  }
  return strings;
}

function parseWorksheetRows(xml, sharedStrings) {
  const rows = [];
  for (const rowMatch of xml.matchAll(/<row(?:\s[^>]*)?>([\s\S]*?)<\/row>/g)) {
    const rowContent = rowMatch[1];
    const row = [];
    let nextCol = 0;
    for (const cellMatch of rowContent.matchAll(/<c\b([^>]*?)(?:\/>|>([\s\S]*?)<\/c>)/g)) {
      const attrs = parseAttributes(cellMatch[1]);
      const inner = cellMatch[2] ?? "";
      const refMatch = /^([A-Z]+)\d+$/i.exec(attrs.r ?? "");
      const colIndex = refMatch ? columnLettersToIndex(refMatch[1]) : nextCol;
      nextCol = colIndex + 1;
      while (row.length < colIndex) row.push("");

      let value = "";
      if (attrs.t === "inlineStr") {
        value = extractTextRuns(inner);
      } else {
        const vMatch = /<v(?:\s[^>]*)?>([\s\S]*?)<\/v>/.exec(inner);
        if (vMatch) {
          const raw = decodeXmlEntities(vMatch[1]);
          if (attrs.t === "s") {
            value = sharedStrings[Number.parseInt(raw, 10)] ?? "";
          } else {
            value = raw;
          }
        }
      }
      row[colIndex] = value;
    }
    rows.push(row);
  }
  return rows;
}

/**
 * Parse an .xlsx buffer and return a Map<sheetName, string[][]> of all worksheets.
 */
export function readXlsxSheets(buffer) {
  const entries = unzipEntries(buffer);
  const workbookXml = entries.get("xl/workbook.xml")?.toString("utf8");
  const relsXml = entries.get("xl/_rels/workbook.xml.rels")?.toString("utf8");
  if (!workbookXml || !relsXml) {
    throw new Error("Invalid XLSX: missing xl/workbook.xml or xl/_rels/workbook.xml.rels");
  }

  const sharedStringsXml = entries.get("xl/sharedStrings.xml")?.toString("utf8");
  const sharedStrings = sharedStringsXml ? parseSharedStrings(sharedStringsXml) : [];

  const relTargets = new Map();
  for (const match of relsXml.matchAll(/<Relationship\b([^>]*?)\/>/g)) {
    const attrs = parseAttributes(match[1]);
    if (attrs.Id && attrs.Target) {
      const target = attrs.Target.replace(/^\/+/, "");
      relTargets.set(attrs.Id, target.startsWith("xl/") ? target : `xl/${target}`);
    }
  }

  const sheets = new Map();
  for (const match of workbookXml.matchAll(/<sheet\b([^>]*?)\/>/g)) {
    const attrs = parseAttributes(match[1]);
    const relId = attrs["r:id"];
    const target = relId ? relTargets.get(relId) : null;
    if (!attrs.name || !target) continue;
    const sheetXml = entries.get(target)?.toString("utf8");
    if (!sheetXml) continue;
    sheets.set(attrs.name, parseWorksheetRows(sheetXml, sharedStrings));
  }
  return sheets;
}
