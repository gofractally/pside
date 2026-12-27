import type { Scenario, Step } from "./user-scenario.mjs";
import { createPeerIntro } from "./peer-intro.mjs";
import { createPeerDock } from "./peer-dock.mjs";
import { createBackgroundClient, peerTransportSchema } from "./sdk/device-sync.mjs";

export async function createPeerLab(s: Scenario) {
  const spec = s.background!,
    app = s.app;
  const intro = await createPeerIntro({
    users: s.users,
    devices: s.devices,
    app: "supervisor",
    schema: peerTransportSchema(),
    contacts: spec.contacts,
  });
  const sessions = new Map<
    string,
    { pageOpen: boolean; service: ReturnType<typeof createBackgroundClient> }
  >();
  const dispose: (() => void)[] = [];
  let closed = false,
    started = 0,
    lastError = "";
  return {
    ready: () => intro.ready(),
    bind(actor: string, live?: MessagePort) {
      const route = new MessageChannel(),
        worker = new MessageChannel(),
        c = worker.port1;
      const router = intro.bind(actor, (data) => route.port1.postMessage(data));
      route.port1.onmessage = ({ data }) => router.from(data);
      let seq = 0;
      const busy = new Map<number, (bytes?: Uint8Array, error?: string) => void>();
      const user = s.devices?.[actor] ?? actor;
      const session = {
        pageOpen: false,
        service: createBackgroundClient({
          port: createPeerDock(route.port2),
          user,
          live,
          away: spec.away?.includes(actor),
          hidden: spec.hidden?.includes(actor),
          app,
          enabled: spec.enabled.includes(actor),
          contacts: spec.contacts[actor] ?? [],
          blocked: spec.blocked?.[actor] ?? [],
          receipts: !!spec.receipts?.includes(actor),
          muted: !!spec.muted?.includes(actor),
          invoke(target: string, method: string, body: Uint8Array): Promise<Uint8Array> {
            if (live) return Promise.reject(Error("No Home-only plugin in a foreground scenario"));
            return new Promise((resolve, reject) => {
              if (target !== app || closed || busy.size >= 64)
                return reject(Error("Invalid peer callback"));
              const id = ++seq;
              busy.set(id, (bytes, error) => {
                busy.delete(id);
                if (bytes) resolve(bytes);
                else reject(Error(error));
              });
              c.postMessage({ id, method, body });
            });
          },
          error(e: unknown) {
            lastError = actor + " · " + String(e).slice(0, 240);
          },
        }),
      };
      sessions.set(actor, session);
      if (live) {
        started++;
        session.service.start();
      }
      c.onmessage = ({ data }) => {
        if (data.start) {
          if (++started === s.users.length) {
            for (const entry of sessions.values()) entry.service.start();
          }
        } else if (data.flush) session.service.flush();
        else if (typeof data.page === "boolean") session.pageOpen = data.page;
        else busy.get(data.id)?.(data.body, data.error);
      };
      dispose.push(() => {
        session.service.close();
        live?.close();
        if (live) worker.port2.close();
        router.close();
        for (const fn of busy.values()) fn(undefined, "Test ended");
        c.close();
        route.port1.close();
        route.port2.close();
      });
      return worker.port2;
    },
    shown(actor: string, value: boolean) {
      sessions.get(actor)?.service.shown(value);
    },
    backgroundAllowed(actor: string, value: boolean) {
      sessions.get(actor)?.service.backgroundAllowed(value);
    },
    online(actor: string, on: boolean) {
      sessions.get(actor)?.service.online(on);
    },
    report() {
      return {
        ...intro.stats(),
        actors: Object.fromEntries(
          Array.from(sessions, ([id, s]) => [
            id,
            { ...s.service.stats, pageOpen: s.pageOpen || s.service.attached },
          ]),
        ),
      };
    },
    inbound: () => intro.stats().inbound,
    async check(step: Step) {
      const actor = sessions.get(step.as!)!;
      const until = performance.now() + 20500;
      for (;;) {
        const actual: Record<string, unknown> = {
          ...actor.service.stats,
          pageOpen: actor.pageOpen || actor.service.attached,
        };
        if (
          started === s.users.length &&
          Object.entries(step.background!).every(([k, v]) => actual[k] === v)
        )
          return;
        if (closed || performance.now() > until)
          throw Error("Background state " + JSON.stringify(actual) + " " + lastError);
        await new Promise((r) => setTimeout(r, 20));
      }
    },
    close() {
      closed = true;
      for (const stop of dispose) stop();
      intro.close();
    },
  };
}
