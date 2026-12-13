import {videoSource} from './media-delivery.js';
import {materialInfo} from './material-info.js';
import {imageViewer} from './media-viewer.js';
import {downloadLink} from './media-actions.js';
import {storageIcons,storageIcon} from './material-storage.js';
export function assetPreview(a,E,{fullView=false}={}){
 const actions=`${!fullView?`<button data-action="viewer-fullscreen" data-viewer-asset="${E(a.id||'')}" aria-label="Полноэкранный просмотр" title="На весь экран">${storageIcon('expand')}</button>`:''}${downloadLink(a,E)}${storageIcons(a,E)}${materialInfo(a,E)}`;
 return `${a.mime.startsWith('video/')?`<video class="wide-image" src="${videoSource(a.url)}" controls playsinline></video><div class="photo-view-tools" role="toolbar" aria-label="Просмотр материала"><select data-video-quality data-video-url="${E(a.url)}" aria-label="Качество просмотра"><option value="playback">Быстрый просмотр</option><option value="stream">Оригинал</option></select>${actions}</div>`:imageViewer(a,E,actions)}`;
}
