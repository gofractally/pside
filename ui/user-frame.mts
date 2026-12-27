// The only code installed at load is this trusted bootstrap. Project code
// arrives on an already-bound port and only executes in the opaque frame.
import { createPeerDock } from "./peer-dock.mjs";
import type { createPeerIntro } from "./peer-intro.mjs";
type Intro = Awaited<ReturnType<typeof createPeerIntro>>;

function bootstrap(dockFor?: typeof createPeerDock) {
  function connect(event: MessageEvent) {
    if (event.source !== parent || event.data?.type !== "test-page" || !event.ports[0]) return;
    removeEventListener("message", connect);
    const [ui, routes] = event.ports;
    const audio = event.data.audio ? event.ports[2] : undefined;
    const live = event.data.live ? event.ports[event.ports.length - 1] : undefined;
    // WebKit needs a gesture inside this opaque document. Only the trusted
    // bootstrap is present until that gesture. No microphone is requested.
    const activated = !audio
      ? undefined
      : new Promise<void>((resolve) => {
          const button = document.createElement("button");
          button.id = "pside-start-test-audio";
          button.textContent = "Start test audio for " + event.data.actor;
          button.style.cssText = "width:100%;height:44px;font:600 15px system-ui;cursor:pointer";
          button.onclick = (e) => {
            if (!e.isTrusted) return;
            button.remove();
            audio.postMessage("started");
            audio.close();
            resolve();
          };
          document.body.append(button);
        });
    const send = ui.postMessage.bind(ui);
    const describe = (e: unknown) => (e instanceof Error ? e.message : String(e)).slice(0, 600);
    const fail = (e: unknown) => send({ op: "error", error: describe(e) });
    addEventListener("error", (e) => fail(e.message));
    addEventListener("unhandledrejection", (e) => fail(e.reason));
    const reply = new Map<number, { resolve: (v: unknown) => void; reject: (e: Error) => void }>();
    let seq = 0;
    function plugin(method: string, args: object = {}) {
      return new Promise<unknown>((resolve, reject) => {
        const id = ++seq;
        reply.set(id, { resolve, reject });
        send({ op: "plugin", id, method, args });
      });
    }
    type Receive = (name: string, value: unknown) => void;
    const listeners = new Set<Receive>();
    const onEvent = (fn: Receive) => {
      listeners.add(fn);
      return () => listeners.delete(fn);
    };
    const visibility = new Set<(shown: boolean) => void>();
    let shown = true;
    live?.addEventListener("message", ({data}) => {
      if (data?.dock !== 1 || data.type !== "visibility" || typeof data.visible !== "boolean") return;
      shown = data.visible;
      for (const listener of visibility) listener(shown);
    });
    const display = {
      visible: () => shown,
      onVisibility(listener: (visible: boolean) => void) {
        visibility.add(listener);
        return () => { visibility.delete(listener); };
      },
    };
    type Actions = Record<string, (args: object) => unknown>;
    type Start = (client: {
      user: string;
      plugin: typeof plugin;
      artifacts: ReadonlyMap<string, Uint8Array>;
      onEvent: typeof onEvent;
      dock: { peer: ReturnType<typeof createPeerDock>; live?: MessagePort } & typeof display;
    }) => Actions | Promise<Actions>;
    let actions: Actions = {};
    ui.onmessage = async ({ data: m }) => {
      try {
        if (m.op === "start") {
          const src = event.data.src;
          if (src) {
            if (!dockFor || !routes || typeof RTCPeerConnection === "undefined")
              throw Error("This test requires WebRTC in a sandboxed browser frame");
            if (activated) await activated;
            const dock = { peer: dockFor(routes), live, ...display };
            await import(src);
            const init = (globalThis as typeof globalThis & { __psideFrame?: Start }).__psideFrame;
            if (typeof init !== "function") throw Error("Expected a default frame function");
            actions = await init({ user: m.user, plugin, onEvent, dock, artifacts: event.data.artifacts ?? new Map() });
          }
          send({ op: "ready" });
        } else if (m.op === "step") {
          try {
            if (
              m.frame &&
              (!Object.hasOwn(actions, m.frame) || typeof actions[m.frame] !== "function")
            )
              throw Error("Unknown frame method " + m.frame);
            const value = m.frame ? await actions[m.frame](m.args) : await plugin(m.method, m.args);
            send({ op: "result", id: m.id, value });
          } catch (e) {
            send({ op: "result", id: m.id, error: describe(e) });
          }
        } else if (m.op === "reply") {
          const waiting = reply.get(m.id);
          reply.delete(m.id);
          if (m.error !== undefined) waiting?.reject(Error(m.error));
          else waiting?.resolve(m.value);
        } else if (m.op === "event") {
          for (const fn of [...listeners]) fn(m.name, m.value);
          send({ op: "seen", id: m.id });
        }
      } catch (e) {
        fail(e);
      }
    };
  }
  addEventListener("message", connect);
}

