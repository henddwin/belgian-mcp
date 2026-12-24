# Tellent Recruitee for agents

What an AI agent must know before using the `recruitee_*` tools.

Sources, all read on 24 December 2026: the [Recruitee API reference](https://docs.recruitee.com/reference/getting-started)
(endpoint pages linked below), Tellent's [/offers refactor and rate limiting document](https://www.tellent.com/hubfs/API%20Changes_Offers%20and%20Rate%20Limiting.pdf)
and the [API FAQ](https://support.recruitee.com/en/articles/8213076-faq-api).

## The data model in plain words

* **Company.** One Recruitee account. Every call is scoped to its id (`/c/<company_id>/...`); a token works for one
  company only ([getting started](https://docs.recruitee.com/reference/getting-started)).
* **Offer.** A job or a talent pool (`kind` is `job` or `talent_pool`). Its `status` is one of `draft`, `internal`,
  `published`, `closed`, `archived` ([offers/:id](https://docs.recruitee.com/reference/offersid-get)). An offer has a
  department, locations, a recruiter, a hiring manager and a pipeline template with ordered stages.
* **Pipeline stage.** A step such as "Phone interview". The stage list of a job comes with
  `recruitee_get_offer` (`pipeline_template.stages`).
* **Candidate.** A person, with emails, phones, tags, a source (`career_site`, `email`, `manual`, `import`) and GDPR
  fields ([search](https://docs.recruitee.com/reference/searchnewcandidates)).
* **Placement.** A candidate on one offer, with the current stage and whether they were disqualified (and why). One
  candidate can have several placements. "Who is in stage X for job Y" means: search candidates, then read their
  placements.
* **Department** and **location.** Lookup lists; use their ids to filter offers
  ([departments](https://docs.recruitee.com/reference/departments-get), [locations](https://docs.recruitee.com/reference/locations)).

## Belgian specifics

Recruitee is not Belgian software and stores nothing Belgian-specific such as enterprise numbers or PCMN codes. What
matters for Belgian use:

* **Languages.** Offers and locations carry a `lang_code` and can have translations
  ([locations](https://docs.recruitee.com/reference/locations)). A Belgian company often posts the same job in Dutch
  and French; read the translations before saying a job exists in only one language. See
  [guides/belgium.md](../../guides/belgium.md) for the language regions.
* **Locations** have a `country_code` (`BE` for Belgium) and free-text city names, so "Gent", "Ghent" and "Gand" can
  all occur. Search with `recruitee_list_locations` rather than matching one spelling.
* **GDPR.** Each candidate has `gdpr_status` and `gdpr_expires_at` (end of the retention period), and search filters
  exist for open correction and removal requests ([search](https://docs.recruitee.com/reference/searchnewcandidates)).
  Treat candidate data as personal data: answer with counts and names only as far as the question needs.

## Rate limits

1000 requests per minute per API token. Over the limit Recruitee answers 429 with an `x-ratelimit` header about the
remaining quota ([getting started](https://docs.recruitee.com/reference/getting-started),
[Tellent document](https://www.tellent.com/hubfs/API%20Changes_Offers%20and%20Rate%20Limiting.pdf)). The server
returns that error; wait and try again.

## Gotchas

* **The token is a user.** Results show only what the token's user may see. A reviewer's token may miss jobs and
  candidates an admin sees. Say so when a list looks short.
* **Times in filters are Unix seconds**, for example `{"field":"created_at","gte":1767225600}` for 1 January 2026
  00:00 UTC ([search](https://docs.recruitee.com/reference/searchnewcandidates)). Belgian time is UTC+1 in winter and
  UTC+2 in summer. Response dates are ISO strings in UTC.
* **Paging.** Candidate search returns 60 by default; `total` says how many match. Offers return up to 1000 per page
  with `meta.total_count` ([Tellent document](https://www.tellent.com/hubfs/API%20Changes_Offers%20and%20Rate%20Limiting.pdf)).
  Do not report a count from one page as the total.
* **Counters need include.** `/offers` returns a basic record; candidate counts only come with `include: ["counters"]`
  and the description only with `include: ["description"]`.
* **Filter shapes differ.** Some filters use `field` (`{"field":"status","in":["qualified"]}`), others `filter` with a
  nested object (`{"filter":"stages","name":{"in":["Phone interview"]}}`). Copy the shape from the reference table.
  Whether status values are matched case-sensitively is **unverified**.
* **Several placements per candidate.** A candidate disqualified on one job can still be active on another.
* **Talent pools are offers too.** Filter or check `kind` when the question is about jobs only.

## Before you write

The write tool exists only with `RECRUITEE_ALLOW_WRITE=1`. Before calling it, tell the user exactly what will happen
and get a yes.

* `recruitee_create_candidate` adds a person to the account as if a user added them by hand: the candidate gets no
  confirmation mail, the profile says it was added by the token's user, and with `offer_ids` the candidate lands in
  each job's default stage ([candidates](https://docs.recruitee.com/reference/candidates-post)). This stores personal
  data; only do it when the candidate agreed to be in the company's recruitment files. Recruitee may flag the new
  record as a duplicate of an existing one (`duplicates` in the reply); tell the user.

## Good first questions

* "Is the Recruitee connection working?"
* "Which jobs are published right now, and how many candidates does each have?"
* "Who is in the phone interview stage for the backend developer job?"
* "Which candidates were added this month through the career site?"
* "Whose GDPR retention period ends in the next 30 days?"
* "Which offices do we hire for, and which jobs are linked to the Gent location?"
