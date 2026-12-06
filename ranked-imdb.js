// IMDb scores are sorted offline. TMDb supplies the card for each matching IMDb ID.
const imdbCatalogRoot = 'https://raw.githubusercontent.com/danal8/cinedanal/main/data/imdb-catalog/';
async function readRankedCatalog(file){
  const response = await fetch(imdbCatalogRoot + file + '.json');
  if(!response.ok) throw Error('IMDb catalog ' + response.status);
  return response.json();
}

// A small sample is pulled toward 6.5. Both services must support an
// exceptional displayed score before it can lead a browsing chart.
function supportedRating(score, votes, priorVotes){
  return 6.5 + (score - 6.5) * votes / (votes + priorVotes);
}

async function makeImdbReader(search){
  const media = search.mediaType;
  const from = Number(els.dateFrom.value) || 0;
  const to = Number(els.dateTo.value) || Infinity;
  const oneYear = from === to;
  const allYears = !from && to === Infinity;
  const established = to < new Date().getFullYear() - 1 || allYears;
  const [years, cachedCards] = await Promise.all([
    readRankedCatalog('years'),
    readRankedCatalog('front-cards').catch(() => ({})),
  ]);
  const catalog = oneYear ? [] : years[media + 'Scores'].filter(n => n >= search.minimum * 10 && (!allYears || n < 85))
    .sort((a,b) => b-a).map(n => media + '-score-' + n);
  const query = els.query.value.trim().toLocaleLowerCase();
  const browsing = !query;
  const fits = ([score, votes, id, title, original, year]) =>
    votes >= 300 && (!browsing || supportedRating(score / 10, votes, established ? 500 : 100) >= score / 10 - 0.9) && score >= search.minimum * 10 && (oneYear || (year >= from && year <= to)) &&
    (!query || title.toLocaleLowerCase().includes(query) || original.toLocaleLowerCase().includes(query));
  let rows = [];
  if(allYears) rows = (await readRankedCatalog(media + '-leaders')).filter(fits);
  if(oneYear && years[media].includes(String(from))){
    rows = (await readRankedCatalog(media + '-' + from)).filter(fits);

  }
  return {rows, files:catalog, fits, browsing, established, from, to, cachedCards, offset:0, pending:[], seen:new Set()};
}

async function imdbCard(row, search){
  const [, , imdbId] = row;
  let item = search.reader.cachedCards[imdbId];
  if(item === undefined){
    const data = await tmdbFetch('/find/' + imdbId, {external_source:'imdb_id', language:'en-US'});
    item = data[search.mediaType + '_results']?.[0];
  }
  if(!item || !filterLanguages([item]).length) return null;
  const date = item.release_date || item.first_air_date || '';
  const year = Number(date.slice(0,4));
  if(search.reader.browsing && !/^\d{4}-\d{2}-\d{2}$/.test(date)) return null;
  if(year && (year < search.reader.from || year > search.reader.to)) return null;
  if(search.reader.browsing){
    const imdb = row[0] / 10;
    const votes = Number(item.vote_count);
    const tmdb = Number(item.vote_average);
    if(!(votes >= (search.reader.established ? 20 : 5) && tmdb > 0 && tmdb <= 10)) return null;
    const combined = (supportedRating(imdb, row[1], search.reader.established ? 500 : 100) + supportedRating(tmdb, votes, search.reader.established ? 50 : 10)) / 2;
    if(combined < imdb - 0.9) return null;
  }
  if(await hideRegionalTitle(item, search.mediaType)) return null;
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
    els.resultCount.textContent = state.lastResults.length + ' αποτελέσματα';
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
