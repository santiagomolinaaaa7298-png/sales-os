import { describe, expect, it } from "vitest";
import { parseCsv, rowsFromCsv, toCsv } from "./csv";

describe("csv", () => {
  it("parses quotes, escaped quotes, CRLF, BOM and blank lines", () => {
    expect(parseCsv('﻿a,b\r\n"x, y","say ""hi"""\r\n\r\n"multi\nline",2')).toEqual([["a", "b"], ["x, y", 'say "hi"'], ["multi\nline", "2"]]);
  });
  it("detects semicolon delimiter", () => {
    expect(parseCsv("name;email\nAna;a@x.com")).toEqual([["name", "email"], ["Ana", "a@x.com"]]);
  });
  it("round-trips and blocks formula injection", () => {
    const out = toCsv([["n", "v"], ["=HYPERLINK(1)", "-5"], ['a"b', "+1 555"]]);
    expect(parseCsv(out)).toEqual([["n", "v"], ["'=HYPERLINK(1)", "-5"], ['a"b', "'+1 555"]]);
  });
  it("maps headers and aliases", () => {
    const r = rowsFromCsv(parseCsv("Nombre,Correo,Teléfono,Closer Email,foo\nAna,a@x.com,123,c@x.com,bar"));
    expect(r.rows).toEqual([{ full_name: "Ana", email: "a@x.com", phone: "123", closer_email: "c@x.com" }]);
    expect(r.ignored).toEqual(["foo"]);
    expect(r.missingName).toBe(false);
  });
});
