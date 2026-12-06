/** Minimal RFC 4180 CSV parser/serializer (quotes, escaped quotes, CRLF, BOM). */
export function parseCsv(text: string, delimiter?: string): string[][] {
  const src = text.replace(/^﻿/, "");
  const firstLine = src.slice(0, src.search(/\r?\n|$/));
  const d = delimiter ?? ((firstLine.match(/;/g)?.length ?? 0) > (firstLine.match(/,/g)?.length ?? 0) ? ";" : ",");
  const rows: string[][] = [];
  let row: string[] = [], field = "", i = 0, quoted = false;
  while (i < src.length) {
    const ch = src[i];
    if (quoted) {
      if (ch === '"') { if (src[i + 1] === '"') { field += '"'; i += 2; continue; } quoted = false; i++; continue; }
      field += ch; i++; continue;
    }
    if (ch === '"' && field === "") { quoted = true; i++; continue; }
    if (ch === d) { row.push(field); field = ""; i++; continue; }
    if (ch === "\r" || ch === "\n") {
      row.push(field); field = ""; rows.push(row); row = [];
      i += ch === "\r" && src[i + 1] === "\n" ? 2 : 1; continue;
    }
    field += ch; i++;
  }
  if (field !== "" || row.length) { row.push(field); rows.push(row); }
  return rows.filter((r) => r.some((c) => c.trim() !== ""));
}

/** Serialize; neutralises spreadsheet formula injection (=,+,-,@ prefixes). */
export function toCsv(rows: (string | number | null | undefined)[][]): string {
  const cell = (v: string | number | null | undefined) => {
    let s = v == null ? "" : String(v);
    if (/^[=+\-@\t\r]/.test(s) && !/^-?\d+(\.\d+)?$/.test(s)) s = `'${s}`;
    return /[",\r\n]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
  };
  return "﻿" + rows.map((r) => r.map(cell).join(",")).join("\r\n") + "\r\n";
}

export const IMPORT_COLUMNS = ["full_name", "email", "phone", "tags", "setter_email", "closer_email", "utm_source", "utm_medium", "utm_campaign", "channel"] as const;
export type ImportRow = Partial<Record<(typeof IMPORT_COLUMNS)[number], string>>;

const ALIASES: Record<string, (typeof IMPORT_COLUMNS)[number]> = {
  name: "full_name", "full name": "full_name", fullname: "full_name", nombre: "full_name", "nombre completo": "full_name",
  "e-mail": "email", correo: "email", "phone number": "phone", telefono: "phone", "teléfono": "phone", whatsapp: "phone",
  setter: "setter_email", closer: "closer_email", source: "utm_source",
};

/** Map header row → known columns. Returns rows + which headers were ignored. */
export function rowsFromCsv(table: string[][]): { rows: ImportRow[]; ignored: string[]; missingName: boolean } {
  const [head = [], ...body] = table;
  const keys = head.map((h) => {
    const k = h.trim().toLowerCase().replace(/[_\s]+/g, (m) => (m.includes("_") ? "_" : " "));
    return (IMPORT_COLUMNS as readonly string[]).includes(k.replace(/ /g, "_")) ? (k.replace(/ /g, "_") as (typeof IMPORT_COLUMNS)[number]) : ALIASES[k] ?? null;
  });
  const rows = body.map((r) => {
    const o: ImportRow = {};
    keys.forEach((k, i) => { if (k && r[i]?.trim()) o[k] = r[i].trim(); });
    return o;
  });
  return { rows, ignored: head.filter((_, i) => !keys[i]), missingName: !keys.includes("full_name") };
}
