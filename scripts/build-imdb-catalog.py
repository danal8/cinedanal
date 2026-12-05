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
