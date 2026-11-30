# Ouroboros Provider

`@deepseek-ai/ouro-provider` is an independent Workloom extension that connects a
Loom Task to a real Ouroboros Master. It is built only on Workloom's published
extension contract: no deep imports into the Host and no private Loom state.

## What it contributes

| Surface | What it does |
| --- | --- |
| Controlled methods | `ouroboros.create-run`, `ouroboros.get-run`, `ouroboros.list-runs`, `ouroboros.get-report`, `ouroboros.task-ref` |
| Agent tool path | The same methods reach the model through Loom's `loom_call_extension` tool; Loom checks the Session→Task binding and the extension policy before the call happens |
| Tests tab | A conversation view registered through `conversation.view`, which Loom renders as the task panel's 测试 tab |

Availability is a Loom decision, never a caller claim: a Task entry wins over the
catalog entry, and both win over the registered default. A disabled extension
reports its reason instead of running, and the tab says so in place.

## Configuration

The profile owns `baseUrl`, `envId`, `username`, `passwordEnv`, and `deadlineMs`.
The plugin passes that configuration as the extension's registered `profileConfig`,
so Loom validates it once at registration and activation always uses the Provider's
value. Callers cannot forward a different connection target.

The password is read from the named process environment variable on the first call
that needs it. Activation never resolves it, so a missing credential fails the call
closed with `invalid_config` instead of preventing the extension from loading. The
value is never stored in the profile configuration, logs, errors, or test snapshots.

## Task attribution

Every run keeps two facts: who started it (`triggered_by`, an Ouroboros user) and
which Loom Task it belongs to (`external_ref`, an opaque string Ouroboros stores and
echoes but never interprets).

- `ouroboros.create-run` stamps `external_ref = loom:<taskId>` on the way in.
- `ouroboros.list-runs` reads `?external_ref=loom:<taskId>` first and merges the
  unclaimed history of the same Ouroboros user only when the caller asks for it
  (`onlyTask: false`, the tab's 全部 switch).
- `ouroboros.get-run` and `ouroboros.get-report` verify the ownership fields on the
  requested detail itself; neither needs a list request or a recent-history window.
  A reference to a different task always wins over session memory or matching username.
- `ouroboros.task-ref` returns `{ ref: "loom:<taskId>" }` so a producer outside the
  extension — the `ouroboros-case-author` skill, or `ouro_agent.py run` from a shell —
  can stamp the same value with `--external-ref` without knowing Loom internals.

A run created without that flag stays unclaimed: it shows under the same-user
history and can never be claimed retroactively, because the reference is written at
creation time and is immutable afterwards.

## Cost of one call

Ouroboros login is deliberately slow (password hashing), so the Provider logs in once
per process and reuses the cookie, retrying once after a `401`. Finished run reports
are immutable and are cached per client; the tab prefetches the first few and shares
an in-flight read between a prefetch and a selection.

## Failure codes

Failures are `OuroborosProviderError`, which extends the Loom extension error, so
Loom forwards the code instead of collapsing every failure into invalid input:
`invalid_config`, `invalid_input`, `authentication_failed`, `run_not_found`,
`remote_failed`, `deadline_exceeded`. A missing password names the environment
variable it looked for, without revealing any secret.

## Development

The required `dsh-workloom` peer must implement the caller-aware extension contract
(`handle(input, caller)`, tested against Workloom commit `3257eec` or a compatible
successor). The package version alone does not identify this unreleased contract.
For development and CI, install dependencies in both repositories, then select
an explicit Workloom source checkout; neither repository needs a particular parent
directory. Only the real-Host integration test loads the host implementation.

```powershell
pnpm install --frozen-lockfile
node scripts/link-workloom.mjs <path-to-workloom-checkout>
pnpm run typecheck
pnpm test
pnpm run build
```

The repository is verified against an isolated Workloom profile rather than a daily
one, because a Loom catalog is written by the Loom build that owns it.
