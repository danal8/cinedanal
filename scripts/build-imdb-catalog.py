"""Publish year-partitioned IMDb scores for stable client-side pagination."""
import csv
import gzip
import json
from collections import defaultdict
from pathlib import Path
from urllib.request import urlopen


def rows(dataset):
    with urlopen(f"https://datasets.imdbws.com/{dataset}.tsv.gz", timeout=120) as response:
        with gzip.open(response, "rt", encoding="utf-8") as stream:
            yield from csv.DictReader(stream, delimiter="\t", quoting=csv.QUOTE_NONE)


ratings = {r["tconst"]: (round(float(r["averageRating"]) * 10), int(r["numVotes"]))
           for r in rows("title.ratings")}
groups = defaultdict(list)
types = {"movie": "movie", "tvMovie": "movie", "tvSeries": "tv", "tvMiniSeries": "tv"}
for title in rows("title.basics"):
    key = title["tconst"]
    year = title["startYear"]
    kind = types.get(title["titleType"])
    if key in ratings and kind and year.isdigit() and title["isAdult"] == "0":
        score, votes = ratings[key]
        groups[kind, year].append([score, votes, key, title["primaryTitle"], title["originalTitle"]])

root = Path("data/imdb-catalog")
root.mkdir(parents=True, exist_ok=True)
manifest = defaultdict(list)
buckets = defaultdict(list)
all_time = defaultdict(list)
for (kind, year), entries in sorted(groups.items()):
    entries.sort(key=lambda row: (-row[0], -row[1], row[2]))
    for row in entries:
        buckets[kind, row[0]].append([*row, int(year)])
        if row[1] >= 25000:
            all_time[kind].append([*row, int(year)])
    if entries:
        manifest[kind].append(year)
    (root / f"{kind}-{year}.json").write_text(json.dumps(entries, ensure_ascii=False, separators=(",", ":")))
for (kind, score), entries in buckets.items():
    entries.sort(key=lambda row: (-row[1], row[2]))
    (root / f"{kind}-score-{score}.json").write_text(json.dumps(entries, ensure_ascii=False, separators=(",", ":")))
    manifest[kind + "Scores"].append(score)
if not all(len(manifest[k]) > 75 for k in ("movie", "tv")):
    raise RuntimeError("Incomplete IMDb catalog")
(root / "years.json").write_text(json.dumps(manifest))

for kind, entries in all_time.items():
    entries.sort(key=lambda row: (-row[0], -row[1], row[2]))
    (root / f"{kind}-all-time.json").write_text(json.dumps(entries, ensure_ascii=False, separators=(",", ":")))

# Prior of 1,000 votes at 7.0 dampens small samples without excluding titles.
for kind in ("movie", "tv"):
    ranked = [row for (media, _), rows_for_score in buckets.items()
              if media == kind for row in rows_for_score]
    ranked.sort(key=lambda r: (-(r[0] * r[1] + 70000) / (r[1] + 1000), -r[1], r[2]))
    files = []
    for offset in range(0, len(ranked), 2000):
        name = f"{kind}-weighted-{offset // 2000}"
        (root / f"{name}.json").write_text(json.dumps(ranked[offset:offset+2000], ensure_ascii=False, separators=(",", ":")))
        files.append(name)
    (root / f"{kind}-weighted.json").write_text(json.dumps(files))

# Load the high end of the chart in one request. Lower score bands remain paginated.
for kind in ("movie", "tv"):
    leaders = [row for score in range(100, 84, -1)
               for row in buckets[kind, score] if row[1] >= 300]
    (root / f"{kind}-leaders.json").write_text(json.dumps(leaders, ensure_ascii=False, separators=(",", ":")))
