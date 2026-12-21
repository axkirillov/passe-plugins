# Relay for Passe

Install Relay and make its CLI available to Passe. Install the plugin with
`passe plugin install axkirillov/passe-plugins relay` and restart Passe.
To turn the integration off, finish open requests, run `passe plugin remove relay`
and restart Passe. A path in `init.ts` also loads the plugin. Remove that line if
you selected it by path.

The plugin connects Relay's queue, presence, history, priority and session skills.
It adds a group and sender caption when the line is loaded, and wake on reply
when waiting is enabled. Both additions are optional.

The contract directory contains the runtime modules from
`@axkirillov/relay-contract` 0.1.0 under its MIT license. The plugin works from
a copied folder without npm installation.
