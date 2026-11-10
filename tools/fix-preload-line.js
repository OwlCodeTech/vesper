// fix-preload-line.js — 把单行的三个方法重排为独立行
const fs = require('fs');
const f = 'src/preload/api.js';
let s = fs.readFileSync(f, 'utf8');
const D = String.fromCharCode(34);
const oneLine =
  'onLibraryItemUpdated: (cb) => on(' + D + 'db:libraryItemUpdated' + D + ', cb), ' +
  'onLibraryItemFetched: (cb) => on(' + D + 'db:libraryItemFetched' + D + ', cb), ' +
  'removeOnLibraryItemFetched: () => ipcRenderer.removeAllListeners(' + D + 'db:libraryItemFetched' + D + '),';
const multi = [
  'onLibraryItemUpdated: (cb) => on(' + D + 'db:libraryItemUpdated' + D + ', cb),',
  '  onLibraryItemFetched: (cb) => on(' + D + 'db:libraryItemFetched' + D + ', cb),',
  '  removeOnLibraryItemFetched: () => ipcRenderer.removeAllListeners(' + D + 'db:libraryItemFetched' + D + '),',
].join('\n');
if (s.includes(oneLine)) {
  s = s.replace(oneLine, multi);
  fs.writeFileSync(f, s);
  console.log('reformatted OK');
} else {
  console.log('pattern not found — 当前文件可能已是多行');
}
