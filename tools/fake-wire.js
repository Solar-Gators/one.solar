/**
 * What the practice page (tools/fake-supabase.js) and its database beside the server (tools/fake-databases.mjs) send each other:
 * JSON that also keeps dates, very large numbers and bytes, so an answer is the same as from a database in the page.
 */
export const pack = (value) => JSON.stringify(value, function (key, v) {
  const raw = this[key];   // (a Date has already become text in v)
  if (raw instanceof Date) return { $date: raw.getTime() };
  if (typeof raw === 'bigint') return { $big: String(raw) };
  if (raw instanceof Uint8Array) return { $bytes: Array.from(raw) };
  return v;
});
export const unpack = (text) => JSON.parse(text, (key, v) => {
  if (!v || typeof v !== 'object') return v;
  if ('$date' in v) return new Date(v.$date);
  if ('$big' in v) return BigInt(v.$big);
  if ('$bytes' in v) return Uint8Array.from(v.$bytes);
  return v;
});
