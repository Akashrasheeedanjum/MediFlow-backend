/**
 * CSV reading and writing (RFC 4180). Writing quotes every text and defuses values a spreadsheet
 * would run as a formula (starting with =, +, -, @, tab or carriage return) with a leading
 * apostrophe. Reading needs valid UTF-8 and detects a comma, semicolon or tab delimiter.
 */

export type CsvValue = string | number | boolean | null | undefined;

/** The byte order mark: Excel needs it to read a CSV as UTF-8. */
export const BOM = String.fromCharCode(0xfeff);

const FORMULA_START = /^[=+\-@\t\r]/;

export function csvCell(value: CsvValue): string {
  if (value === null || value === undefined) return '';
  if (typeof value === 'number') return Number.isFinite(value) ? String(value) : '';
  if (typeof value === 'boolean') return value ? 'true' : 'false';
  const text = FORMULA_START.test(value) ? `'${value}` : value;
  return `"${text.replace(/"/g, '""')}"`;
}

export const csvRow = (values: readonly CsvValue[]): string =>
  `${values.map(csvCell).join(',')}\r\n`;

export class CsvError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'CsvError';
  }
}

/** Text of a CSV file. Throws for anything that is not UTF-8 text. */
export function decodeCsv(data: Buffer): string {
  let text: string;
  try {
    text = new TextDecoder('utf-8', { fatal: true }).decode(data);
  } catch {
    throw new CsvError('The file is not UTF-8 text. Save it as "CSV UTF-8"');
  }
  if (text.includes('\u0000')) throw new CsvError('The file is not a text file');
  return text.startsWith(BOM) ? text.slice(1) : text;
}

function delimiterOf(text: string): string {
  const firstLine = text.slice(0, text.search(/\r?\n|$/));
  const counts = [',', ';', '\t'].map((d) => [d, firstLine.split(d).length] as const);
  return counts.reduce((best, next) => (next[1] > best[1] ? next : best))[0];
}

/** Rows of cells. Stops with an error beyond `maxRows` rows. */
export function parseCsv(text: string, maxRows: number): string[][] {
  const delimiter = delimiterOf(text);
  const rows: string[][] = [];
  let row: string[] = [];
  let cell = '';
  let quoted = false;
  let i = 0;
  const endRow = () => {
    row.push(cell);
    rows.push(row);
    row = [];
    cell = '';
    if (rows.length > maxRows) throw new CsvError('Too many rows');
  };
  while (i < text.length) {
    const char = text[i]!;
    if (quoted) {
      if (char === '"') {
        if (text[i + 1] === '"') {
          cell += '"';
          i += 2;
          continue;
        }
        quoted = false;
      } else cell += char;
      i++;
      continue;
    }
    if (char === '"' && cell === '') quoted = true;
    else if (char === delimiter) {
      row.push(cell);
      cell = '';
    } else if (char === '\r' && text[i + 1] === '\n') {
      endRow();
      i++;
    } else if (char === '\n' || char === '\r') endRow();
    else cell += char;
    i++;
  }
  if (quoted) throw new CsvError('A quoted value is not closed');
  if (cell !== '' || row.length > 0) endRow();
  return rows;
}
