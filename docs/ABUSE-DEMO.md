# Abuse and race demo (on camera, about 40 seconds)

Runs the tool library's real server code (its copy of `holds/server`) against an in-memory database, with a clock the script moves so expiry shows in seconds. It touches no live site and no live data.

```sh
npm run demo:abuse
```

Each beat prints `ok` with the real status code, then the exact reason the server gave. The last line is "Every guard held." A test runs the same script (`tests/library.test.mjs`, "abuse demo").

## Shot list

| Beat | On screen | Say |
| --- | --- | --- |
| 1 | `Jo asks again, same tool, email typed differently: 409` | "Same person, same tool, a second request. Refused, even with the email typed differently." |
| 2 | `requests 1 to 6 ... 6`, `the 7th request ... 429` | "Six requests an hour from one address. The seventh is refused." |
| 3 | `approvals that succeeded: 1`, `refused with 409: 1`, `declined in the same transaction` | "Two people want the same hour, and the coordinator clicks approve on both at once. One wins. The other is declined in the same transaction, so nobody waits on a time that's gone." |
| 4 | `Sam's request: requested`, `one minute past that: expired`, `Sam can ask again: 201` | "Nobody answers in time, so it expires on its own, and Sam can ask again." |
| 5 | `refused: 422` with "can't book, take payment or skip" | "And a request that tries to book or pay is refused by the server itself, not just the model." |

Record it in a terminal at a large font, one take, no cuts. If any line says `BAD`, stop: don't record a failing run.
