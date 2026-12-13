// Keys live on rendered strips so a draft switch cannot assign the old scroll to the wrong photo.
export function rememberCarousels(root,positions){
 for(const row of root.querySelectorAll('[data-carousel-key]'))positions.set(row.dataset.carouselKey,row.scrollLeft);
}
export function restoreCarousels(root,positions){
 for(const row of root.querySelectorAll('[data-carousel-key]')){
  if(positions.has(row.dataset.carouselKey))row.scrollLeft=positions.get(row.dataset.carouselKey);
  const active=row.querySelector('[data-batch-item][aria-pressed="true"]');
  if(active){const viewport=row.getBoundingClientRect(),card=active.getBoundingClientRect();
   if(card.left<viewport.left+3)row.scrollLeft-=viewport.left+3-card.left;
   else if(card.right>viewport.right-3)row.scrollLeft+=card.right-(viewport.right-3);
  }
 }
}
