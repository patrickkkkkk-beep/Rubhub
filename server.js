const path = require('path');
const fs = require('fs');
const os = require('os');
const express = require('express');
const http = require('http');
const { Server } = require('socket.io');

const app = express();
const server = http.createServer(app);
const io = new Server(server, {
  cors: { origin: "*", methods: ["GET", "POST"] }
});

app.use(express.static(__dirname));

app.get('/', (req, res) => {
  res.sendFile(path.join(__dirname, 'index.html'));
});

app.get('/health', (req, res) => {
  res.status(200).send('OK');
});

// Optional single-file upload endpoint so one client can upload a packed bundle to the room
app.post('/api/upload-bundle', express.json({ limit: '5mb' }), (req, res) => {
  const { roomCode, filename, content } = req.body || {};
  if (!roomCode || !filename || typeof content !== 'string') {
    return res.status(400).json({ ok: false, error: 'Invalid bundle payload' });
  }
  const safeRoom = String(roomCode).toUpperCase().replace(/[^A-Z0-9_-]/g, '') || 'RBX-263';
  const safeName = path.basename(String(filename)).replace(/[^a-zA-Z0-9._-]/g, '_') || 'bundle.txt';
  const dir = path.join(__dirname, 'uploads', safeRoom);
  fs.mkdirSync(dir, { recursive: true });
  const target = path.join(dir, safeName);
  fs.writeFileSync(target, content, 'utf8');
  return res.json({ ok: true, roomCode: safeRoom, filename: safeName });
});


