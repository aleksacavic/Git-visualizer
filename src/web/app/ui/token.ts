// The visitor's GitHub token in the app page (docs/architecture.md §6, D-18). By default it is a variable in this page
// (and in the running scan worker), gone when the tab closes. Only with "Remember on this device" ticked is it kept in
// localStorage, under the signed-in email (which keeps apart people who share a browser; it is no security boundary).
// "Forget token" clears this page's copy and the remembered one, stops the running worker (the page's onForget), and
// tells the app's other open tabs through a `storage` event, which do the same. The token is never logged, never put
// in an address, and goes nowhere but the Authorization header of requests to api.github.com (github/client.ts).

export class TokenKeeper {
  #token: string | null = null;
  readonly #storage: Storage;
  readonly #key: string;
  readonly #forgetKey: string;
  readonly #onForget: () => void;

  constructor(email: string, storage: Storage, onForget: () => void) {
    this.#storage = storage;
    this.#key = `undergit-token:${email}`;
    this.#forgetKey = `undergit-forget:${email}`;
    this.#onForget = onForget;
    window.addEventListener("storage", (e) => {
      if (e.storageArea !== storage) return;
      // Another tab's "Forget token", or its clearing of all the site's storage.
      if ((e.key === this.#forgetKey && e.newValue !== null) || e.key === null) this.#clear();
    });
    const kept = this.#read();
    if (kept) this.#token = kept;
  }

  get token(): string | null {
    return this.#token;
  }

  /** Whether the token is kept on this device. */
  get remembered(): boolean {
    return this.#read() !== null;
  }

  /** Takes the token from the token box; kept on this device only if `remember`. An empty box clears it. */
  set(token: string, remember: boolean): void {
    const t = token.trim();
    this.#token = t.length ? t : null;
    this.remember(remember);
  }

  /** Ticks or unticks "Remember on this device": the stored copy follows the box. */
  remember(on: boolean): void {
    try {
      if (on && this.#token) this.#storage.setItem(this.#key, this.#token);
      else this.#storage.removeItem(this.#key);
    } catch {
      /* storage refused (a private window): the token stays in memory only */
    }
  }

  /** "Forget token": this page, the stored copy and the app's other tabs. */
  forget(): void {
    try {
      this.#storage.removeItem(this.#key);
      this.#storage.setItem(this.#forgetKey, String(Date.now()));
      this.#storage.removeItem(this.#forgetKey);
    } catch {
      /* nothing was stored */
    }
    this.#clear();
  }

  /** Drops this page's copy only (the app stopping), leaving what is stored. */
  drop(): void {
    this.#token = null;
  }

  #clear(): void {
    this.#token = null;
    this.#onForget();
  }

  #read(): string | null {
    try {
      return this.#storage.getItem(this.#key);
    } catch {
      return null;
    }
  }
}
