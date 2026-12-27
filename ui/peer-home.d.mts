// Narrow signatures for the production entry points used by peer-intro.mts.
// Generated runtime and source locations are documented in build-peer-home.mjs.
export const DOCK_APP: string;
export const MAX_BLOB: number, MAX_LABELS: number;
export const STATUS: readonly [
  "accepted",
  "not-present",
  "too-large",
  "rate",
  "invalid",
  "no-instance",
];
export function accountNumber(account: string): bigint;
export function isAccount(name: unknown): name is string;
export const appNamePattern: RegExp;
type TypedRecord<T> = {
  validate(raw: Uint8Array): { ok: boolean };
  decode(raw: Uint8Array): T;
  encodeChecked(input: T): Uint8Array;
};
export const IntroRequest: TypedRecord<{
  present: bigint[] | null;
  send: {
    id: number;
    to: bigint;
    app: bigint;
    kind: number;
    data: Uint8Array;
    instance: bigint | null;
  } | null;
}>;
export type IntroFrame = {
  hello: { account: bigint; instance: bigint } | null;
  result: { id: number; status: number } | null;
  delivery: { from: bigint; app: bigint; kind: number; data: Uint8Array; instance: bigint } | null;
};
export const IntroMessage: TypedRecord<IntroFrame>;
export type SocketLike = {
  binaryType: string;
  send(data: Uint8Array): void;
  close(): void;
  onopen: ((event: unknown) => void) | null;
  onmessage: ((event: { data: unknown }) => void) | null;
  onerror: ((event: unknown) => void) | null;
  onclose: ((event: unknown) => void) | null;
};
interface Delivery {
  type: "delivery";
  from: string;
  app: string;
  instance: string;
  kind: number;
  data: Uint8Array;
}
type Message =
  | Delivery
  | { type: "hello"; account: string; instance: string }
  | { type: "result"; id: number; status: string };
type IntroCodec = {
  pack(request: {
    present?: string[];
    send?: {
      id: number;
      to: string;
      app: string;
      kind: number;
      data: Uint8Array;
      instance?: string;
    };
  }): Uint8Array;
  unpack(bytes: ArrayBuffer | Uint8Array, nameOf?: (number: bigint) => string): Message;
};
export const introCodec: IntroCodec;
type Later = (run: () => void, ms: number) => () => void;
interface Link {
  labels(apps: string[]): void;
  send(to: string, app: string, kind: number, data: Uint8Array, instance?: string): Promise<string>;
  close(): void;
}
export function introLink(options: {
  as: string;
  ticket(): Promise<{ ticket: string; socket: string }>;
  open(url: string): SocketLike;
  codec(): Promise<IntroCodec>;
  delivery(message: Delivery): void;
  opened(instance: string): void;
  later: Later;
}): Link;
export const schemaCodec: {
  published(bytes: Uint8Array): { app: string; version: number } | null;
  header(
    bytes: Uint8Array,
  ): { app: string; type: string; version: number; sealed: boolean; id?: bigint } | null;
};
interface SchemaCheck {
  check(app: string, data: Uint8Array): Promise<{ ok: boolean }>;
  reset(): void;
}
export function schemaCheck(options: {
  fetch(app: string): Promise<Uint8Array | null>;
  codec(): Promise<typeof schemaCodec>;
  now(): number;
  warn(message: string): void;
  strict?: boolean;
}): SchemaCheck;
type Watch<T> = (
  notify: (item: { data: T; pending: boolean; followed: boolean }) => void,
) => () => void;
interface PeerRouter {
  from(page: number, app: string, data: unknown): boolean;
  gone(page: number): void;
  reset(): void;
}
export function peerRouter(options: {
  who(): string | null;
  tell(page: number, message: object): void;
  serves(app: string): boolean;
  reachClosed(): string[];
  isContact(account: string): Watch<boolean>;
  providerOf(account: string): Watch<string | null>;
  link(
    provider: string | undefined,
    delivery: (item: Delivery) => void,
    opened: (instance: string) => void,
  ): Link;
  schema: SchemaCheck;
  wake(app: string): void;
  changed(): void;
  now(): number;
  later: Later;
  random(n: number): Uint8Array;
}): PeerRouter;
export function ticketWhose(
  sessionApp: string,
  channel: { app: string; terminal?: boolean; shell?: string },
  user: string | undefined,
  request: { as: unknown; provider?: unknown },
  sibling: (app: string, path: string) => string,
):
  | { ok: true; account: string; ticket: string; socket: string }
  | { ok: false; code: string; message: string };
export function askTicket(
  url: string,
  token: string | undefined,
  ask?: typeof fetch,
): Promise<string | undefined>;