// Persistent marketplace storage. On Render, mount a Persistent Disk and set DATA_DIR=/var/data.
const DATA_DIR = process.env.DATA_DIR || path.join(os.tmpdir(), 'robhub-data');
const MARKET_DIR = path.join(DATA_DIR, 'market');
const MARKET_FILES = path.join(MARKET_DIR, 'files');
const MARKET_DB = path.join(MARKET_DIR, 'market.json');
fs.mkdirSync(MARKET_FILES, { recursive: true });
function readMarketDB(){try{const db=JSON.parse(fs.readFileSync(MARKET_DB,'utf8'));db.items=Array.isArray(db.items)?db.items:[];db.wallets=db.wallets||{};db.owned=db.owned||{};db.transactions=Array.isArray(db.transactions)?db.transactions:[];return db;}catch(e){return {items:[],wallets:{},owned:{},transactions:[]};}}
function writeMarketDB(db){const tmp=MARKET_DB+'.tmp';fs.writeFileSync(tmp,JSON.stringify(db));fs.renameSync(tmp,MARKET_DB);}
function decodeDataUrl(value, allowed, maxBytes){const m=String(value||'').match(/^data:([^;]+);base64,([A-Za-z0-9+/=]+)$/);if(!m||!allowed.includes(m[1]))throw new Error('فرمت فایل مجاز نیست');const b=Buffer.from(m[2],'base64');if(b.length>maxBytes)throw new Error('حجم فایل بیش از حد مجاز است');return {buffer:b,mime:m[1]};}
app.use('/market-files', express.static(MARKET_FILES, { maxAge:'7d', immutable:true }));
app.post('/api/market/wallet/ensure',express.json({limit:'10kb'}),(req,res)=>{const {username,initialCoins}=req.body||{};if(!/^[a-z0-9_]{3,24}$/i.test(String(username||'')))return res.status(400).json({error:'حساب معتبر نیست'});const db=readMarketDB();const key=String(username).toLowerCase();if(!db.wallets[key])db.wallets[key]={coins:Math.max(0,Math.floor(Number(initialCoins)||0))};if(!db.owned)db.owned={};if(!Array.isArray(db.owned[key]))db.owned[key]=[];writeMarketDB(db);res.json({coins:db.wallets[key].coins,owned:db.owned[key]});});
app.get('/api/market/owned',(req,res)=>{const username=String(req.query.username||'').toLowerCase();if(!/^[a-z0-9_]{3,24}$/i.test(username))return res.status(400).json({error:'حساب معتبر نیست'});const db=readMarketDB();res.json({owned:(db.owned&&db.owned[username])||[]});});
app.get('/api/market/items',(req,res)=>{const db=readMarketDB();res.json({items:db.items.filter(x=>x.status==='published').map(({modelPath,previewPath,animationPath,...x})=>({...x,modelUrl:'/market-files/'+modelPath,previewUrl:previewPath?'/market-files/'+previewPath:null,animationUrl:animationPath?'/market-files/'+animationPath:null}))});});
app.post('/api/market/publish',express.json({limit:'45mb'}),(req,res)=>{try{const {seller,title,type,price,modelData,previewData,animationData,transform,autoAnimate}=req.body||{};if(!/^[a-z0-9_]{3,24}$/i.test(String(seller||'')))return res.status(400).json({error:'حساب سازنده معتبر نیست'});if(!String(title||'').trim()||String(title).length>40)return res.status(400).json({error:'نام آیتم باید بین ۱ تا ۴۰ نویسه باشد'});const model=decodeDataUrl(modelData,['model/gltf-binary','application/octet-stream'],25*1024*1024);const id='rh_'+Date.now().toString(36)+'_'+Math.random().toString(36).slice(2,8);const modelPath=id+'.glb';fs.writeFileSync(path.join(MARKET_FILES,modelPath),model.buffer);let previewPath=null;if(previewData){const p=decodeDataUrl(previewData,['image/png','image/jpeg','image/webp'],2*1024*1024);previewPath=id+'.'+(p.mime==='image/png'?'png':p.mime==='image/webp'?'webp':'jpg');fs.writeFileSync(path.join(MARKET_FILES,previewPath),p.buffer);}let animationPath=null;if(animationData){const a=decodeDataUrl(animationData,['model/gltf-binary','application/octet-stream'],15*1024*1024);animationPath=id+'_animation.glb';fs.writeFileSync(path.join(MARKET_FILES,animationPath),a.buffer);}const db=readMarketDB();db.items.unshift({id,seller:String(seller).toLowerCase(),title:String(title).trim(),type:String(type||'accessory').slice(0,20),typeLabel:String(type||'accessory'),price:Math.max(0,Math.min(100000,Math.floor(Number(price)||0))),modelPath,previewPath,animationPath,transform:transform||{},autoAnimate:!!autoAnimate,status:'published',createdAt:Date.now()});writeMarketDB(db);res.json({ok:true,id});}catch(e){res.status(400).json({error:e.message||'انتشار آیتم ناموفق بود'});}});
app.post('/api/market/purchase',express.json({limit:'20kb'}),(req,res)=>{const {itemId,buyer}=req.body||{};if(!/^[a-z0-9_]{3,24}$/i.test(String(buyer||'')))return res.status(400).json({error:'برای خرید وارد حساب شوید'});const buyerKey=String(buyer).toLowerCase();const db=readMarketDB();if(!db.owned)db.owned={};if(!Array.isArray(db.owned[buyerKey]))db.owned[buyerKey]=[];const item=db.items.find(x=>x.id===itemId&&x.status==='published');if(!item)return res.status(404).json({error:'آیتم پیدا نشد'});if(item.seller===buyerKey)return res.status(400).json({error:'نمی‌توانید آیتم خودتان را بخرید'});if(db.owned[buyerKey].includes(itemId))return res.status(409).json({error:'این آیتم قبلاً خریداری شده است'});if(!db.wallets[buyerKey])db.wallets[buyerKey]={coins:0};if(!db.wallets[item.seller])db.wallets[item.seller]={coins:0};const price=item.price;if(db.wallets[buyerKey].coins<price)return res.status(400).json({error:'موجودی بازار برای خرید کافی نیست'});db.wallets[buyerKey].coins-=price;db.wallets[item.seller].coins+=price;db.owned[buyerKey].push(itemId);db.transactions.push({id:'tx_'+Date.now(),itemId,buyer:buyerKey,seller:item.seller,amount:price,createdAt:Date.now()});writeMarketDB(db);res.json({ok:true,buyerCoins:db.wallets[buyerKey].coins,sellerCoins:db.wallets[item.seller].coins,owned:db.owned[buyerKey],transactionId:db.transactions[db.transactions.length-1].id});});
const rooms = new Map();
function channelFor(roomCode, mode) { return `${roomCode}::${mode}`; }
function cleanMode(value) {
  const allowed = new Set(['squid','shooter','horror','fnaf','football','minecraft','obby','cstudio','custom']);
  const mode = String(value || 'squid').toLowerCase();
  return allowed.has(mode) ? mode : 'squid';
}
function getRoomState(roomCode) {
  if (!rooms.has(roomCode)) rooms.set(roomCode, { code:roomCode, players:new Map(), customMapCode:null, squidPhase:'GREEN', squidTimer:4.6, squidLastTick:Date.now() });
  return rooms.get(roomCode);
}
setInterval(() => {
  const now=Date.now();
  for(const [roomCode,room] of rooms.entries()){
    const squidPlayers=Array.from(room.players.values()).filter(p=>p.mode==='squid');
    if(!squidPlayers.length) continue;
    const dt=Math.min(.25,Math.max(0,(now-room.squidLastTick)/1000));
    room.squidLastTick=now;room.squidTimer-=dt;
    if(room.squidTimer<=0){
      room.squidPhase=room.squidPhase==='GREEN'?'RED':'GREEN';
      room.squidTimer=room.squidPhase==='GREEN'?4.6:3.2;
      io.to(channelFor(roomCode,'squid')).emit('squid_state',{phase:room.squidPhase,timer:room.squidTimer});
    }
  }
},100);
io.on('connection',(socket)=>{
  let currentRoomCode=null;
  let currentMode='squid';
  let currentChannel=null;
  socket.on('join_room',(payload={})=>{
    const raw=String(payload.roomCode||'RBX-263').trim().toUpperCase();
    const roomCode=raw.replace(/[^A-Z0-9_-]/g,'')||'RBX-263';
    const mode=cleanMode(payload.mode);
    if(currentChannel){socket.leave(currentChannel);const prev=rooms.get(currentRoomCode);if(prev){prev.players.delete(socket.id);io.to(currentChannel).emit('player_left',{id:socket.id});}}
    currentRoomCode=roomCode;currentMode=mode;currentChannel=channelFor(roomCode,mode);socket.join(currentChannel);
    const room=getRoomState(roomCode);
    const hadSquid=Array.from(room.players.values()).some(p=>p.mode==='squid');
    const info={id:socket.id,username:String(payload.username||'بازیکن').slice(0,16),colors:payload.colors||{head:'#facc15',torso:'#2563eb',arms:'#facc15',legs:'#16a34a'},x:Number(payload.x)||0,y:Number.isFinite(Number(payload.y))?Number(payload.y):0,z:Number(payload.z)||0,rotY:Number(payload.rotY)||0,grounded:payload.grounded!==false,hasWeapon:!!payload.hasWeapon,hp:Number(payload.hp)||100,coins:Number(payload.coins)||0,marketItems:Array.isArray(payload.marketItems)?payload.marketItems.filter(x=>/^rh_[a-z0-9_]+$/i.test(String(x))).slice(0,12):[],mode};
    room.players.set(socket.id,info);
    if(mode==='squid'&&!hadSquid){room.squidPhase='GREEN';room.squidTimer=4.6;room.squidLastTick=Date.now();}
    const peers=Array.from(room.players.values()).filter(p=>p.id!==socket.id&&p.mode===mode);
    socket.emit('room_joined',{roomCode,myId:socket.id,players:peers,customMapCode:(mode==='cstudio'||mode==='custom')?room.customMapCode:null,squidState:{phase:room.squidPhase,timer:room.squidTimer}});
    if(mode==='squid')socket.emit('squid_state',{phase:room.squidPhase,timer:room.squidTimer});
    socket.to(currentChannel).emit('player_joined',info);
  });
  socket.on('player_state',(data={})=>{
    if(!currentRoomCode||!currentChannel)return;
    const room=rooms.get(currentRoomCode);if(!room)return;
    const existing=room.players.get(socket.id);if(!existing)return;
    const updated=Object.assign(existing,{username:String(data.username||existing.username||'بازیکن').slice(0,16),colors:data.colors||existing.colors,x:Number(data.x)||0,y:Number.isFinite(Number(data.y))?Number(data.y):0,z:Number(data.z)||0,rotY:Number(data.rotY)||0,grounded:data.grounded!==false,hasWeapon:!!data.hasWeapon,hp:Number(data.hp)||100,coins:Number(data.coins)||0,marketItems:Array.isArray(data.marketItems)?data.marketItems.filter(x=>/^rh_[a-z0-9_]+$/i.test(String(x))).slice(0,12):existing.marketItems||[]});
    room.players.set(socket.id,updated);socket.to(currentChannel).emit('player_state',updated);
  });
  socket.on('chat_msg',(data={})=>{
    if(!currentChannel)return;const msg=String(data.text||'').trim().slice(0,80);if(!msg)return;
    io.to(currentChannel).emit('chat_msg',{senderId:socket.id,senderName:String(data.senderName||'بازیکن').slice(0,16),text:msg});
  });
  socket.on('hit_player',(data={})=>{
    if(!currentRoomCode||!data.targetId)return;const room=rooms.get(currentRoomCode);const target=room&&room.players.get(String(data.targetId));
    if(!target||target.mode!==currentMode)return;
    io.to(data.targetId).emit('take_hit',{attackerId:socket.id,dmg:Math.max(1,Math.min(50,Number(data.dmg)||25))});
  });
  socket.on('sync_c_map',(data={})=>{
    if(!currentChannel||(currentMode!=='cstudio'&&currentMode!=='custom')||!data.code)return;
    const room=getRoomState(currentRoomCode);room.customMapCode=String(data.code).slice(0,12000);
    socket.to(currentChannel).emit('sync_c_map',{code:room.customMapCode,senderName:String(data.senderName||'دوست')});
  });
  socket.on('disconnect',()=>{
    if(!currentRoomCode||!currentChannel)return;const room=rooms.get(currentRoomCode);
    if(room){room.players.delete(socket.id);io.to(currentChannel).emit('player_left',{id:socket.id});if(room.players.size===0&&!room.customMapCode)rooms.delete(currentRoomCode);}
  });
});
const PORT = process.env.PORT || 3000;
server.listen(PORT, () => {
  console.log(`RobHub Render server running on port ${PORT}`);
});
