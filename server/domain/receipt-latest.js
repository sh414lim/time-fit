export async function loadLatestReceiptLines(documentId, rest) {
  const rows = await rest(`timefit_user_receipt_extractions?document_id=eq.${encodeURIComponent(documentId)}&select=id,normalized_header&order=created_at.desc,id.desc&limit=1`);
  return loadReceiptLines(documentId, rows[0], rest);
}

export async function loadReceiptLines(documentId, extraction, rest) {
  if (!extraction) return [];
  const lines = await rest(`timefit_user_receipt_line_items?document_id=eq.${encodeURIComponent(documentId)}&extraction_id=eq.${encodeURIComponent(extraction.id)}&select=*&order=line_number.asc&limit=200`);
  const extractedItems = extraction.normalized_header?.lineItems;
  if (!Array.isArray(extractedItems)) return lines;
  const itemsByNumber = new Map(extractedItems.map(item => [item?.lineNumber, item]));
  return lines.map(line => {
    const item = itemsByNumber.get(line.line_number);
    if (!item) return line;
    return { ...line, supply_amount: item.supplyAmount ?? null, vat_amount: item.vatAmount ?? null };
  });
}

// Preserve analysis history; display only rows from the newest persisted analysis.
export function latestReceiptLines(lines, extractions) {
  const latest = new Map();
  for (const e of [...extractions].sort((a,b)=>String(b.created_at).localeCompare(String(a.created_at)) || String(b.id).localeCompare(String(a.id)))) {
    if (!latest.has(e.document_id)) latest.set(e.document_id, e.id);
  }
  return lines.filter(line => line.extraction_id === latest.get(line.document_id));
}
