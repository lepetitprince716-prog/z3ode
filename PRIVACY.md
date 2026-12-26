# Privacy

This repository never holds anything that identifies a person, a machine or a network, and it holds no images.

- [`tools/privacy_scan.py`](tools/privacy_scan.py) looks for addresses, hostnames, home folders, emails and token shapes, using [`tools/privacy_rules.json`](tools/privacy_rules.json). It names the rule and the place, never the value.
- [`tools/secret_scan.sh`](tools/secret_scan.sh) runs [Betterleaks](https://github.com/betterleaks/betterleaks) for keys and tokens.
- The hooks in [`.githooks/`](.githooks) run both on every commit, commit message and push. Turn them on once in each clone: `git config core.hooksPath .githooks`.
- On GitHub, the Privacy scan workflow runs both over every file and the whole history.

The app itself sends nothing anywhere on its own. It listens on this computer only, and the agents it starts talk to their own services as they do in a terminal.
