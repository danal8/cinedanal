import {readFile,writeFile} from 'node:fs/promises';
const api='https://odtbtugzilxsfqxlpofq.supabase.co/functions/v1/cinedanal-api';
const day=86400000;
const today=new Intl.DateTimeFormat('sv-SE',{timeZone:'Europe/Athens'}).format(new Date());
const from=new Date(Date.parse(today)-89*day).toISOString().slice(0,10);
const recent=d=>d>=from && d<=today;
async function request(body){
  for(let i=0;i<3;i++){
    try{
      const res=await fetch(api,{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify(body),signal:AbortSignal.timeout(25000)});
      if(res.ok) return await res.json();
    }catch{}
    await new Promise(resolve=>setTimeout(resolve,500*(i+1)));
  }
  throw Error('Failed '+(body.path||body.action));
}
const tmdb=(path,params={})=>request({action:'tmdb',path,params:{language:'en-US',...params}});
const read=async path=>JSON.parse(await readFile(path,'utf8'));
const official=(await read('data/imdb-ratings.json')).ratings;
const old=await read('data/picks.json').catch(()=>({}));
const out={updatedAt:new Date().toISOString()};
for(const type of ['tv','movie']){
  const tv=type==='tv', field=tv?'first_air_date':'primary_release_date';
  const pool=new Map();
  async function source(name,path,count,params={}){
    for(let page=1;page<=count;page++){
      const data=await tmdb(path,{...params,page});
      for(const [i,item] of data.results.entries()){
        if(item.adult) continue;
        const x=pool.get(item.id)||{...item};
        x[name]??=(page-1)*20+i+1;
        pool.set(item.id,x);
      }
      if(page>=data.total_pages) break;
    }
  }
  await Promise.all([
    source('week','/trending/'+type+'/week',8),
    source('daily','/trending/'+type+'/day',3),
    source('popular','/discover/'+type,2,{sort_by:'popularity.desc'}),
    source('fresh','/discover/'+type,6,{sort_by:'popularity.desc',[field+'.gte']:from,[field+'.lte']:today}),
    ...(tv?[source('airing','/tv/on_the_air',2)]:[])
  ]);
  const prior=new Map((old[type]||[]).map(x=>[x.id,x]));
  const candidates=[...pool.values()].filter(x=>{
    const d=x.first_air_date||x.release_date;
    return d && d<=today && (tv||recent(d));
  });
  const selected=[];
  let failures=0;
  async function worker(){
    while(candidates.length){
      const x=candidates.pop();
      let date=x.first_air_date||x.release_date;
      const prev=prior.get(x.id);
      if(tv && !recent(date)){
        try{
          const info=await tmdb('/tv/'+x.id);
          const season=info.seasons?.filter(s=>s.season_number>1 && recent(s.air_date))
            .sort((a,b)=>b.season_number-a.season_number)[0];
          if(!season) continue;
          date=season.air_date;
          x.season=season.season_number;
        }catch{failures++;continue;}
      }
      if(!tv){
        x.origin_country=x.origin_country?.length?x.origin_country:prev?.origin_country;
        if(!x.origin_country?.length){
          try{
            const info=await tmdb('/movie/'+x.id);
            x.origin_country=info.origin_country?.length?info.origin_country:info.production_countries?.map(c=>c.iso_3166_1);
            x._imdbId=info.imdb_id;
          }catch{failures++;continue;}
        }
      }
      x.eventDate=date;
      delete x.overview;
      delete x.backdrop_path;
      selected.push(x);
    }
  }
  await Promise.all(Array.from({length:5},worker));
  if(failures>10||selected.length<20) throw Error('Insufficient coverage '+type);
  const years=new Map();
  for(let i=0;i<selected.length;i+=25){
    const chunk=selected.slice(i,i+25);
    const {results}=await request({action:'ratings',items:chunk.map(x=>({mediaType:type,tmdbId:x.id,imdbId:x._imdbId||null}))});
    for(const [j,x] of chunk.entries()){
      const prev=prior.get(x.id);
      const r=results[j]||{};
      const id=x._imdbId=r.imdbId||x._imdbId||prev?._imdbId||null;
      const year=(x.first_air_date||x.release_date).slice(0,4);
      if(!years.has(year)){
        const rows=await read('data/imdb-catalog/'+type+'-'+year+'.json').catch(()=>[]);
        years.set(year,new Map(rows.map(([score,votes,key])=>[key,{r:score/10,v:votes}])));
      }
      const annual=years.get(year).get(id);
      const rating=official[id]?.r||r.imdbRating||annual?.r||prev?._imdbRating||null;
      if(rating) x._imdbRating=rating;
      x._metascore=r.metascore||prev?._metascore||null;
      const votes=official[id]?.v||annual?.v||0;
      const confidence=votes?votes/(votes+500):0.25;
      const quality=rating?6.5+(rating-6.5)*confidence:6.5;
      const rank=n=>n?1/Math.sqrt(1+(n-1)/20):0;
      const age=(Date.parse(today)-Date.parse(x.eventDate))/day;
      x.score=+(3*quality+25*rank(x.week)+20*(1-age/90)+15*Math.min(1,Math.log1p(x.popularity||0)/Math.log(101))+10*rank(x.daily)).toFixed(4);
    }
  }
  out[type]=selected.sort((a,b)=>b.score-a.score||a.id-b.id);
  console.log(type,selected.length,selected.filter(x=>x.season).length,'returns');
}
await writeFile('data/picks.json',JSON.stringify(out));
