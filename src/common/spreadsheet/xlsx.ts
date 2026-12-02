import { isZip, writeZip, ZipError, ZipReader } from './zip';

/**
 * Reads the first worksheet of an XLSX file as text cells, and writes simple workbooks. No XML
 * library: the few elements needed are matched directly, entities are decoded by hand and any
 * DOCTYPE is refused, so external entities can never be resolved. Formulas are never evaluated;
 * the value Excel cached for them is used as data.
 */

export type SheetRows = string[][];

const PART_LIMIT = 40 * 1024 * 1024;
const MAX_COLUMNS = 200;

export class SheetError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'SheetError';
  }
}

const decode = (text: string): string =>
  text.replace(/&(#x[0-9a-fA-F]+|#\d+|lt|gt|amp|quot|apos);/g, (_, entity: string) => {
    if (entity === 'lt') return '<';
    if (entity === 'gt') return '>';
    if (entity === 'amp') return '&';
    if (entity === 'quot') return '"';
    if (entity === 'apos') return "'";
    const code = entity[1] === 'x' ? parseInt(entity.slice(2), 16) : parseInt(entity.slice(1), 10);
    return code > 0 && code <= 0x10ffff ? String.fromCodePoint(code) : '';
  });

const escape = (text: string): string =>
  text
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    // Characters XML 1.0 does not allow.
    // eslint-disable-next-line no-control-regex
    .replace(/[\u0000-\u0008\u000B\u000C\u000E-\u001F]/g, '');

function part(zip: ZipReader, name: string): string | null {
  const text = zip.text(name, PART_LIMIT);
  if (text !== null && /<!DOCTYPE|<!ENTITY/i.test(text)) {
    throw new SheetError('The file contains a document type declaration');
  }
  return text;
}

const attr = (tag: string, name: string): string | null => {
  const match = new RegExp(`\\s${name}="([^"]*)"`).exec(tag);
  return match ? decode(match[1]!) : null;
};

/** All text of the <t> elements in a fragment, phonetic runs left out. */
const textOf = (fragment: string): string =>
  [...fragment.replace(/<rPh\b[\s\S]*?<\/rPh>/g, '').matchAll(/<t(?:\s[^>]*)?>([\s\S]*?)<\/t>/g)]
    .map((m) => decode(m[1]!))
    .join('');

/** Excel stores numbers as doubles; 15 significant digits give back what was typed. */
export function numberText(raw: string): string {
  const value = Number(raw);
  if (!Number.isFinite(value)) return raw;
  const text = String(Number(value.toPrecision(15)));
  return /e/i.test(text) ? raw : text;
}

const columnIndex = (ref: string): number => {
  const letters = /^([A-Z]+)/.exec(ref)?.[1] ?? '';
  let index = 0;
  for (const letter of letters) index = index * 26 + (letter.charCodeAt(0) - 64);
  return index - 1;
};

export function readXlsx(data: Buffer, maxRows: number): SheetRows {
  if (!isZip(data)) throw new SheetError('Not an XLSX file');
  let zip: ZipReader;
  try {
    zip = new ZipReader(data);
  } catch (error) {
    throw new SheetError(error instanceof ZipError ? error.message : 'Not an XLSX file');
  }
  try {
    const workbook = part(zip, 'xl/workbook.xml');
    if (!zip.has('[Content_Types].xml') || workbook === null) {
      throw new SheetError('Not an XLSX workbook');
    }
    const firstSheet = /<sheet\b[^>]*>/.exec(workbook)?.[0];
    const relId = firstSheet ? (attr(firstSheet, 'r:id') ?? attr(firstSheet, 'id')) : null;
    const rels = part(zip, 'xl/_rels/workbook.xml.rels') ?? '';
    let target = 'worksheets/sheet1.xml';
    for (const tag of rels.match(/<Relationship\b[^>]*>/g) ?? []) {
      if (relId && attr(tag, 'Id') === relId) target = attr(tag, 'Target') ?? target;
    }
    const path = target.startsWith('/') ? target.slice(1) : `xl/${target.replace(/^\.\//, '')}`;
    const sheet = part(zip, path);
    if (sheet === null) throw new SheetError('The workbook has no worksheet');

    const shared: string[] = [];
    const strings = part(zip, 'xl/sharedStrings.xml');
    for (const si of strings?.matchAll(/<si\b[^>]*>([\s\S]*?)<\/si>/g) ?? []) {
      shared.push(textOf(si[1]!));
    }

    const rows: SheetRows = [];
    let nextRow = 0;
    for (const row of sheet.matchAll(/<row\b([^>]*?)(?:\/>|>([\s\S]*?)<\/row>)/g)) {
      const number = attr(row[1]!, 'r');
      const rowIndex = number ? Number(number) - 1 : nextRow;
      nextRow = rowIndex + 1;
      // Header plus data rows; blank rows below are ignored later.
      if (rowIndex > maxRows + 1000) throw new SheetError('Too many rows');
      const cells: string[] = [];
      let nextColumn = 0;
      for (const cell of (row[2] ?? '').matchAll(/<c\b([^>]*?)(?:\/>|>([\s\S]*?)<\/c>)/g)) {
        const ref = attr(cell[1]!, 'r');
        const column = ref ? columnIndex(ref) : nextColumn;
        nextColumn = column + 1;
        if (column >= MAX_COLUMNS) continue;
        const type = attr(cell[1]!, 't');
        const body = cell[2] ?? '';
        const v = /<v>([\s\S]*?)<\/v>/.exec(body)?.[1];
        let value = '';
        if (type === 's') value = shared[Number(v)] ?? '';
        else if (type === 'inlineStr') value = textOf(body);
        else if (type === 'str' || type === 'e') value = v === undefined ? '' : decode(v);
        else if (type === 'b') value = v === '1' ? 'TRUE' : v === '0' ? 'FALSE' : '';
        else value = v === undefined ? '' : numberText(decode(v));
        cells[column] = value;
      }
      rows[rowIndex] = Array.from(cells, (c) => c ?? '');
    }
    return Array.from(rows, (r) => r ?? []);
  } catch (error) {
    if (error instanceof SheetError) throw error;
    throw new SheetError(error instanceof ZipError ? error.message : 'The file cannot be read');
  }
}

