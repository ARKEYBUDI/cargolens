export function parseNullableNumber(raw) {
  if (raw === null || raw === undefined) return null;
  const str = String(raw).trim();
  if (str === "" || str.toLowerCase() === "null") return null;
  const num = Number(str);
  return Number.isFinite(num) ? num : null;
}

export function parseBool(raw) {
  if (typeof raw === "boolean") return raw;
  const str = String(raw || "").trim().toLowerCase();
  return str === "true" || str === "1" || str === "yes";
}

function splitCsvLine(line) {
  const result = [];
  let current = "";
  let inQuotes = false;
  for (let i = 0; i < line.length; i += 1) {
    const ch = line[i];
    if (ch === '"' && line[i + 1] === '"') {
      current += '"';
      i += 1;
    } else if (ch === '"') {
      inQuotes = !inQuotes;
    } else if (ch === "," && !inQuotes) {
      result.push(current);
      current = "";
    } else {
      current += ch;
    }
  }
  result.push(current);
  return result;
}

export function normalizeImportedItem(raw, index) {
  const fallbackId = `C${String(index + 1).padStart(3, "0")}`;
  const id = String(raw.id ?? fallbackId).trim() || fallbackId;
  const name = String(raw.name ?? id).trim() || id;
  const qtyRaw = parseNullableNumber(raw.qty);
  const maxStackRaw = parseNullableNumber(raw.max_stack);

  return {
    id,
    name,
    qty: qtyRaw !== null ? Math.trunc(qtyRaw) : 1,
    length_cm: parseNullableNumber(raw.length_cm),
    width_cm: parseNullableNumber(raw.width_cm),
    height_cm: parseNullableNumber(raw.height_cm),
    weight_kg: parseNullableNumber(raw.weight_kg),
    category: String(raw.category || "general").trim().toLowerCase() || "general",
    fragile: parseBool(raw.fragile),
    max_stack: maxStackRaw !== null ? Math.max(0, Math.trunc(maxStackRaw)) : 2,
  };
}

export function parseUploadedCargoFile(fileName, text) {
  const lower = fileName.toLowerCase();
  if (lower.endsWith(".json")) {
    const parsed = JSON.parse(text);
    const list = Array.isArray(parsed)
      ? parsed
      : Array.isArray(parsed?.items)
        ? parsed.items
        : null;
    if (!list) {
      throw new Error("JSON must be an array of items or { items: [...] }.");
    }
    return {
      containerType:
        typeof parsed?.container_type === "string"
          ? parsed.container_type
          : null,
      items: list.map(normalizeImportedItem),
    };
  }

  if (lower.endsWith(".csv")) {
    const lines = text
      .split(/\r?\n/)
      .map((l) => l.trim())
      .filter(Boolean);
    if (lines.length < 2) {
      throw new Error("CSV must include a header row and at least one item.");
    }
    const headers = splitCsvLine(lines[0]).map((h) => h.trim().toLowerCase());
    const items = lines.slice(1).map((line, idx) => {
      const cells = splitCsvLine(line);
      const row = {};
      headers.forEach((header, colIdx) => {
        row[header] = cells[colIdx] ?? "";
      });
      return normalizeImportedItem(row, idx);
    });
    return { containerType: null, items };
  }

  throw new Error("Unsupported file format. Please upload a .json or .csv file.");
}
