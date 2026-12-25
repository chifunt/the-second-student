import { readFileSync } from "node:fs";
import { inflateRawSync } from "node:zlib";

// Minimal, dependency-free reader for the weighted-data workbook. It reads the
// zip central directory, inflates the XML parts it needs, and returns each
// table's Total-column rows as { label, count, share }.

function readZipEntries(buffer) {
  const eocd = buffer.lastIndexOf(Buffer.from([0x50, 0x4b, 0x05, 0x06]));

  if (eocd < 0) {
    throw new Error("Not a zip archive");
  }

  const entryCount = buffer.readUInt16LE(eocd + 10);
  let offset = buffer.readUInt32LE(eocd + 16);
  const entries = new Map();

  for (let index = 0; index < entryCount; index += 1) {
    const method = buffer.readUInt16LE(offset + 10);
    const compressedSize = buffer.readUInt32LE(offset + 20);
    const nameLength = buffer.readUInt16LE(offset + 28);
    const extraLength = buffer.readUInt16LE(offset + 30);
    const commentLength = buffer.readUInt16LE(offset + 32);
    const localOffset = buffer.readUInt32LE(offset + 42);
    const name = buffer.toString("utf8", offset + 46, offset + 46 + nameLength);
    const localNameLength = buffer.readUInt16LE(localOffset + 26);
    const localExtraLength = buffer.readUInt16LE(localOffset + 28);
    const start = localOffset + 30 + localNameLength + localExtraLength;
    const data = buffer.subarray(start, start + compressedSize);

    entries.set(name, method === 8 ? inflateRawSync(data) : data);
    offset += 46 + nameLength + extraLength + commentLength;
  }

  return entries;
}

function decodeXml(text) {
  return text
    .replace(/&lt;/g, "<")
    .replace(/&gt;/g, ">")
    .replace(/&quot;/g, '"')
    .replace(/&apos;/g, "'")
    .replace(/&amp;/g, "&");
}

function readSharedStrings(xml) {
  return [...xml.matchAll(/<si>([\s\S]*?)<\/si>/g)].map(([, item]) =>
    decodeXml([...item.matchAll(/<t[^>]*>([\s\S]*?)<\/t>/g)].map(([, t]) => t).join("")),
  );
}

function readSheetRows(xml, sharedStrings) {
  return [...xml.matchAll(/<row[^>]*>([\s\S]*?)<\/row>/g)].map(([, row]) => {
    const cells = {};

    for (const [, attrs, body] of row.matchAll(/<c ([^>]*?)(?:\/>|>([\s\S]*?)<\/c>)/g)) {
      const ref = attrs.match(/r="([A-Z]+)\d+"/)?.[1];
      const type = attrs.match(/t="([^"]+)"/)?.[1];
      const value = body?.match(/<v>([\s\S]*?)<\/v>/)?.[1];

      if (ref && value !== undefined) {
        cells[ref] = type === "s" ? sharedStrings[Number(value)] : value;
      }
    }

    return cells;
  });
}

export function readWorkbookTables(path) {
  const entries = readZipEntries(readFileSync(path));
  const text = (name) => entries.get(name)?.toString("utf8") ?? "";
  const sharedStrings = readSharedStrings(text("xl/sharedStrings.xml"));
  const relTargets = new Map(
    [
      ...text("xl/_rels/workbook.xml.rels").matchAll(
        /Id="([^"]+)"[^>]*Target="([^"]+)"/g,
      ),
    ].map(([, id, target]) => [id, target.replace(/^\/?(xl\/)?/, "xl/")]),
  );
  const tables = new Map();

  for (const [, name, relId] of text("xl/workbook.xml").matchAll(
    /<sheet [^>]*name="([^"]+)"[^>]*r:id="([^"]+)"/g,
  )) {
    const rows = readSheetRows(text(relTargets.get(relId)), sharedStrings);
    const totals = [];

    // Each answer row carries its label and weighted count in columns B/C;
    // the next row carries the Total-column share.
    rows.forEach((row, index) => {
      const share = Number(rows[index + 1]?.C);

      if (row.B && row.C && !row.B.startsWith("Unweighted") && row.B !== "Total") {
        if (!Number.isNaN(share) && share <= 1 && !rows[index + 1]?.B) {
          totals.push({ label: decodeXml(row.B).trim(), count: Number(row.C), share });
        }
      }
    });

    tables.set(decodeXml(name), { question: rows[3]?.B ?? "", rows: totals });
  }

  return tables;
}
