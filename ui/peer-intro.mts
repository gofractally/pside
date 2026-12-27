// Home, Supervisor and the app run their normal peer protocols. Only the
// provider is local to the test. Its sockets and account keys never reach a
// frame. A private page binding witnesses the app and account just as Home
// witnesses its own frames. A page can only name the destination.
import {
  DOCK_APP,
  MAX_BLOB,
  MAX_LABELS,
  STATUS,
  accountNumber,
  appNamePattern,
  askTicket,
  IntroMessage,
  IntroRequest,
  introCodec,
  introLink,
  isAccount,
  peerRouter,
  schemaCheck,
  schemaCodec,
  ticketWhose,
  type IntroFrame,
  type SocketLike,
} from "./peer-home.mjs";

type IntroOptions = {
  users: readonly string[];
  app: string;
  schema: Uint8Array;
  contacts?: Readonly<Record<string, readonly string[]>>;
};
type Status = (typeof STATUS)[number];
type Sink = (message: object) => void;
const bytes = (n: number) => crypto.getRandomValues(new Uint8Array(n));
const hex = (n: number) => [...bytes(n)].map((b) => b.toString(16).padStart(2, "0")).join("");
const later = (fn: () => void, ms: number) => {
  const timer = setTimeout(fn, ms);
  return () => clearTimeout(timer);
};
const now = () => Math.floor(performance.now());
const algorithm = { name: "ECDSA", hash: "SHA-256" };
const sibling = (app: string, path: string) => "https://" + app + ".pside.invalid" + path;
const socketAddress = "wss://x-intro.pside.invalid/socket";
// packages/local/XIntro/include/services/local/XIntro.hpp
const TICKET_MS = 30_000,
  BURST = 20,
  PER_SECOND = 2;

// The only authentication available here is possession of a disposable
// account key registered by this runner. This does not log in to any node.
// A new challenge is required even for a second login by the same account.
export function createIntroAuthority(directory: ReadonlyMap<string, CryptoKey>, clock = now) {
  const keys = new Map(directory);
  const tickets = new Map<string, { user: string; expires: number }>();
  let closed = false;
  return {
    async ticket(user: string, signer: CryptoKey, provider?: string) {
      const target = ticketWhose(
        DOCK_APP,
        { app: DOCK_APP },
        user,
        { as: user, provider },
        sibling,
      );
      if (!target.ok) throw Error(target.message);
      const key = keys.get(target.account);
      if (closed || !key) throw Error("Unknown peer account");
      const nonce = new TextEncoder().encode(
        "PsiDE peer test v1\0" + target.ticket + "\0" + user + "\0" + hex(32),
      );
      const expires = clock() + TICKET_MS;
      const signature = await crypto.subtle.sign(algorithm, signer, nonce);
      if (
        !(await crypto.subtle.verify(algorithm, key, signature, nonce)) ||
        closed ||
        clock() > expires
      )
        throw Error("Peer account proof rejected");
      // Supervisor asks with a bearer header, never cookies. Pass its
      // single request to a private in-memory endpoint, never global fetch.
      const bearer = hex(32);
      const ticket = await askTicket(target.ticket, bearer, async (url, init) => {
        if (
          closed ||
          url !== target.ticket ||
          init?.method !== "POST" ||
          init.credentials !== "omit" ||
          new Headers(init.headers).get("authorization") !== "Bearer " + bearer
        )
          throw Error("Peer ticket refused");
        const at = clock();
        for (const [token, entry] of tickets) if (at > entry.expires) tickets.delete(token);
        const token = hex(16);
        tickets.set(token, { user: target.account, expires: at + TICKET_MS });
        return Response.json({ ticket: token });
      });
      if (!ticket || closed) throw Error("Peer ticket unavailable");
      return { ticket, socket: target.socket };
    },
    redeem(url: string) {
      const request = new URL(url);
      if (
        request.origin + request.pathname !== socketAddress ||
        request.username ||
        request.password ||
        request.hash ||
        !/^\?ticket=[a-f0-9]{32}$/.test(request.search)
      )
        throw Error("Invalid peer socket");
      const token = request.search.slice(8);
      const entry = tickets.get(token);
      tickets.delete(token);
      if (closed || !entry || entry.expires < clock())
        throw Error("Invalid or expired peer ticket");
      return entry.user;
    },
    close() {
      closed = true;
      tickets.clear();
      keys.clear();
    },
  };
}

