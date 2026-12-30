const MiB = 1024 * 1024;
const check = (ok, message) => { if (!ok) throw Error(message); };
// UnixFS v1 2025 exactly as in Ipfs/core. A raw chunk is at most 1 MiB.
// A 128 MiB SDK asset has at most 128 of 1,024 links,
// so one parent level is sufficient. Sizes include each child's DAG blocks.
const alphabet = "abcdefghijklmnopqrstuvwxyz234567";
function base32(bytes) {
  let bits = 0,
    buf = 0,
    out = "b";
  for (const byte of bytes) {
    buf = (buf << 8) | byte;
    bits += 8;
    while (bits >= 5) {
      bits -= 5;
      out += alphabet[(buf >>> bits) & 31];
    }
  }
  if (bits) out += alphabet[(buf << (5 - bits)) & 31];
  return out;
}
function varint(n) {
  const out = [];
  while (n >= 128) {
    out.push(128 | (n & 127));
    n = Math.floor(n / 128);
  }
  out.push(n);
  return out;
}
function field(tag, data) {
  return [tag, ...varint(data.length), ...data];
}
function link(node, name) {
  return field(18, [
    10,
    36,
    ...node.cid,
    ...field(18, name),
    24,
    ...varint(node.tsize),
  ]);
}
async function node(data, children = undefined) {
  const hash = new Uint8Array(await crypto.subtle.digest("SHA-256", data));
  const cid = Uint8Array.of(1, children ? 112 : 85, 18, 32, ...hash);
  return {
    cid,
    tsize:
      data.length + (children || []).reduce((total, c) => total + c.tsize, 0),
  };
}
async function fileNode(data) {
  if (data.length <= MiB) return node(data);
  const chunks = [],
    bytes = [],
    meta = [8, 2, 24, ...varint(data.length)];
  for (let i = 0; i < data.length; i += MiB) {
    const chunk = await node(data.subarray(i, i + MiB));
    chunks.push(chunk);
    bytes.push(...link(chunk, []));
    meta.push(32, ...varint(chunk.tsize));
  }
  bytes.push(...field(10, meta));
  return node(Uint8Array.from(bytes), chunks);
}
function compare(a, b) {
  for (let i = 0; i < Math.min(a.length, b.length); i++)
    if (a[i] !== b[i]) return a[i] - b[i];
  return a.length - b.length;
}
async function folderNode(children) {
  const data = [];
  children.sort((a, b) => compare(a.name, b.name));
  for (const entry of children) data.push(...link(entry, entry.name));
  data.push(10, 2, 8, 1);
  check(data.length <= 262144, "The directory exceeds the Files size limit.");
  return node(Uint8Array.from(data), children);
}
export { base32, fileNode, folderNode, varint, field, link };
