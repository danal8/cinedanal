import {readFile, writeFile} from 'node:fs/promises';

const year = new Date().getUTCFullYear();
const keys = [];
for(const kind of ['movie','tv']){
  const rows = JSON.parse(await readFile(`data/imdb-catalog/${kind}-${year}.json`));
  const allTime = JSON.parse(await readFile(`data/imdb-catalog/${kind}-all-time.json`));
  const leaders = JSON.parse(await readFile(`data/imdb-catalog/${kind}-leaders.json`));
  const supported = leaders.filter(([score, votes]) =>
    6.5 + (score / 10 - 6.5) * votes / (votes + 500) >= score / 10 - 0.9);
  const ids = new Set([...supported.slice(0,240), ...allTime.slice(0,100), ...rows.slice(0,240)].map(row => row[2]));
  for(const id of ids) keys.push([kind,id]);
}
const cards = {};
await Promise.all(Array.from({length:8}, async () => {
  for(let entry; (entry = keys.shift()); ){
    const [kind, id] = entry;
    try{
      const response = await fetch('https://odtbtugzilxsfqxlpofq.supabase.co/functions/v1/cinedanal-api', {
        method:'POST', headers:{'Content-Type':'application/json'},
        body:JSON.stringify({action:'tmdb', path:'/find/'+id, params:{language:'en-US',external_source:'imdb_id'}}),
        signal:AbortSignal.timeout(20000)
      });
      if(!response.ok) continue;
      const data = await response.json();
      const items = data[kind+'_results'];
      if(!Array.isArray(items)) continue;
      const card = items[0];
      if(card && kind === 'movie' && !card.production_countries){
        const details = await fetch('https://odtbtugzilxsfqxlpofq.supabase.co/functions/v1/cinedanal-api', {
          method:'POST', headers:{'Content-Type':'application/json'},
          body:JSON.stringify({action:'tmdb', path:'/movie/'+card.id, params:{language:'en-US'}}),
          signal:AbortSignal.timeout(20000)
        });
        if(details.ok) card.production_countries = (await details.json()).production_countries;
      }
      if(card){ delete card.overview; delete card.backdrop_path; }
      cards[id] = card || null;
    }catch{ /* Uncached cards are resolved when the catalog is browsed. */ }
  }
}));
await writeFile('data/imdb-catalog/front-cards.json',JSON.stringify(cards));
