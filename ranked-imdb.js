// IMDb scores are sorted offline. TMDb supplies the card for each matching IMDb ID.
const imdbCatalogRoot = 'https://raw.githubusercontent.com/danal8/cinedanal/main/data/imdb-catalog/';
async function readRankedCatalog(file){
  const response = await fetch(imdbCatalogRoot + file + '.json');
  if(!response.ok) throw Error('IMDb catalog ' + response.status);
  return response.json();
}

async function makeImdbReader(search){
  const [catalog, cachedCards] = await Promise.all([
    readRankedCatalog(search.mediaType + '-all-time'),
    readRankedCatalog('front-cards').catch(() => ({})),
  ]);
  const from = Number(els.dateFrom.value) || 0;
  const to = Number(els.dateTo.value) || Infinity;
  const query = els.query.value.trim().toLocaleLowerCase();
  const rows = catalog.filter(([score, votes, id, title, original, year]) =>
    votes >= 25000 && score >= search.minimum * 10 && year >= from && year <= to &&
    (!query || title.toLocaleLowerCase().includes(query) || original.toLocaleLowerCase().includes(query))
  );
  return {rows, cachedCards, offset:0, pending:[], seen:new Set(), allTime:!from && to === Infinity};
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
  return {...item, _imdbRating:row[0]/10, _imdbId:imdbId, _mediaTypeOverride:search.mediaType};
}

async function loadRankedImdbPage(search){
  try{
    const reader = search.reader ||= await makeImdbReader(search);
    while(reader.pending.length < 20 && state.ratingSearch === search){
      if(reader.offset === reader.rows.length) break;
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
      (reader.allTime ? ' · Όλες οι χρονιές · 25.000+ ψήφοι IMDb' : ' · 25.000+ ψήφοι IMDb');
    els.loadMoreRow.style.display = reader.pending.length || reader.offset < reader.rows.length ? 'flex' : 'none';
  }catch(error){
    if(state.ratingSearch !== search) return;
    search.unavailable = true;
    if(!state.lastResults.length) setState('error', 'Η φόρτωση της κατάταξης διακόπηκε.');
    els.resultCount.textContent = 'Δοκίμασε ξανά για να συνεχίσεις από το ίδιο σημείο.';
    els.loadMoreBtn.textContent = 'Δοκιμή ξανά';
    els.loadMoreRow.style.display = 'flex';
  }
}
