// IMDb scores are sorted offline. TMDb supplies the card for each matching IMDb ID.
const imdbCatalogRoot = 'https://raw.githubusercontent.com/danal8/cinedanal/main/data/imdb-catalog/';
async function readRankedCatalog(file){
  const response = await fetch(imdbCatalogRoot + file + '.json');
  if(!response.ok) throw Error('IMDb catalog ' + response.status);
  return response.json();
}

async function makeImdbReader(search){
  const media = search.mediaType;
  const from = Number(els.dateFrom.value) || 0;
  const to = Number(els.dateTo.value) || Infinity;
  const oneYear = from === to;
  const [catalog, cachedCards, years] = await Promise.all([
    oneYear ? Promise.resolve([]) : readRankedCatalog(media + '-weighted'),
    readRankedCatalog('front-cards').catch(() => ({})),
    oneYear ? readRankedCatalog('years') : Promise.resolve(null),
  ]);
  const query = els.query.value.trim().toLocaleLowerCase();
  const fits = ([score, votes, id, title, original, year]) =>
    score >= search.minimum * 10 && (oneYear || (year >= from && year <= to)) &&
    (!query || title.toLocaleLowerCase().includes(query) || original.toLocaleLowerCase().includes(query));
  let rows = [];
  if(oneYear && years[media].includes(String(from))){
    rows = (await readRankedCatalog(media + '-' + from)).filter(fits);
    const weighted = r => (r[0] * r[1] + 70000) / (r[1] + 1000);
    rows.sort((a,b) => weighted(b) - weighted(a) || b[1] - a[1] || a[2].localeCompare(b[2]));
  }
  return {rows, files:catalog, fits, cachedCards, offset:0, pending:[], seen:new Set()};
}

async function imdbCard(row, search){
  const [, , imdbId] = row;
  let item = search.reader.cachedCards[imdbId];
  if(item === undefined){
    const data = await tmdbFetch('/find/' + imdbId, {external_source:'imdb_id', language:'en-US'});
    item = data[search.mediaType + '_results']?.[0];
  }
  if(!item || !filterLanguages([item]).length) return null;
  if(![...state.selectedGenres].every(id => item.genre_ids?.includes(Number(id)))) return null;
  if(search.mediaType === 'movie' && els.ageLimit.value){
    const certification = await getMovieCertification(item.id);
    if(!(AGE_ORDER[certification] <= AGE_ORDER[els.ageLimit.value])) return null;
  }
  return {...item, _imdbRating:row[0]/10, _imdbVotes:row[1], _imdbId:imdbId, _mediaTypeOverride:search.mediaType};
}

async function loadRankedImdbPage(search){
  try{
    const reader = search.reader ||= await makeImdbReader(search);
    while(reader.pending.length < 20 && state.ratingSearch === search){
      if(reader.offset === reader.rows.length){
        if(!reader.files.length) break;
        reader.rows = (await readRankedCatalog(reader.files[0])).filter(reader.fits);
        reader.files.shift();
        reader.offset = 0;
        continue;
      }
      const chunk = reader.rows.slice(reader.offset, reader.offset + 12);
      const cards = await Promise.all(chunk.map(row => imdbCard(row, search)));
      if(state.ratingSearch !== search) return;
      reader.offset += chunk.length;
      for(const card of cards){
        if(card && !reader.seen.has(card.id)){
          reader.pending.push(card);
          reader.seen.add(card.id);
        }
      }
    }
    if(state.ratingSearch !== search) return;
    const page = reader.pending.splice(0,20);
    const append = state.lastResults.length > 0;
    state.lastResults.push(...page);
    if(page.length){
      renderResultsSkeleton(page, append);
      enrichTitleMetadata(page);
      fetchRatingsBatch(page).then(ratings => {
        if(state.ratingSearch !== search) return;
        page.forEach((card,i) => {
          card._metascore = ratings[i]?.metascore;
          applyImdbResult(card, card._imdbRating, card._metascore);
        });
      }).catch(() => {});
    }else if(!append){
      setState('empty', 'Δεν βρέθηκαν αποτελέσματα με αυτά τα φίλτρα.');
    }
    search.unavailable = false;
    els.resultCount.textContent = state.lastResults.length + ' αποτελέσματα' +
      ' · Κατάταξη βάσει βαθμολογίας και ψήφων IMDb';
    els.loadMoreRow.style.display = reader.pending.length || reader.offset < reader.rows.length || reader.files.length ? 'flex' : 'none';
  }catch(error){
    if(state.ratingSearch !== search) return;
    search.unavailable = true;
    if(!state.lastResults.length) setState('error', 'Η φόρτωση της κατάταξης διακόπηκε.');
    els.resultCount.textContent = 'Δοκίμασε ξανά για να συνεχίσεις από το ίδιο σημείο.';
    els.loadMoreBtn.textContent = 'Δοκιμή ξανά';
    els.loadMoreRow.style.display = 'flex';
  }
}
