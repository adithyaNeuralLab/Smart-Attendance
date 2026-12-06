/**
 * Formula-Injection-Safe CSV Builder (RFC 4180 + OWASP CSV Injection Defense)
 */

const FORMULA_PREFIX_RE = /^[=+\-@\t\r]/;

function escapeCsvCell(value) {
  if (value === null || value === undefined) return '';
  let str = String(value);

  // Neutralize spreadsheet formula injection (=, +, -, @, tab, CR)
  if (FORMULA_PREFIX_RE.test(str)) {
    str = `'${str}`;
  }

  // Quote if contains comma, double-quote, or newline
  if (/[",\r\n]/.test(str)) {
    str = `"${str.replace(/"/g, '""')}"`;
  }
  return str;
}

function toCsv(headers, rows) {
  const headerLine = headers.map(escapeCsvCell).join(',');
  const dataLines = rows.map((row) => row.map(escapeCsvCell).join(','));
  // Prepend UTF-8 BOM so Microsoft Excel opens UTF-8 characters cleanly
  return `\uFEFF${[headerLine, ...dataLines].join('\r\n')}\r\n`;
}

module.exports = {
  escapeCsvCell,
  toCsv
};
