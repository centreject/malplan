import { describe, expect, test } from "vitest";
import { createUpdateStore, type UpdateHandle, type UpdateState } from "./update";

const noop = () => undefined;

const asyncNoop = async () => undefined;

function deferred<T>() {
  let resolve: (value: T) => void = noop;

  const promise = new Promise<T>((ok) => {
    resolve = ok;
  });

  return { promise, resolve };
}

function fakeUpdate(version: string, install?: UpdateHandle["downloadAndInstall"]): UpdateHandle {
  return {
    version,
    downloadAndInstall: install ?? asyncNoop,
  };
}

describe("createUpdateStore", () => {
  test("shares discovered updates and install progress across subscribers", async () => {
    let relaunched = 0;

    const update = fakeUpdate("0.2.33", async (onEvent) => {
      onEvent?.({ event: "Started", data: { contentLength: 200 } });
      onEvent?.({ event: "Progress", data: { chunkLength: 50 } });
      onEvent?.({ event: "Progress", data: { chunkLength: 150 } });
    });

    const store = createUpdateStore({
      enabled: () => true,
      check: async () => update,
      relaunch: async () => {
        relaunched += 1;
      },
      report: noop,
    });

    const seenA: UpdateState[] = [];
    const seenB: UpdateState[] = [];
    const unsubA = store.subscribe(() => seenA.push(store.state()));
    const unsubB = store.subscribe(() => seenB.push(store.state()));

    await store.find();
    expect(store.state()).toEqual({ phase: "available", update });

    await store.install(update);
    unsubA();
    unsubB();

    expect(relaunched).toBe(1);
    expect(seenA).toEqual(seenB);
    expect(seenA.map((s) => (s.phase === "installing" ? `installing:${s.percent}` : s.phase))).toEqual([
      "checking",
      "available",
      "installing:undefined",
      "installing:25",
      "installing:100",
    ]);
  });

  test("ignores concurrent find calls and duplicate installs while installing", async () => {
    const checkGate = deferred<UpdateHandle | null>();
    const installGate = deferred<void>();
    let checks = 0;
    let installs = 0;

    const update = fakeUpdate("0.2.33", async () => {
      installs += 1;
      await installGate.promise;
    });

    const store = createUpdateStore({
      enabled: () => true,
      check: () => {
        checks += 1;

        return checkGate.promise;
      },
      relaunch: asyncNoop,
      report: noop,
    });

    const firstFind = store.find();
    const secondFind = store.find();

    expect(checks).toBe(1);
    checkGate.resolve(update);
    await Promise.all([firstFind, secondFind]);

    const firstInstall = store.install(update);
    const secondInstall = store.install(update);
    const findDuringInstall = store.find();

    expect(installs).toBe(1);
    expect(checks).toBe(1);
    expect(store.state().phase).toBe("installing");

    installGate.resolve();
    await Promise.all([firstInstall, secondInstall, findDuringInstall]);
  });

  test("tags check and install failures separately and skips checks when disabled", async () => {
    const logged: string[] = [];

    const disabled = createUpdateStore({
      enabled: () => false,
      check: async () => fakeUpdate("0.2.33"),
      relaunch: asyncNoop,
      report: (message) => logged.push(message),
    });

    await disabled.find();
    expect(disabled.state()).toEqual({ phase: "idle" });

    const store = createUpdateStore({
      enabled: () => true,
      check: async () => {
        throw new Error("offline");
      },
      relaunch: asyncNoop,
      report: (message) => logged.push(message),
    });

    await store.find();
    expect(store.state()).toMatchObject({ phase: "failed", action: "check" });

    await store.install(
      fakeUpdate("0.2.33", async () => {
        throw new Error("disk full");
      }),
    );
    expect(store.state()).toMatchObject({ phase: "failed", action: "install" });
    expect(logged).toHaveLength(2);
  });
});
