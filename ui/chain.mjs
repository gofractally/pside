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
    const stop = () => {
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
      stop();
      if (data.error) reject(Error(data.error));
      else resolve(data.chainReport);
    };
    worker.onerror = (e) => {
      stop();
      reject(Error(e.message || "Unable to start test worker"));
    };
    try {
      if (!users) {
        worker.postMessage({
          runChain: true,
          script,
          buildThreads: buildThreads(),
        });
        return;
      }
      const names = JSON.parse(script).users;
      if (!Array.isArray(names) || names.length < 2 || names.length > 5)
        throw Error("Choose 2 to 5 distinct test users");
      const userPorts = names.map(() => {
        const client = startWorker();
        workers.push(client);
        client.onerror = worker.onerror;
        client.onmessage = worker.onmessage;
        const { port1, port2 } = new MessageChannel();
        client.postMessage({ userClient: port2 }, [port2]);
        return port1;
      });
      worker.postMessage(
        { userPorts, script, artifacts: users.artifacts },
        userPorts,
      );
    } catch (error) {
      stop();
      reject(error);
    }
  });
}
