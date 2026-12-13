import {exportFavorites,inspectFavoritesImport,importFavorites,verifyFavoritesImport} from '../lib/favorites-transfer.mjs';
const [action,...args]=process.argv.slice(2),options=Object.fromEntries(args.reduce((pairs,value,index)=>index%2?pairs:[...pairs,[value.replace(/^--/,''),args[index+1]]],[]));
if(!options.data||!options.owner||!options.bundle)throw Error('Use export|inspect|import|verify --data DIR --owner ID --bundle DIR');
const run={export:exportFavorites,inspect:inspectFavoritesImport,import:importFavorites,verify:verifyFavoritesImport}[action];if(!run)throw Error('Unknown action');
console.log(JSON.stringify(run(options.data,options.owner,options.bundle),null,2));
