// The app's side of the viewer handshake (docs/architecture.md §7, AR-1), as a state machine with no DOM, so both
// orders of a hello and the frame's load can be tested directly. One guard per frame the app builds:
// - it accepts one hello: from that frame's window, origin "null" (opaque), the frame's challenge, exactly one port;
// - it counts the frame's load events;
// - data goes out once, when the hello was accepted and exactly one load was seen, in either order;
// - a second load, a second hello or any other message from the frame's window makes the frame invalid: the app
//   closes the port, removes the frame and builds a new one with a new challenge.
import { Hello } from "../viewer/protocol.ts";

/** A message from the window, as the guard sees it. */
export type Incoming = { fromFrame: boolean; origin: string; data: unknown; ports: number };

/** What the app must do next: nothing, send the data over the accepted port, or rebuild the frame. */
export type Step = "wait" | "send" | "rebuild" | "ignore";

export class FrameGuard {
  readonly challenge: string;
  loads = 0;
  accepted = false;
  sent = false;
  invalid = false;

  constructor(challenge: string) {
    this.challenge = challenge;
  }

  load(): Step {
    if (this.invalid) return "ignore";
    this.loads++;
    if (this.loads > 1) return this.fail();
    return this.ready();
  }

  message(m: Incoming): Step {
    if (!m.fromFrame || this.invalid) return "ignore"; // another window's message is not this frame's business
    const hello = Hello.safeParse(m.data);
    if (this.accepted || m.origin !== "null" || !hello.success || hello.data.challenge !== this.challenge || m.ports !== 1) return this.fail();
    this.accepted = true;
    return this.ready();
  }

  private ready(): Step {
    if (this.accepted && this.loads === 1 && !this.sent) {
      this.sent = true;
      return "send";
    }
    return "wait";
  }

  private fail(): Step {
    this.invalid = true;
    return "rebuild";
  }
}

/** A fresh challenge: 32 random bytes as base64url (43 characters), from the platform's secure random source. */
export function newChallenge(random: (b: Uint8Array<ArrayBuffer>) => Uint8Array): string {
  const bytes = random(new Uint8Array(32));
  let bin = "";
  for (const b of bytes) bin += String.fromCharCode(b);
  return btoa(bin).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
}
