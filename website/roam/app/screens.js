function roamScreens(trip,liked,assets=""){
 const trips=[
  {title:'Lago di Braies',area:'Dolomites, Italy',cover:'lake',hero:'boat',text:'Row across emerald water beneath the peaks of the Italian Alps.',plan:['Lakeside walk','Boat rental','Mountain hike'],pics:['lake','boat','peaks']},
  {title:'Cinque Terre',area:'Liguria, Italy',cover:'coast',hero:'village',text:'Follow a cliffside trail through the villages of the Italian Riviera.',plan:['Explore Manarola','Coastal walk','Sunset views'],pics:['coast','village','coast']}
 ]
 const glyphs={heart:'M12 21 3 12C-2 4 8 0 12 7c4-7 14-3 9 5Z',back:'M20 12H4m7-7-7 7 7 7',pin:'M12 22S4 14 4 9a8 8 0 1 1 16 0q0 5-8 13M15 9a3 3 0 1 1-6 0 3 3 0 1 1 6 0',search:'M17 10a7 7 0 1 1-14 0 7 7 0 0 1 14 0m-2 5 6 6',calendar:'M3 5h18v16H3zM7 3v4m10-4v4M3 10h18'}
 const svg=id=>`<svg viewBox="0 0 24 24" aria-hidden="true"><path d="${glyphs[id]}"/></svg>`

 const t=trips[trip]
  return [
   `<h4>Explore</h4><button class="search" data-action="search">${svg('search')}Where to?</button>
   <strong>Popular destinations</strong>
   ${trips.map((d,i)=>`<button class="place" data-action="trip-${i}" style="background-image:linear-gradient(transparent 38%,#0009),url(${assets}${d.cover}.webp)"><b>${d.title}</b><span>${svg('pin')}${d.area}</span></button>`).join('')}`,
   `<div class="photo" style="background-image:linear-gradient(#0003,transparent 30%),url(${assets}${t.hero}.webp)">
   <button data-action="back" aria-label="Back to Explore">${svg('back')}</button>
   <button data-action="save" aria-label="Save destination" aria-pressed="${liked.has(trip)}">${svg('heart')}</button></div>
   <h4>${t.title}</h4><div class="location">${svg('pin')}${t.area} <b>★</b> 4.9</div>
   <p>${t.text}</p><button class="add" data-action="add">Add to trip ＋</button>`,
   `<h4>My trip</h4><div class="date">${svg('calendar')} June 12 – 14</div>
   <strong>${t.area}</strong>
   ${t.plan.map((event,i)=>`<button class="event" data-action="event-${i}"><img src="${assets}${t.pics[i]}.webp" alt=""><span>Day ${i+1}<b>${event}</b></span>›</button>`).join('')}
   <button class="add" data-action="back">Explore more</button>`
  ]

}
