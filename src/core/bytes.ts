/** Sorted object keys and one final newline. Array order and string contents are preserved. */
export function jsonBytes(value: unknown): Uint8Array<ArrayBuffer> {
  const serialized = JSON.stringify(value, (_key, item: unknown) => {
    if (item === null || typeof item !== "object" || Array.isArray(item)) return item;
    return Object.fromEntries(Object.entries(item).sort(([a], [b]) => a < b ? -1 : a > b ? 1 : 0));
  });
  if (serialized === undefined) throw new Error("Cannot serialize absent document");
  return new TextEncoder().encode(serialized + "\n");
}

export async function sha256(bytes: BufferSource): Promise<string> {
  const digest = new Uint8Array(await crypto.subtle.digest("SHA-256", bytes));
  return Array.from(digest, byte => byte.toString(16).padStart(2, "0")).join("");
}
