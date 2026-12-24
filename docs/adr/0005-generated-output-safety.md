# Generated Output Is Built from Data

Agents, `mcp.yaml` and `platforms.*` blocks carry names, keys and values that ULIS does not control, and some come from a remote source. Generators therefore build structured data and quote every name on the way out. They never splice raw source text into a table header, a key or a shell command.

- **Quote, do not filter.** A quoted key cannot end its own quoting whatever it contains, while a denylist has to foresee every trick. `security.blockedCommands` stays unrestricted for the same reason: it is a permission pattern, and a filter would refuse useful ones such as `curl … | sh`. The hook it creates runs a fixed command instead.
- **A generated key beats a pass-through extra.** Generated keys carry the security policy, so an extra with the same name is dropped and a comment in the output says so. Emitting both would let a last-one-wins reader pick the extra.
- **Preview and output share one source.** Hooks derived from a policy, and the list of native config names, each come from one helper or table that the generators, the install and the trust preview all read.
- **Listings are sorted byte by byte**, so the same source gives the same output on every machine.
