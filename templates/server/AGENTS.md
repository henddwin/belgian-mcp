# Example for agents

TEMPLATE: what an AI agent must know before using the `example_*` tools. Every fact links to its source, with the
date you read it. Mark anything you could not confirm on a primary source as **unverified**.

Sources: the [Example API reference](https://docs.example.com/api), checked on DD Month YYYY.

## The data model in plain words

TEMPLATE: the main objects, how they relate, and which id an agent needs for which tool.

* **Account**: the one company this server works inside.
* **Item**: something in the account with a title, a state (`open`, `paid`, `cancelled`) and an amount in EUR.

## Belgian specifics

TEMPLATE: how this software stores enterprise numbers (BE0xxx.xxx.xxx or 10 digits), VAT numbers and rates, Peppol
ids, the PCMN account codes, languages (nl, fr, de, en) and the fiscal year. Read
[guides/belgium.md](../../guides/belgium.md) first and only write what is specific to this software.

## Rate limits

TEMPLATE: the documented limits and what the server does on a 429 (it returns the error with the wait time).

## Gotchas

TEMPLATE: the things that make an agent give a wrong answer: dates in local time or UTC, amounts in cents or euros,
paging that stops silently, soft-deleted records, fields that are empty for some plans.

## Before you write

Write tools exist only with `EXAMPLE_ALLOW_WRITE=1`. Before calling one, tell the user exactly what will happen and
get a yes. TEMPLATE: name each write tool and what it changes for the customer (money moves, a mail is sent, it cannot
be undone).

## Good first questions

* "Is the Example connection working?"
* "Which items are still open, oldest first?"
