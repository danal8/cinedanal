"""List major award wins recorded for the work itself (Wikidata P166)."""
import json
from pathlib import Path
from urllib.parse import urlencode, quote
from urllib.request import Request, urlopen

awards = [
    "Academy Award for Best Picture", "Academy Award for Best International Feature Film",
    "Academy Award for Best Animated Feature", "Academy Award for Best Documentary Feature Film",
    "Palme d'Or", "Golden Lion", "Golden Bear",
    "Primetime Emmy Award for Outstanding Drama Series",
    "Primetime Emmy Award for Outstanding Comedy Series",
    "Primetime Emmy Award for Outstanding Limited or Anthology Series",
    "International Emmy Award for Best Drama Series",
]
articles = " ".join("<https://en.wikipedia.org/wiki/" + quote(name.replace(" ", "_")) + ">" for name in awards)
query = """
SELECT DISTINCT ?type ?id WHERE {
  VALUES ?article { ARTICLES }
  ?article schema:about ?award .
  ?work wdt:P166 ?award .
  { ?work wdt:P4947 ?id . BIND("movie" AS ?type) }
  UNION { ?work wdt:P4983 ?id . BIND("tv" AS ?type) }
}
""".replace("ARTICLES", articles)
request = Request("https://query.wikidata.org/sparql?" + urlencode({"query": query, "format": "json"}),
                  headers={"User-Agent": "CineDanal award catalog (github.com/danal8/cinedanal)"})
with urlopen(request, timeout=90) as response:
    rows = json.load(response)["results"]["bindings"]
catalog = {kind: sorted({int(row["id"]["value"]) for row in rows if row["type"]["value"] == kind})
           for kind in ("movie", "tv")}
if not {496243, 12405}.issubset(catalog["movie"]) or not catalog["tv"]:
    raise ValueError("Incomplete award catalog")
Path("data/imdb-catalog/award-winners.json").write_text(json.dumps(catalog))
print({kind: len(ids) for kind, ids in catalog.items()})
