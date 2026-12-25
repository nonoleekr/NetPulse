# How NetPulse works, in plain language

This guide is for someone new to networking or web apps. Start the demo and keep it open while you read:

```powershell
npm ci
npm run demo
```

Then open <http://localhost:5174>.

## The idea

Your website can stop working while you sleep. A monitoring tool visits it again and again, writes down what happened, and tells you when something changes. NetPulse does this from your own computer.

Each visit is called a **probe**. Each thing you watch is called a **monitor**.

## Three ways to check a service

Imagine checking on a shop:

| Check | Shop version | What it proves |
| --- | --- | --- |
| **ICMP** (ping) | Is the building there? | The machine answers. |
| **TCP** | Is the door open? | A program is accepting connections on that port. |
| **HTTP** | Does someone serve me? | The website gives a proper reply. |

A machine can answer a ping while its website is broken, so pick the check closest to what your users need.

## Reading the numbers

- **Latency** is how long a reply took, in milliseconds (ms). 1,000 ms is one second.
- **Sampled availability** is the share of probes that worked. If 133 of 143 worked, that is 93.01%.
- **Outage** means several probes failed in a row. NetPulse waits for three, because one failure can be a brief glitch.
- **Baseline** is what is normal for this service. 200 ms is fine for one service and a warning sign for another, so NetPulse compares recent probes with earlier ones.

## Try it in the demo

1. Find **Payments API**. It is down, and the red bars are failed probes.
2. Read **Network analysis**. "Elevated recent latency" says the shop website became slower. It still works, so a simple up-or-down check would miss this.
3. Under **Diagnostics**, choose **Shop website** and press **Inspect TLS**. Its security certificate runs out in 12 days.
4. Press **Refresh analysis**. The certificate is now listed as a warning.

## What happens inside

```mermaid
flowchart LR
  You[Dashboard in your browser] -->|asks for data| API
  Scheduler -->|every 30 seconds| Probe
  Probe -->|visits| Service[The service you watch]
  Probe -->|saves the result| Database[(Database)]
  API -->|reads| Database
  API -->|says something changed| You
```

- The **scheduler** decides when to probe.
- The **database** keeps every result, so history survives a restart.
- The **API** is how the dashboard asks for data. A **WebSocket** is a connection that stays open, so the API can tell the dashboard about changes at once.

## How the demo differs

The demo has no scheduler, database or API. A small stand-in ([`server.ts`](../../apps/web/src/demo/server.ts)) runs inside the browser tab and gives the same kinds of replies. The rest of the dashboard can't tell the difference, because it only knows which questions it can ask and what the answers look like. Programmers call that agreement an **interface**.

The names and readings are made up, but the findings are not written by hand. The demo runs the same rules as the real app, from [`analysis.ts`](../../apps/api/src/analysis.ts).

This also makes the demo safe to share. The real API has no login, so putting it online would let strangers use it. The demo is only files, with nothing behind them.

## The business side

- **Downtime costs money.** A rough estimate is sales per hour × hours down. A shop selling RM 500 an hour loses about RM 1,000 in a two-hour outage, before counting lost trust.
- **Promises have numbers.** Companies often promise a level of uptime in a contract called an **SLA** (service level agreement). In a 30-day month, 99% allows about 7 hours 12 minutes of downtime, and 99.9% allows about 43 minutes.
- **More uptime costs more.** The useful question is how much an hour of downtime costs, compared with the price of preventing it.
- **Show it, don't describe it.** Few people will install a project to see it. A demo they can click lets them judge it in a minute.

## Dependencies: a real example

NetPulse uses a tool called Prisma to talk to its database. Prisma installs `mysql2`, a package for a different database that NetPulse never uses. When a security problem was found in `mysql2`, NetPulse's automatic checks failed.

The fix was one line under `overrides` in [`package.json`](../../package.json), asking for a repaired version. Installing one package can bring in many others, so projects check them automatically.

## Words to know

| Word | Meaning |
| --- | --- |
| DNS | The internet's phone book: turns a name like `example.com` into an address |
| TLS certificate | Proof that a website is who it says it is; it has an expiry date |
| Port | A numbered door on a computer; websites usually use 443 |
| CI | Automatic checks that run whenever code is pushed |
