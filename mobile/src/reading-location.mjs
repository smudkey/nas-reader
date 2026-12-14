export {sameReadingLocation,epubStartCfi,textReadingAnchor} from '../../frontend/src/reading-location.mjs';

export function mayCompareProgress(bookKey,activeReader){
 const active=activeReader();
 return Array.isArray(active)?!active.includes(bookKey):bookKey!==active;
}
