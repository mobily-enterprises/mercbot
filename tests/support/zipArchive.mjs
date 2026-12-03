import { crc32, deflateRawSync } from "node:zlib";

// .zip archives made by hand, for tests of what reads one (an .xlsx is one): each part deflated, and its headers saying
// the size it unpacks to, which a test may give falsely (`declared`), as a zip bomb's do.

/**
 * A .zip of `parts`, each `{ name, text, declared?, unlisted? }`: `text` deflated, its headers (local and central) saying
 * it unpacks to `declared` bytes (its real size unless given). An `unlisted` part is in the archive but not in its
 * directory, which a reader going through the archive from its start finds all the same.
 * @param {{ name: string, text: string, declared?: number, unlisted?: boolean }[]} parts
 */
export function zipOf(parts) {
  const locals = [];
  const centrals = [];
  let offset = 0;
  for (const { name, text, declared, unlisted = false } of parts) {
    const data = Buffer.from(text);
    const packed = deflateRawSync(data);
    const nameBytes = Buffer.from(name);
    const sizes = (header, at) => {
      header.writeUInt32LE(crc32(data), at);
      header.writeUInt32LE(packed.length, at + 4);
      header.writeUInt32LE(declared ?? data.length, at + 8);
      header.writeUInt16LE(nameBytes.length, at + 12);
    };
    const local = Buffer.alloc(30);
    local.writeUInt32LE(0x04034b50, 0);
    local.writeUInt16LE(20, 4);
    local.writeUInt16LE(8, 8);
    local.writeUInt16LE(0x21, 12);
    sizes(local, 14);
    const central = Buffer.alloc(46);
    central.writeUInt32LE(0x02014b50, 0);
    central.writeUInt16LE(20, 4);
    central.writeUInt16LE(20, 6);
    central.writeUInt16LE(8, 10);
    central.writeUInt16LE(0x21, 14);
    sizes(central, 16);
    central.writeUInt32LE(offset, 42);
    locals.push(local, nameBytes, packed);
    if (!unlisted) centrals.push(central, nameBytes);
    offset += local.length + nameBytes.length + packed.length;
  }
  const directory = Buffer.concat(centrals);
  const end = Buffer.alloc(22);
  end.writeUInt32LE(0x06054b50, 0);
  const listed = parts.filter((part) => !part.unlisted).length;
  end.writeUInt16LE(listed, 8);
  end.writeUInt16LE(listed, 10);
  end.writeUInt32LE(directory.length, 12);
  end.writeUInt32LE(offset, 16);
  return Buffer.concat([...locals, directory, end]);
}

const MAIN = "http://schemas.openxmlformats.org/spreadsheetml/2006/main";
const RELATIONSHIPS = "http://schemas.openxmlformats.org/officeDocument/2006/relationships";

/**
 * The parts of an .xlsx with one sheet, `name`, whose first cell says `cell`; `declared` gives the sheet's headers a
 * false unpacked size.
 * @param {{ name: string, cell: string, declared?: number }} sheet
 */
export function xlsxParts({ name, cell, declared }) {
  return [
    { name: "xl/workbook.xml", text: `<workbook xmlns="${MAIN}" xmlns:r="${RELATIONSHIPS}"><sheets><sheet name="${name}" sheetId="1" r:id="rId1"/></sheets></workbook>` },
    {
      name: "xl/_rels/workbook.xml.rels",
      text: `<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rId1" Type="${RELATIONSHIPS}/worksheet" Target="worksheets/sheet1.xml"/></Relationships>`
    },
    {
      name: "xl/worksheets/sheet1.xml",
      text: `<worksheet xmlns="${MAIN}"><sheetData><row r="1"><c r="A1" t="inlineStr"><is><t>${cell}</t></is></c></row></sheetData></worksheet>`,
      declared
    }
  ];
}
