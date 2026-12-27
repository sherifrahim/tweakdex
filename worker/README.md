# Worker

Python service for repository ingestion and static IPA intelligence. It has no inbound network
surface. It claims jobs from `public.ingestion_jobs` (see `docs/03-api-architecture.md`).

Built so far (milestone 6 core):

- `ipa.py`: zip safety checks, `Info.plist`, embedded provisioning profile, Mach-O slices.
- `macho.py`: bounds-checked load commands, FairPlay encryption state, linked libraries,
  code signature (identifier, team ID, entitlements).
- `policy.py`: hard blocks (encrypted or decrypted App Store binaries) and review findings
  (injection libraries, enterprise profiles, bundle mismatch, private entitlements).
- `cli.py`: `ioscracks-inspect path/to/app.ipa` prints JSON. Exit 1 when blocked, 2 when malformed.

Not built yet: the job loop, R2 streaming, malware scan adapters and the repository crawler
(milestones 5 and 6). Uploaded code is never executed by design.

```bash
python3 -m pip install -e '.[dev]'
python3 -m pytest
```
