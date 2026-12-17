# Codex review 4, round 3: answers

One line per new finding of `review-3.md`: what changed, and the test that failed first.

- **CR-12 (fixed).** `AccessKeys` now treats a key set as trusted for `KEYS_MAX_AGE_MS` from when its own answer was asked for, whenever it arrives: `load` refuses an answer already past that, and doesn't install it, so its waiters fail closed and the next request past the refresh floor fetches again; `key` checks the set's freshness against the clock once more after any wait, just before it returns a key. Test: `test/server.test.ts` "refuses a key from an answer that arrives after its own ten minutes, and takes the next refresh's keys (Codex CR-12)". A refresh's answer holding key-1 is held, key-1 withdrawn, the clock moved past ten minutes with no other request, then the answer released, with an assertion valid throughout. The test failed with 200 for the waiting request. It now checks for 403, then a new fetch letting the replacement key in.
- **CR-13 (fixed, tests only).** Five raw answers were added to the incomplete-listing test in `test/admin.test.ts`, each varying one identity field:
  - an id repeated on the next page with another email;
  - an email repeated on the next page with another id;
  - an email repeated in another casing with spaces;
  - an id repeated within one page;
  - an email repeated within one page.
  
  Each must give `503 seats_unknown` and no grant. The production checks were already there, so the cases were shown to fail by removing each check in turn and restoring it afterwards:
  - without the email check, the three email cases were approved (200);
  - without the id checks (the per-user check, and the final total counted on ids), the two id cases were approved.

`docs/architecture.md` ("As built in step E") records CR-12.
