// Attach documentation only to existing ABI rows. Never let names, wire
// types or signatures in an attached text file replace the compiled ones.
import { readDocs as readWrappedDocs } from "./schema-docs.mjs";

// Deployment sidecars contain the service directly. The compiler's existing
// wrapper reader remains authoritative for exported interface documents.
// Compute the digest over the actual bytes, including whitespace and order.
const decode = bytes => JSON.parse(new TextDecoder("utf8", {fatal:true}).decode(bytes));
export async function readServiceDocs(bytes, schemaBytes) {
  if (!bytes?.length) throw Error("Missing API documentation");
  const schema = decode(schemaBytes);
  if (schema && Object.hasOwn(schema, "schema")) return readWrappedDocs(bytes, schemaBytes);
  if (typeof schema?.service !== "string" || !schema.service ||
      !Array.isArray(schema.types?.types) || !schema.actions ||
      typeof schema.actions !== "object" || Array.isArray(schema.actions))
    throw Error("Expected a service schema");
  const doc = decode(bytes);
  if (doc?.format !== "psibase.api-docs" || doc.version !== 1)
    throw Error("Unsupported API documentation");
  const digest = new Uint8Array(await crypto.subtle.digest("SHA-256", schemaBytes));
  const hash = Array.from(digest, byte=>byte.toString(16).padStart(2,"0")).join("");
  if (doc.service !== schema.service || doc.schemaSha256 !== hash)
    throw Error("Documentation does not match this service schema");
  return doc;
}

export async function attachDocs(service, bytes, schema) {
  const doc = await readServiceDocs(bytes, schema);
  for (const area of ["actions", "types"])
    for (const row of service[area] ?? []) {
      if (!Object.hasOwn(doc[area], row.name)) continue;
      const fields = doc[area][row.name];
      for (const key of [
        "description",
        "origin",
        "auth",
        "emits",
        "returns",
        "example",
        "documentation",
        "document",
      ]) {
        if (typeof fields[key] === "string") row[key] = fields[key];
      }
      row.params = fields.params?.map(
        ({ name, type, label, enum: id, description }) => {
          const param = { name, type, label, description };
          if (id) {
            if (
              !Object.hasOwn(doc.enums, id) ||
              doc.enums[id].type !== type ||
              id !== label
            )
              throw Error("Invalid named enum " + id);
            param.values = doc.enums[id].values;
          }
          return param;
        },
      );
    }
  return service;
}
