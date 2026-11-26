const {YtDlpMetadataService}=require('../app/src/main/download/ytdlp-service');
const {EventEmitter}=require('events');
const s=new YtDlpMetadataService({binary:'x'});
const lines=['1,,"One",,https://img/1.jpg,,id1,,Youtube,,https://example.com/1','2,,"Two",,https://img/2.jpg,,id2,,Youtube,,https://example.com/2'];
s.spawn=(b,a)=>{const c=new EventEmitter();c.stdout=new EventEmitter();c.stderr=new EventEmitter();setTimeout(()=>{if(a.includes('--dump-single-json'))c.stdout.emit('data',Buffer.from(JSON.stringify({title:'Playlist',n_entries:2,entries:[{title:'One',duration:10}]})));else c.stdout.emit('data',Buffer.from(lines.join(String.fromCharCode(10))));c.emit('close',0)},1);return c};
(async()=>{console.log('info',JSON.stringify(await s.getMediaInfo('u')));console.log('raw',JSON.stringify(await s.getPlaylistItems('u')));console.log('parsed',JSON.stringify(s.parsePlaylistItems(await s.getPlaylistItems('u'))));console.log('preview',JSON.stringify(await s.preview('u')))})();
