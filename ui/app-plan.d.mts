// Projection consumed by the editor. The Wasm reader validates app.toml,
// while the local SDK derives the selected compiler graph from its files.
import type { CargoTable, Plan } from "./reader.mjs";

export interface ProjectManifest {
  name: string;
  entry?: string;
  cargo?: "tickets-v2" | "funding-v1" | "service-v1";
  implementation?: "rust" | "cpp";
  format?: "units-v1";
  typescript?: "strict";
  rust?: string;
  cpp?: string;
  selfHost?: { app: "git" | "github" | "appstore" | "pside"; format: 1 };
}

export function projectPlan(files: ReadonlyMap<string, Uint8Array>): {
  app: Plan;
  deployment: {account: string; [key: string]: unknown};
  manifest: ProjectManifest;
};
export function readToml(bytes: string | Uint8Array): CargoTable;