function source(code: string) {
  const bytes = new TextEncoder().encode(code);
  let value = "";
  for (let i = 0; i < bytes.length; i += 8192)
    value += String.fromCharCode(...bytes.subarray(i, i + 8192));
  return "data:text/javascript;base64," + btoa(value);
}

export function mountUser(
  user: string,
  ui: MessagePort,
  intro?: Intro,
  src?: string,
  audio = false,
  live?: MessagePort,
  artifacts?: ReadonlyMap<string, Uint8Array>,
) {
  const frame = document.createElement("iframe");
  frame.setAttribute("sandbox", "allow-scripts");
  frame.setAttribute("allow", "microphone 'none'; camera 'none'; display-capture 'none'");
  frame.setAttribute("aria-hidden", "true");
  frame.tabIndex = -1;
  frame.title = "Test client · " + user;
  frame.style.cssText =
    "position:fixed;top:0;left:0;opacity:0.001;z-index:-1;width:1050px;height:760px;pointer-events:none;border:0";
  const policy =
    "default-src 'none'; script-src data: 'wasm-unsafe-eval'; connect-src 'none'; style-src data: 'unsafe-inline'; img-src data:; font-src data:; base-uri 'none'; form-action 'none'";
  const js = source(
    "(" + bootstrap.toString() + ")(" + (intro ? createPeerDock.toString() : "") + ");",
  );
  frame.srcdoc =
    '<!doctype html><meta charset="utf-8"><meta http-equiv="Content-Security-Policy" content="' +
    policy +
    '"><script defer src="' +
    js +
    '"></script><body></body>';
  const ports = [ui];
  let disconnect = () => {};
  if (intro) {
    const { port1, port2 } = new MessageChannel();
    const page = intro.bind(user, (data) => port1.postMessage(data));
    port1.onmessage = (e) => page.from(e.data);
    disconnect = () => {
      port1.close();
      page.close();
    };
    ports.push(port2);
  }
  let cleanupAudio: (() => void) | undefined;
  if (audio && intro && src) {
    const { port1, port2 } = new MessageChannel();
    const hidden = frame.style.cssText;
    frame.dataset.psideTestAudio = "start";
    frame.removeAttribute("aria-hidden");
    frame.tabIndex = 0;
    frame.style.cssText =
      "position:fixed;top:16px;left:50%;transform:translateX(-50%);z-index:2147483647;width:min(360px,95vw);height:60px;border:0;background:white;border-radius:10px;box-shadow:0 2px 14px #0004";
    const slot = document.querySelectorAll("iframe[data-pside-test-audio]").length;
    frame.style.top = 16 + slot * 68 + "px";
    cleanupAudio = () => port1.close();
    port1.onmessage = () => {
      delete frame.dataset.psideTestAudio;
      frame.style.cssText = hidden;
      frame.setAttribute("aria-hidden", "true");
      frame.tabIndex = -1;
      port1.close();
    };
    ports.push(port2);
  }
  // An opaque srcdoc requires '*'. The transfer targets this WindowProxy
  // exactly once, before any project code is present. No global replies.
  if (live) ports.push(live);
  frame.onload = () => {
    frame.onload = null;
    frame.contentWindow?.postMessage(
      { type: "test-page", actor: user, src, audio, artifacts, live: !!live },
      "*",
      ports,
    );
  };
  // Keep gesture controls out of the inert background of the Tests dialog.
  const host = audio && document.querySelector("dialog:modal");
  (host || document.body).append(frame);
  return () => {
    frame.onload = null;
    cleanupAudio?.();
    disconnect();
    for (const port of ports) port.close();
    frame.remove();
  };
}
