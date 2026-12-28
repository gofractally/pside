export function previewPage(
  files: ReadonlyMap<string, Uint8Array>,
  preview: Uint8Array | undefined,
  b64: (bytes: Uint8Array) => string,
): string;
export function homeShell(options:{
  frame: HTMLIFrameElement;
  icon?: string;
  account: string;
  name: string;
  user?: string;
  choose?: () => void;
  browse?: () => void;
}): HTMLElement;
