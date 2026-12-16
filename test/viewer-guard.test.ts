// The app's side of the viewer handshake (docs/architecture.md §7 steps 3 and 4, AR-1), as a state machine: a hello
// counts only from the frame's window, with origin "null", the frame's challenge and exactly one port, and only the
// first; data goes out once, when the hello was accepted and exactly one load was seen, whichever came first; a second
// load or hello, or any other message from the frame's window, invalidates the frame. The browser tests
// (test/viewer-isolation.test.ts) run the same code in Chromium.
import { describe, expect, it } from "vitest";
import { randomFillSync } from "node:crypto";
import { FrameGuard, newChallenge, type Incoming } from "../src/web/app/viewer-guard.ts";
import { CHALLENGE } from "../src/web/viewer/protocol.ts";

const challenge = newChallenge((b) => randomFillSync(b));
const hello = (over: Partial<Incoming> = {}): Incoming => ({ fromFrame: true, origin: "null", data: { kind: "hello", challenge }, ports: 1, ...over });

describe("the viewer handshake, the app's side", () => {
  it("makes a fresh 43-character challenge from 32 random bytes", () => {
    const a = newChallenge((b) => randomFillSync(b)), b = newChallenge((x) => randomFillSync(x));
    expect(a).toMatch(CHALLENGE);
    expect(a).not.toBe(b);
    expect(newChallenge((x) => x.fill(255))).toBe("_".repeat(42) + "8");
  });

  it("sends once, with the hello before the load", () => {
    const g = new FrameGuard(challenge);
    expect(g.message(hello())).toBe("wait");
    expect(g.load()).toBe("send");
    expect(g.sent).toBe(true);
  });

  it("sends once, with the hello after the load", () => {
    const g = new FrameGuard(challenge);
    expect(g.load()).toBe("wait");
    expect(g.message(hello())).toBe("send");
  });

  it("invalidates the frame on a second load, before or after the data went out", () => {
    const before = new FrameGuard(challenge);
    expect(before.load()).toBe("wait");
    expect(before.load()).toBe("rebuild");
    expect(before.message(hello())).toBe("ignore");
    expect(before.sent).toBe(false);
    const after = new FrameGuard(challenge);
    after.message(hello());
    after.load();
    expect(after.load()).toBe("rebuild");
    expect(after.invalid).toBe(true);
  });

  it("invalidates the frame on a second hello, even a valid one", () => {
    const g = new FrameGuard(challenge);
    expect(g.message(hello())).toBe("wait");
    expect(g.message(hello())).toBe("rebuild");
    expect(g.load()).toBe("ignore");
    expect(g.sent).toBe(false);
  });

  it("refuses a hello with a wrong challenge, origin, shape or number of ports, and never sends", () => {
    const bad: Partial<Incoming>[] = [
      { data: { kind: "hello", challenge: newChallenge((b) => randomFillSync(b)) } },
      { data: { kind: "hello", challenge: challenge.slice(1) } },
      { data: { kind: "hello", challenge, extra: 1 } },
      { data: { kind: "copy", text: "x" } },
      { data: "hello" },
      { origin: "https://undergit.pages.dev" },
      { origin: "https://evil.example" },
      { ports: 0 },
      { ports: 2 },
    ];
    for (const over of bad) {
      const g = new FrameGuard(challenge);
      expect(g.message(hello(over)), JSON.stringify(over)).toBe("rebuild");
      expect(g.load()).toBe("ignore");
      expect(g.sent).toBe(false);
    }
  });

  it("ignores messages from other windows: they neither count nor invalidate", () => {
    const g = new FrameGuard(challenge);
    expect(g.message(hello({ fromFrame: false }))).toBe("ignore");
    expect(g.message(hello({ fromFrame: false, data: "anything" }))).toBe("ignore");
    expect(g.message(hello())).toBe("wait");
    expect(g.load()).toBe("send");
  });

  it("never sends twice", () => {
    const g = new FrameGuard(challenge);
    g.message(hello());
    expect(g.load()).toBe("send");
    expect(g.message(hello())).toBe("rebuild");
  });
});
