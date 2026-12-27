import { readScenario } from "./user-scenario.mjs";
import { buildThreads } from "./build-jobs.mjs";
// Each run owns a ledger worker. Multi-user tests add a worker per
// client. None of these workers receives real credentials or a signer.
export function runChain(script, signal, users) {
  return new Promise((resolve, reject) => {
    signal?.throwIfAborted();
    const startWorker = () =>
      globalThis.startPsiWorker?.() ??
      new Worker(new URL("./worker.mjs", import.meta.url), { type: "module" });
    const worker = startWorker();
    const workers = [worker];
    let background;
    let stopped = false,
      intro,
      lab;
    const dispose = [];
    const stop = () => {
      if (stopped) return;
      stopped = true;
      for (const close of dispose) close();
      background?.close();
      lab?.close();
      intro?.close();
      for (const w of workers) w.terminate();
      clearTimeout(timer);
      signal?.removeEventListener("abort", cancel);
    };
    const cancel = () => {
      stop();
      reject(new DOMException("Run cancelled", "AbortError"));
    };
    const timer = setTimeout(() => {
      stop();
      reject(Error("Local chain exceeded 90 seconds. Try a shorter script."));
    }, 90000);
    signal?.addEventListener("abort", cancel, { once: true });
    worker.onmessage = ({ data }) => {
      if (data.chainReport === undefined && !data.error) return;
      if (intro && data.chainReport) {
        data.chainReport.peer = background?.report() ?? intro.stats();
      }
      stop();
      if (data.error) reject(Error(data.error));
      else resolve(data.chainReport);
    };
    worker.onerror = (e) => {
      stop();
      reject(Error(e.message || "Unable to start test worker"));
    };
    async function launch() {
      if (!users) {
        worker.postMessage({
          runChain: true,
          script,
          buildThreads: buildThreads(),
        });
        return;
      }
      const scenario = readScenario(script);
      const { mountUser } = await import("./user-frame.mjs");
      if (stopped) return;
      let peerControl;
      if (scenario.frame) {
        if (!users.src || !users.schema)
          throw Error("Missing peer test inputs");
        const { createPeerIntro } = await import("./peer-intro.mjs");
        intro = await createPeerIntro({
          users: scenario.users,
          devices: scenario.devices,
          app: scenario.app,
          schema: users.schema,
          contacts: scenario.frame.contacts,
        });
      } else if (scenario.home) {
        const [{ createDeviceIntro }, { createDeviceLab }] = await Promise.all([
          import("./peer-intro.mjs"),
          import("./sdk/device-sync.mjs"),
        ]);
        if (stopped) return;
        intro = await createDeviceIntro(scenario.devices);
        if (stopped) return intro.close();
        lab = await createDeviceLab({
          app: scenario.app,
          devices: scenario.devices,
          openIntro: intro.openIntro,
        });
      }
      if (scenario.background) {
        const { createPeerLab } = await import("./background-lab.mjs");
        background = await createPeerLab(scenario);
        if (stopped) {
          background.close();
          return;
        }
      }
      if (intro) {
        if (stopped) {
          lab?.close();
          return intro.close();
        }
        const { port1, port2 } = new MessageChannel();
        dispose.push(() => port1.close());
        port1.onmessage = async ({ data }) => {
          try {
            if (data.ready)
              await (scenario.frame?.supervisor
                ? background.ready()
                : intro.ready());
            if (data.device?.background) await background.check(data.device);
            if (typeof data.device?.shown === "boolean")
              background?.shown(data.device.as, data.device.shown);
            if (typeof data.device?.backgroundAllowed === "boolean")
              background?.backgroundAllowed(data.device.as, data.device.backgroundAllowed);
            if (typeof data.device?.online === "boolean")
              background?.online(data.device.as, data.device.online);
            const status =
              lab && data.device && !data.device.background
                ? await intro.inspect(lab, data.device)
                : undefined;
            const stats = scenario.frame?.supervisor
              ? background.report()
              : intro.stats();
            if (background && !scenario.frame?.supervisor)
              for (const [actor, n] of Object.entries(background.inbound()))
                stats.inbound[actor] = (stats.inbound[actor] ?? 0) + n;
            if (scenario.frame?.supervisor)
              for (const [actor, n] of Object.entries(intro.stats().inbound))
                stats.inbound[actor] = (stats.inbound[actor] ?? 0) + n;
            port1.postMessage({ stats: { ...stats, status } });
          } catch (error) {
            port1.postMessage({ error: String(error) });
          }
        };
        peerControl = port2;
      }
      const userPorts = scenario.users.map((user) => {
        const client = startWorker();
        workers.push(client);
        client.onerror = worker.onerror;
        client.onmessage = worker.onmessage;
        const { port1, port2 } = new MessageChannel();
        const ui = new MessageChannel();
        const live = scenario.frame?.supervisor
          ? new MessageChannel()
          : undefined;
        if (live) background.bind(user, live.port1);
        // A Home-only test never loads a project's page or exposes its
        // device-sync port to the view. Only the trusted worker has it.
        dispose.push(
          mountUser(
            user,
            ui.port1,
            scenario.frame ? intro : undefined,
            scenario.frame ? users.src : undefined,
            scenario.frame?.audio?.includes(user),
            live?.port2,
            users.frameArtifacts,
          ),
        );
        const transfer = [port2, ui.port2];
        let userDevice;
        if (lab) {
          const sync = new MessageChannel();
          lab.bind(user, sync.port1);
          userDevice = sync.port2;
          transfer.push(userDevice);
        }
        const userBackground = live ? undefined : background?.bind(user);
        if (userBackground) transfer.push(userBackground);
        client.postMessage(
          {
            userClient: port2,
            userFrame: ui.port2,
            userDevice,
            userBackground,
          },
          transfer,
        );
        return port1;
      });
      worker.postMessage(
        { userPorts, peerControl, script, artifacts: users.artifacts },
        peerControl ? [...userPorts, peerControl] : userPorts,
      );
    }
    launch().catch((error) => {
      stop();
      reject(error);
    });
  });
}
