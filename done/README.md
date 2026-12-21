# Done

Install with `passe plugin install axkirillov/passe-plugins done`. Requires a Passe build with `doneHistory` support.

The Done tab lists completed sessions that have a Jira ticket. Select a session name to open its task, or select its ticket key to open the issue. The plugin does not contact Jira or change any ticket status.

The plugin reads and writes the existing `~/.passe/done/*.json` files in place. Removing it hides the tab and stops recording new entries; it does not delete history or change how sessions finish.
