# Lodestone fixtures

Real responses saved on 2026-12-12 for Track C (C0 in
[`docs/plans/ffxiv-page.md`](../../../../docs/plans/ffxiv-page.md)), for
the source client's and parsers' tests. Saved as served; the JSON only
reindented. Don't edit them to suit a test: save a new one instead.

| File | Fetched from | Shows |
|---|---|---|
| `lodestonenews-all-na-2026-12-12.json` | `https://lodestonenews.com/news/all?locale=na` | All six categories in one answer; maintenance with `start` and `end`; topics with `image` and `description`; developers' blog posts with tag-URI IDs |
| `lodestonenews-all-jp-2026-12-12.json` | `…/news/all?locale=jp` | The same in Japanese: other IDs and URLs for the same posts, maintenance with `start` and `end` null, follow-ups marked without a `:` suffix |
| `lodestonenews-maintenance-fr-2026-12-12.json` | `…/news/maintenance?locale=fr` | French maintenance, every `start` and `end` null |
| `lodestonenews-maintenance-de-2026-12-12.json` | `…/news/maintenance?locale=de` | German maintenance, times on 19 of 20 (one title's date written "1. Dec." has none), one window ending before it starts, and follow-ups whose titles don't match their base post's |
| `lodestonenews-maintenance-eu-2026-12-12.json` | `…/news/maintenance?locale=eu` | EU maintenance, mostly the same windows as NA (two starts differ), British spelling, some title dates a day later |
| `lodestonenews-maintenance-current-na-2026-12-12.json` | `…/news/maintenance/current?locale=na` | Current maintenance by kind (`companion`, `game`, `lodestone`, `mog`, `psn`), all empty that day |
| `lodestone-atom-news-na-2026-12-12.xml` | `https://na.finalfantasyxiv.com/lodestone/news/news.xml` | Square Enix's Atom feed: notices, maintenance, status and updates, each with the post's whole body as HTML; one notice (Dec. 8) that `/news/all` lacks |
| `lodestone-atom-news-jp-2026-12-12.xml` | `https://jp.finalfantasyxiv.com/lodestone/news/news.xml` | The same in Japanese: maintenance bodies give their times in Japan time |
| `lodestone-atom-news-fr-2026-12-12.xml` | `https://fr.finalfantasyxiv.com/lodestone/news/news.xml` | The same in French: times in Paris time |
| `lodestone-atom-topics-na-2026-12-12.xml` | `https://na.finalfantasyxiv.com/lodestone/news/topics.xml` | The topics feed: each topic's whole body as HTML |
| `lodestone-atom-topics-eu-2026-12-13.xml` | `https://eu.finalfantasyxiv.com/lodestone/news/topics.xml` | The same topics as NA's, saved for C5: dates written "Friday, 4 December 2026 at 11:00 (GMT) / 22:00 (AEDT)", one time given in two zones with its own date across midnight, and a zone without brackets |
