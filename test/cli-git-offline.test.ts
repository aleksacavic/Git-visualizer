// The command line's Git uses no transport, whatever a user's settings allow (src/node/git.ts; Codex review 6 round 9,
// beside BR-71). `-c protocol.allow=never` is only a default: a `protocol.<name>.allow=always` in any configuration
// outranks it, so Git could reach a partial clone's promisor remote where lazy fetching isn't also off. An empty
// GIT_ALLOW_PROTOCOL allows none and wins over every setting. Checked with the local file transport (a setting given on
// the command line, as a user's own would be): nothing here can reach the network. Offline.
import { afterAll, describe, expect, it } from "vitest";
import { git } from "../src/node/git.ts";
import { makeRepo, type Repo } from "./helpers/repo.ts";

const repos: Repo[] = [];
afterAll(() => repos.forEach((r) => r.cleanup()));

describe("the command line's Git is offline (round 9)", () => {
  it("refuses even the file transport that a setting allows", () => {
    const other = makeRepo({ "a.txt": "a\n" });
    const here = makeRepo({ "b.txt": "b\n" });
    repos.push(other, here);
    other.commit("a");
    here.commit("b");
    expect(() => git(here.dir, ["-c", "protocol.file.allow=always", "ls-remote", `file://${other.dir}`])).toThrow(/transport 'file' not allowed/);
  });
});
