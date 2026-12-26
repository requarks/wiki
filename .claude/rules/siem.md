---
paths:
  - "backend/modules/siem/**"
  - "backend/models/siem.ts"
  - "backend/models/auditLog.ts"
  - "backend/api/siem.ts"
  - "backend/helpers/siem*.ts"
  - "backend/tasks/workers/dispatch-siem-events.ts"
  - "frontend/src/components/AuditSiem.vue"
---

# SIEM forwarding

The audit log, streamed to a security platform as it is written. Configured on the **SIEM** tab of
`/_admin/audit`, for the whole instance, one platform at a time; the settings of the others are kept.
`models/siem.ts` is all of it but the formats. Everything here takes `manage:system`, not `read:audit`:
it sends the whole log wherever the caller says.

- **A platform is a directory under `modules/siem/`**: a `definition.yml` (`props` as every module
  declares them, plus `requires` and `instructions`, one setup step per line) and a `siem.ts` exporting
  a `SiemModule`. `send` returns once the platform has ACCEPTED every event and throws otherwise.
  Watch for one that answers 200 to a refusal, as Elasticsearch's `_bulk` does. Every directory there is
  a platform somebody can pick, so what two of them share lives in `helpers/siemProtocols.ts` (HEC,
  syslog), `siemFormat.ts` (ECS, CEF, LEEF, RFC 5424; tested) and `siemTransport.ts`.
- **An outbox, not a job per entry.** `auditLog.record` writes the entry and its `siemOutbox` row in one
  statement; the `dispatchSiemEvents` worker claims them in batches and deletes each once accepted. So
  delivery is at least once, and the `id` tells a repeat. A failed run is not a failed job: it is kept in
  the `siemState` settings row, shown on the tab, and asks for its own retry with a growing delay.
- **A refused event holds up everything behind it**, on purpose: skipping it would be a silent gap.
  Which makes it a module's job never to send one a platform will refuse for ever. That is why `meta`
  is capped, why it is a string in ECS (its keys change type between actions, and an index does not
  forgive that), and why a client address that is not an IP address is left out.
- **Whoever turns this off is reported by it.** `updateSiemConfig` is always queued, regardless of the
  excluded areas, and `handOver` sends it and whatever else was pending to the platform that was in use
  BEFORE the change. Any new way to change these settings has to do the same.
- **`excludedKinds` lists what is left out**, not what is sent, so that a new `AUDIT_KINDS` entry is
  forwarded without anybody having to notice it.
- **Private and loopback addresses are allowed**, unlike for webhooks and storage targets, whose
  permissions can be delegated; this one is `manage:system`'s already, and a collector on the internal
  network is the ordinary case. A cloud metadata service is refused all the same, on the address
  connected to. A mask sent back likewise keeps its secret when the address beside it changes.
- **Sentinel uses the Logs Ingestion API.** Its columns are what the module's `instructions` tell the
  administrator to create the table with, so changing one breaks every table already made.
