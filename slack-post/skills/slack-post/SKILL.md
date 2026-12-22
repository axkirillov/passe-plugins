---
name: slack-post
description: Post a Slack message only after the user approves the draft on a Passe card, using passe slack-post. Use whenever a session wants to send, reply to or share a file in Slack.
---

# Posting to Slack

Never post to Slack any other way: not with the Slack CLI's `post`, the Slack API or a browser. Every message goes through `passe slack-post`, which shows your draft on a card. It posts only if the user sends it unchanged.

## Before drafting

Run `passe slack-post --rules` and follow the drafting rules it prints.

## Requesting a post

Run it **in the background** with the draft on stdin, then end your turn and wait:

```sh
passe slack-post C0123456 1731141000.123456 <<'MSG'
The feed is running again.
MSG
```

- `CHANNEL` is a channel, DM or user ID. Add `THREAD_TS` to reply in a thread.
- Plain messages take markdown (`**bold**`, `_italic_`, `` `code` ``, lists, `[text](https://…)`).
- Add `--file PATH` to post a file with the message. Then Slack reads the text as mrkdwn: use `*bold*` and `<https://…|text>`.

## Outcomes

- `passe: <permalink>`, exit 0: the message was posted.
- A diff of your draft: the user edited it and nothing was posted, whether they pressed Send or Reject. Start from their text: follow any instruction in it (such as "shorter" or "don't send"), otherwise keep their wording, fix typos, grammar and punctuation without changing meaning, and request a new post. If they restore their original wording, keep it.
- **Skip** returns `Skipped. No Slack post needed. Continue the task.` Continue without requesting another post.
- **Reject** on an unedited draft returns `Draft rejected. Nothing was sent. Wait for feedback before trying again.` Wait for the user's feedback before revising or requesting another post.
- If you receive `the user replied with "not sent"`, do not ask again unless the user requests it.
- `passe: <error>`, exit 1: posting failed. Report it and do not retry automatically, because Slack may have received part of it.