export async function createPeerIntro({ users, app, schema, contacts }: IntroOptions) {
  if (
    typeof app !== "string" ||
    !appNamePattern.test(app) ||
    !Array.isArray(users) ||
    !users.length ||
    !users.every(isAccount) ||
    new Set(users).size !== users.length
  )
    throw Error("Invalid peer app or duplicate account");
  const published = new Uint8Array(schema);
  const declaration = schemaCodec.published(published);
  if (declaration?.app !== app || !declaration.version)
    throw Error("Missing or invalid " + app + " message-schema");
  const actors = [...users];
  const names = new Map<bigint, string>();
  for (const name of [app, ...actors]) {
    const number = accountNumber(name);
    if (!number || (names.has(number) && names.get(number) !== name))
      throw Error("Ambiguous peer account");
    names.set(number, name);
  }
  const clients = new Map<string, CryptoKey>();
  const publicKeys = new Map<string, CryptoKey>();
  await Promise.all(
    actors.map(async (user) => {
      const pair = await crypto.subtle.generateKey({ name: "ECDSA", namedCurve: "P-256" }, false, [
        "sign",
        "verify",
      ]);
      clients.set(user, pair.privateKey);
      publicKeys.set(user, pair.publicKey);
    }),
  );
  const authority = createIntroAuthority(publicKeys);
  publicKeys.clear();
  const appId = accountNumber(app);
  let closed = false,
    nextPage = 0;
  const counters = {
    authenticated: 0,
    sent: 0,
    delivered: 0,
    rejected: 0,
    wireBytesIn: 0,
    wireBytesOut: 0,
  };
  const inbound = new Map(actors.map((user) => [user, 0]));
  const types = new Map<string, number>();
  const rates = new Map<string, { at: number; units: number }>();
  const waiters = new Set<() => void>();
  const changed = () => {
    for (const check of [...waiters]) check();
  };
  type Endpoint = {
    user: string;
    instance: bigint;
    present: boolean;
    reply(message: Partial<IntroFrame>): void;
    socket: SocketLike;
  };
  // One Home per actor. Multiple pages in that Home share one connection.
  const sockets = new Map<bigint, Endpoint>();
  const online = () => [...sockets.values()].filter((s) => s.present).length;
  function open(url: string): SocketLike {
    const user = authority.redeem(url);
    const account = accountNumber(user);
    if (closed || sockets.has(account)) throw Error("Peer connection already open");
    let instance = 0n;
    while (!instance) instance = BigInt("0x" + hex(8));
    const reply = (value: Partial<IntroFrame>) => {
      const data = IntroMessage.encodeChecked({
        hello: null,
        result: null,
        delivery: null,
        ...value,
      });
      counters.wireBytesOut += data.length;
      queueMicrotask(() => {
        if (sockets.get(account) === endpoint) socket.onmessage?.({ data });
      });
    };
    const socket: SocketLike = {
      binaryType: "arraybuffer",
      onopen: null,
      onclose: null,
      onmessage: null,
      onerror: null,
      close() {
        if (sockets.get(account) !== endpoint) return;
        sockets.delete(account);
        socket.onclose?.({});
        changed();
      },
      send(raw) {
        if (sockets.get(account) !== endpoint) throw Error("Peer session closed");
        counters.wireBytesIn += raw.length;
        const answer = (id: number, status: Status) =>
          reply({ result: { id, status: STATUS.indexOf(status) } });
        // Same order of checks as XIntro.cpp. Each client request is
        // charged to the authenticated account, including presence changes.
        const at = now(),
          rate = rates.get(user) ?? { at, units: BURST * 1000 };
        const units = Math.min(BURST * 1000, rate.units + Math.max(0, at - rate.at) * PER_SECOND);
        rates.set(user, { at, units: units >= 1000 ? units - 1000 : units });
        if (raw.length > MAX_BLOB + 1024) return answer(0, "too-large");
        if (!IntroRequest.validate(raw).ok) return socket.close();
        const { present, send } = IntroRequest.decode(raw);
        const id = send?.id ?? 0;
        if (units < 1000) return answer(id, "rate");
        if (present) {
          const labels = new Set(present);
          if (labels.size > MAX_LABELS || [...labels].some((label) => label !== appId))
            return answer(id, "invalid");
          endpoint.present = labels.has(appId);
          changed();
        }
        if (send) {
          if (send.data.length > MAX_BLOB) return answer(id, "too-large");
          if (!endpoint.present || send.app !== appId) return answer(id, "not-present");
          const target = sockets.get(send.to);
          const deliver = target && target !== endpoint && target.present;
          if (send.instance != null && (!deliver || target.instance !== send.instance))
            return answer(id, "no-instance");
          if (send.kind === 0) {
            ++counters.sent;
            const type = schemaCodec.header(send.data)?.type;
            if (type) types.set(type, (types.get(type) ?? 0) + 1);
          }
          if (deliver)
            target.reply({
              delivery: {
                from: account,
                instance,
                app: send.app,
                kind: send.kind,
                data: send.data,
              },
            });
          // Unaddressed sends disclose nothing about recipient presence.
        }
        answer(id, "accepted");
      },
    };
    const endpoint: Endpoint = { user, instance, present: false, socket, reply };
    sockets.set(account, endpoint);
    ++counters.authenticated;
    reply({ hello: { account, instance } });
    return socket;
  }

  const pages = new Map<number, Sink>();
  const homes = new Map<string, ReturnType<typeof peerRouter>>();
  for (const user of actors) {
    const known = new Set(contacts && Object.hasOwn(contacts, user) ? contacts[user] : []);
    const router = peerRouter({
      who: () => (closed ? null : user),
      serves: (label) => label === app,
      reachClosed: () => [],
      wake: () => {},
      changed: () => {},
      random: bytes,
      now,
      later,
      isContact: (name) => (notify) => {
        notify({ data: known.has(name), pending: false, followed: false });
        return () => {};
      },
      providerOf: () => (notify) => {
        notify({ data: null, pending: false, followed: false });
        return () => {};
      },
      schema: schemaCheck({
        strict: true,
        now,
        warn: () => {},
        codec: async () => schemaCodec,
        fetch: async (label) => (label === app ? published : null),
      }),
      link: (provider, delivery, opened) =>
        introLink({
          as: user,
          opened,
          delivery,
          later,
          open,
          ticket: () => authority.ticket(user, clients.get(user)!, provider),
          codec: async () => ({
            pack: introCodec.pack,
            unpack: (raw) => introCodec.unpack(raw, (id) => names.get(id) ?? ""),
          }),
        }),
      tell(id, data) {
        const emit = pages.get(id);
        if (!emit || closed) return;
        const message = data as { type?: string; ok?: boolean };
        if (message.type === "peer-reply" && message.ok === false) ++counters.rejected;
        if (message.type === "peer-message" || message.type === "peer-call-reply") {
          ++counters.delivered;
          inbound.set(user, (inbound.get(user) ?? 0) + 1);
        }
        emit(data);
      },
    });
    homes.set(user, router);
  }
  return {
    bind(user: string, emit: Sink) {
      const router = homes.get(user);
      if (closed || !router || typeof emit !== "function") throw Error("Unknown peer page");
      const id = ++nextPage;
      pages.set(id, emit);
      return {
        from: (data: unknown) => pages.has(id) && router.from(id, app, data),
        close() {
          if (pages.delete(id)) router.gone(id);
        },
      };
    },
    ready(timeoutMs = 10000) {
      return new Promise<void>((resolve, reject) => {
        const finish = (error?: Error) => {
          clearTimeout(timeout);
          waiters.delete(check);
          if (error) reject(error);
          else resolve();
        };
        const check = () => {
          if (closed) finish(Error("Peer lab closed"));
          else if (online() === actors.length) finish();
        };
        const timeout = setTimeout(
          () =>
            finish(
              Error(
                "Waiting for peer presence: " +
                  actors.filter((name) => !sockets.get(accountNumber(name))?.present).join(", "),
              ),
            ),
          timeoutMs,
        );
        waiters.add(check);
        check();
      });
    },
    stats: () => ({
      ...counters,
      active: sockets.size,
      presented: online(),
      types: Object.fromEntries(types),
      inbound: Object.fromEntries(inbound),
    }),
    close() {
      if (closed) return;
      closed = true;
      pages.clear();
      for (const router of homes.values()) router.reset();
      homes.clear();
      for (const endpoint of sockets.values()) endpoint.socket.close();
      clients.clear();
      authority.close();
      rates.clear();
      changed();
    },
  };
}
