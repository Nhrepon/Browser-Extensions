# KW Sidebar – Keyword Details for Search Results (v1.2)

Shows keyword details on the right side of Google, Bing, DuckDuckGo and Yahoo result pages.

**Author:** Nur Hossain Repon · http://nhrepon.com/

## Install (Chrome / Edge / Brave)
1. Unzip. 2. Open `chrome://extensions`, enable **Developer mode**.
3. **Load unpacked** → select the `kw-sidebar` folder (contains `manifest.json`).
4. After updating files, click the reload icon on the extension card.

## Data shown
| Field | Source | Real or estimate |
|---|---|---|
| Ranking possibility (0–100) | difficulty + weak-site/UGC presence + exact-match titles + long-tail | estimate (explained by chips) |
| Difficulty | your API > Open PageRank authority of top-10 > on-page heuristic | labelled by source |
| Trend (12 months, direction, % change, peak month, sparkline) | Google Trends (unofficial endpoints) | real, may be rate-limited |
| Rising / top related queries | Google Trends | real |
| Commercial value | number of ads on the SERP | proxy for CPC, not real CPC |
| SERP features, ads count, UGC / big-brand flags | page DOM | real (selectors may break) |
| Domain authority per result | Open PageRank (free key) | real |
| Volume, CPC, competition, KD | your own API (⚙ → "Your data API URL") | real if your API is |
| Keyword ideas, questions | Google Autocomplete | real |

## Settings (⚙ in the panel)
- **Trends country code** e.g. `BD` (blank = worldwide).
- **Open PageRank key** – free key from keywordseverywhere.com/openpagerank. Free keys are bound to one IPv4 address; set it on the account page. Results are cached 7 days.
- **Your data API URL** – GET `?q=<keyword>&country=<CC>` must return JSON:
  `{ "volume": 5400, "cpc": 1.2, "competition": 0.4, "difficulty": 41, "updatedAt": "2026-11" }`
  Only localhost / 127.0.0.1 are allowed by default; add other hosts to `host_permissions`.

## Connect to the local SEO Hub (Next.js + SQLite)
In ⚙ set **Your data API URL** to `http://localhost:3000/api/keyword` (volume/CPC/difficulty come from your database).
Tick **Send results-page snapshots** to push each analysed results page to `POST /api/serp`; the hub then collects trends,
authority and (if configured) volume for that keyword automatically. Off by default.

## Files
- `manifest.json` · `extension.js` (UI + analysis) · `background.js` (network calls)