export interface SheetSpec {
  readonly name: string;
  readonly rows: readonly (readonly (string | number | null)[])[];
  /** Widths in characters, per column. */
  readonly widths?: readonly number[];
  /** Columns (zero-based) formatted as text, so Excel keeps leading zeros and long codes. */
  readonly textColumns?: readonly number[];
  /** The first row is a bold, frozen header. */
  readonly header?: boolean;
}

const columnName = (index: number): string => {
  let name = '';
  for (let n = index + 1; n > 0; n = Math.floor((n - 1) / 26)) {
    name = String.fromCharCode(65 + ((n - 1) % 26)) + name;
  }
  return name;
};

function sheetXml(spec: SheetSpec): string {
  const text = new Set(spec.textColumns ?? []);
  const rows = spec.rows
    .map((row, r) => {
      const cells = row
        .map((value, c) => {
          if (value === null || value === '') return '';
          const ref = `${columnName(c)}${r + 1}`;
          const style = spec.header && r === 0 ? ' s="1"' : text.has(c) ? ' s="2"' : '';
          return typeof value === 'number'
            ? `<c r="${ref}"${style}><v>${value}</v></c>`
            : `<c r="${ref}"${style} t="inlineStr"><is><t xml:space="preserve">${escape(value)}</t></is></c>`;
        })
        .join('');
      return `<row r="${r + 1}">${cells}</row>`;
    })
    .join('');
  const count = Math.max(...spec.rows.map((r) => r.length), 1);
  const cols = Array.from({ length: count }, (_, c) => {
    const width = spec.widths?.[c] ?? 18;
    const style = text.has(c) ? ' style="2"' : '';
    return `<col min="${c + 1}" max="${c + 1}" width="${width}" customWidth="1"${style}/>`;
  }).join('');
  const pane = spec.header
    ? '<sheetViews><sheetView workbookViewId="0"><pane ySplit="1" topLeftCell="A2" activePane="bottomLeft" state="frozen"/></sheetView></sheetViews>'
    : '';
  return `<?xml version="1.0" encoding="UTF-8" standalone="yes"?><worksheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main">${pane}<cols>${cols}</cols><sheetData>${rows}</sheetData></worksheet>`;
}

/** A workbook with the given sheets: header style bold, text columns formatted as text. */
export function writeXlsx(sheets: readonly SheetSpec[]): Buffer {
  const ns = 'http://schemas.openxmlformats.org/officeDocument/2006/relationships';
  const files = [
    {
      name: '[Content_Types].xml',
      content: `<?xml version="1.0" encoding="UTF-8" standalone="yes"?><Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types"><Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/><Default Extension="xml" ContentType="application/xml"/><Override PartName="/xl/workbook.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.sheet.main+xml"/><Override PartName="/xl/styles.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.styles+xml"/>${sheets.map((_, i) => `<Override PartName="/xl/worksheets/sheet${i + 1}.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.worksheet+xml"/>`).join('')}</Types>`,
    },
    {
      name: '_rels/.rels',
      content: `<?xml version="1.0" encoding="UTF-8" standalone="yes"?><Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rId1" Type="${ns}/officeDocument" Target="xl/workbook.xml"/></Relationships>`,
    },
    {
      name: 'xl/workbook.xml',
      content: `<?xml version="1.0" encoding="UTF-8" standalone="yes"?><workbook xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main" xmlns:r="${ns}"><sheets>${sheets.map((s, i) => `<sheet name="${escape(s.name)}" sheetId="${i + 1}" r:id="rId${i + 1}"/>`).join('')}</sheets></workbook>`,
    },
    {
      name: 'xl/_rels/workbook.xml.rels',
      content: `<?xml version="1.0" encoding="UTF-8" standalone="yes"?><Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">${sheets.map((_, i) => `<Relationship Id="rId${i + 1}" Type="${ns}/worksheet" Target="worksheets/sheet${i + 1}.xml"/>`).join('')}<Relationship Id="rId${sheets.length + 1}" Type="${ns}/styles" Target="styles.xml"/></Relationships>`,
    },
    {
      name: 'xl/styles.xml',
      content: `<?xml version="1.0" encoding="UTF-8" standalone="yes"?><styleSheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main"><fonts count="2"><font><sz val="11"/><name val="Calibri"/></font><font><b/><sz val="11"/><name val="Calibri"/></font></fonts><fills count="2"><fill><patternFill patternType="none"/></fill><fill><patternFill patternType="gray125"/></fill></fills><borders count="1"><border/></borders><cellStyleXfs count="1"><xf numFmtId="0" fontId="0" fillId="0" borderId="0"/></cellStyleXfs><cellXfs count="3"><xf numFmtId="0" fontId="0" fillId="0" borderId="0" xfId="0"/><xf numFmtId="49" fontId="1" fillId="0" borderId="0" xfId="0" applyFont="1" applyNumberFormat="1"/><xf numFmtId="49" fontId="0" fillId="0" borderId="0" xfId="0" applyNumberFormat="1"/></cellXfs></styleSheet>`,
    },
    ...sheets.map((sheet, i) => ({
      name: `xl/worksheets/sheet${i + 1}.xml`,
      content: sheetXml(sheet),
    })),
  ];
  return writeZip(files);
}
