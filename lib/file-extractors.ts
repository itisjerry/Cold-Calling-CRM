// Converts any incoming file (CSV / XLSX / PDF / raw text) into a single
// concatenated text blob that the Claude-powered extractor can chew through.
// Server-only.

import * as XLSX from "xlsx";

export type ParsedFile = {
  filename: string;
  kind: "csv" | "xlsx" | "pdf" | "text" | "unknown";
  text: string;        // newline-joined rows or extracted body
  rowEstimate: number; // best guess at how many lead-rows are in here
};

function detectKind(filename: string, mime?: string): ParsedFile["kind"] {
  const f = filename.toLowerCase();
  if (f.endsWith(".csv") || mime === "text/csv") return "csv";
  if (f.endsWith(".xlsx") || f.endsWith(".xls") || mime?.includes("spreadsheet")) return "xlsx";
  if (f.endsWith(".pdf") || mime === "application/pdf") return "pdf";
  if (f.endsWith(".txt") || mime?.startsWith("text/")) return "text";
  return "unknown";
}

// Turn an XLSX (or XLS) Buffer into a flat text dump of every sheet's rows.
function xlsxToText(buf: Buffer): { text: string; rows: number } {
  const wb = XLSX.read(buf, { type: "buffer" });
  let combined = "";
  let totalRows = 0;
  for (const sheetName of wb.SheetNames) {
    const sheet = wb.Sheets[sheetName];
    const rows: any[][] = XLSX.utils.sheet_to_json(sheet, { header: 1, defval: "" }) as any[][];
    if (!rows.length) continue;
    combined += `--- sheet: ${sheetName} ---\n`;
    for (const r of rows) {
      combined += r.map((v: any) => (v == null ? "" : String(v))).join("\t") + "\n";
      totalRows++;
    }
    combined += "\n";
  }
  return { text: combined.trim(), rows: totalRows };
}

async function pdfToText(buf: Buffer): Promise<{ text: string; rows: number }> {
  // Dynamic require — pdf-parse pulls in a Node-only dep that we don't want
  // bundled into the edge.
  const pdfParseMod: any = await import("pdf-parse/lib/pdf-parse.js" as any); // the package root reads a test PDF from disk when bundled
  const pdfParse = pdfParseMod.default ?? pdfParseMod;
  const out = await pdfParse(buf);
  const text: string = (out?.text ?? "").trim();
  // Estimate: a row per 80 chars (rough). The extractor cares about actual content, not this guess.
  return { text, rows: Math.max(1, Math.ceil(text.length / 80)) };
}

export async function parseUploadedFile(filename: string, mime: string | undefined, buf: Buffer): Promise<ParsedFile> {
  const kind = detectKind(filename, mime);
  try {
    if (kind === "csv" || kind === "text" || kind === "unknown") {
      const text = buf.toString("utf8").trim();
      const rows = text.split(/\r?\n/).length;
      return { filename, kind: kind === "unknown" ? "text" : kind, text, rowEstimate: rows };
    }
    if (kind === "xlsx") {
      const { text, rows } = xlsxToText(buf);
      return { filename, kind, text, rowEstimate: rows };
    }
    if (kind === "pdf") {
      const { text, rows } = await pdfToText(buf);
      return { filename, kind, text, rowEstimate: rows };
    }
  } catch (err: any) {
    // Return as text fallback so the AI still sees something usable.
    return { filename, kind: "text", text: buf.toString("utf8"), rowEstimate: 1 };
  }
  return { filename, kind: "unknown", text: "", rowEstimate: 0 };
}
