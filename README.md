# Ouroboros Provider

`@deepseek-ai/ouro-provider` is an independent Workloom extension that maps
Workloom controlled `create-run` and `get-run` calls to a real Ouroboros Master.

## Configuration

The profile owns `baseUrl`, `envId`, `username`, `passwordEnv`, and `deadlineMs`.
The plugin passes that configuration as the extension's registered `profileConfig`, so
Loom validates it once at registration and activation always uses the Provider's value.
Callers cannot forward a different connection target. Whether the extension is enabled
for a Task remains a Loom decision.

The password is read from the named process environment variable on every call.
Activation never resolves it, so a missing credential fails the call closed with
`invalid_config` instead of preventing the extension from loading. The value is never
stored in the profile configuration, logs, errors, or test snapshots.

## Controlled methods

- `ouroboros.create-run`: maps one Workloom `caseName` to an Ouroboros case run.
- `ouroboros.get-run`: reads and validates one Ouroboros run report.

Non-empty `variables` are rejected because the verified Ouroboros `/runs` request
has no variables field. Task requests cannot override connection or credentials.

## Known limitations

The current Workloom controlled API contract does not pass trusted session/task
identity into the handler, so this Provider does not claim per-run ownership
isolation beyond the Host binding and policy checks performed before invocation.
Request cancellation propagation is not part of the current Loom contract;
network deadlines are owned by this Provider.
