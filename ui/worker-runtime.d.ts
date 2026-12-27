// The SDK supplies this executable module independently of the project.
// Scenarios run against a disposable browser test chain.
declare module "*/sdk/test-chain.mjs" {
  export function execute(script?: string | null): Promise<{
    results: unknown[];
    error?: string;
  }>;
}
declare module "*/sdk/input.mjs" {
  export function bytes(name: string): Promise<Uint8Array<ArrayBuffer>>;
}
declare module "*/sdk/live-host.mjs" {
  export function memoryBackend(): object;
  export function failure(category: string, message: string): string;
  export function toHex(data: Uint8Array): string;
  export function fromHex(hex: string): Uint8Array<ArrayBuffer>;
}
declare module "*/sdk/account-codec.mjs" {
  export function isAccountName(name: string): boolean;
}

declare module "*/sdk/device-sync.mjs" {
  export function createDeviceClient(params: {
    app: string;
    user: string;
    device: string;
    port: MessagePort;
    chain: string;
    backend: object;
    onChange(app: string, tables: string[], keys: ReadonlyMap<string, Uint8Array[]>): void;
  }): Promise<{
    tables: {
      apply(
        app: string,
        rows: { table: string; key: Uint8Array; value: Uint8Array; check: true; expect: null }[],
      ): Promise<boolean>;
    };
    close(): void;
  }>;
}

declare module "*/sdk/device-sync.mjs" {
  export function peerTransportSchema(): Uint8Array;
  export function createBackgroundClient(config: {
    user: string;
    app: string;
    port: {
      present(): Promise<void>;
      absent(): void;
      instance(): Promise<string>;
      send(account: string, bytes: Uint8Array, instance?: string): Promise<void>;
      onMessage(
        f: (data: { from: string; instance: string; data: Uint8Array }) => void,
      ): () => void;
    };
    enabled: boolean;
    contacts: readonly string[];
    blocked: readonly string[];
    receipts: boolean;
    muted: boolean;
    live?: MessagePort;
    away?: boolean;
    hidden?: boolean;
    invoke(app: string, method: string, payload: Uint8Array): Promise<Uint8Array>;
    error(reason: unknown): void;
  }): {
    online(value: boolean): void;
    shown(value: boolean): void;
    backgroundAllowed(value: boolean): void;
    start(): void;
    flush(): void;
    close(): void;
    readonly attached: boolean;
    readonly stats: Readonly<Record<string, number>>;
  };
}
