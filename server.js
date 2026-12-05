import http from 'node:http';
import crypto from 'node:crypto';
import fs from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
const root=path.dirname(fileURLToPath(import.meta.url)),dataDir=path.join(root,'data'),dbFile=path.join(dataDir,'giveaways.json');
const port=Number(process.env.PORT||3000),token=process.env.BOT_TOKEN||'',adminId=process.env.ADMIN_TELEGRAM_ID||'',devMode=process.env.DEV_MODE==='true';
const mime={'.html':'text/html; charset=utf-8','.css':'text/css; charset=utf-8','.js':'text/javascript; charset=utf-8','.svg':'image/svg+xml','.png':'image/png','.ico':'image/x-icon'};
if(!devMode&&(!token||!/^\d+$/.test(adminId))){console.error('Set BOT_TOKEN and numeric ADMIN_TELEGRAM_ID.');process.exit(1);}
if(devMode&&!adminId)console.warn('DEV_MODE uses demo admin ID 100000001. Do not expose publicly.');
async function loadDb(){try{return JSON.parse(await fs.readFile(dbFile,'utf8'));}catch(e){if(e.code!=='ENOENT')throw e;return{giveaways:[]};}}
let dbState=await loadDb(),writeQueue=Promise.resolve();
function saveDb(db){writeQueue=writeQueue.then(async()=>{await fs.mkdir(dataDir,{recursive:true});const tmp=dbFile+'.tmp';await fs.writeFile(tmp,JSON.stringify(db,null,2));await fs.rename(tmp,dbFile);});return writeQueue;}
function verify(initData){
 if(devMode&&!initData)return{id:adminId||'100000001',first_name:'Локальный админ',username:'bor_admin'};
 if(!token||!initData||initData.length>8192)throw Object.assign(new Error('Откройте приложение через Telegram'),{status:401});
 const p=new URLSearchParams(initData),hash=p.get('hash'),date=Number(p.get('auth_date'));
 if(!hash||!Number.isFinite(date)||Date.now()/1000-date>86400||date>Date.now()/1000+60)throw Object.assign(new Error('Сессия Telegram устарела. Откройте приложение снова.'),{status:401});
 const check=[...p.entries()].filter(([k])=>k!=='hash').sort(([a],[b])=>a.localeCompare(b)).map(([k,v])=>k+'='+v).join(String.fromCharCode(10));
 const secret=crypto.createHmac('sha256','WebAppData').update(token).digest(),expected=crypto.createHmac('sha256',secret).update(check).digest(),actual=Buffer.from(hash,'hex');
 if(actual.length!==expected.length||!crypto.timingSafeEqual(actual,expected))throw Object.assign(new Error('Не удалось проверить аккаунт Telegram'),{status:401});
 let user;try{user=JSON.parse(p.get('user')||'null');}catch{user=null;}
 if(!user||!/^\d+$/.test(String(user.id)))throw Object.assign(new Error('Нет данных пользователя Telegram'),{status:401});return user;
}
async function readJson(req){let raw='';for await(const c of req){raw+=c;if(raw.length>20000)throw Object.assign(new Error('Слишком большой запрос'),{status:413});}try{return raw?JSON.parse(raw):{};}catch{throw Object.assign(new Error('Некорректный JSON'),{status:400});}}
function send(res,status,value){res.writeHead(status,{'Content-Type':'application/json; charset=utf-8','Cache-Control':'no-store','X-Content-Type-Options':'nosniff'});res.end(JSON.stringify(value));}
function isAdmin(u){return String(u.id)===adminId||(devMode&&!process.env.ADMIN_TELEGRAM_ID&&String(u.id)==='100000001');}
function view(g,id,admin){return{id:g.id,title:g.title,prize:g.prize,description:g.description,endsAt:g.endsAt,createdAt:g.createdAt,status:g.status,participantCount:g.participants.length,joined:g.participants.some(p=>p.id===String(id)),isAdmin:admin,winner:g.winner||null,participants:admin?g.participants:undefined};}
const server=http.createServer(async(req,res)=>{try{
 const url=new URL(req.url,'http://localhost');if(req.method==='GET'&&url.pathname==='/api/health')return send(res,200,{ok:true,app:'BOR'});
 if(url.pathname.startsWith('/api/')){
  const user=verify((req.headers.authorization||'').replace(/^tma\s+/i,'')),admin=isAdmin(user),db=dbState;
  if(req.method==='GET'&&url.pathname==='/api/me')return send(res,200,{user:{id:String(user.id),name:[user.first_name,user.last_name].filter(Boolean).join(' '),username:user.username||''},isAdmin:admin});
  if(req.method==='GET'&&url.pathname==='/api/giveaways')return send(res,200,{giveaways:db.giveaways.map(g=>view(g,user.id,admin)).sort((a,b)=>b.createdAt.localeCompare(a.createdAt))});
  if(req.method==='POST'&&url.pathname==='/api/giveaways'){
   if(!admin)return send(res,403,{error:'Создавать розыгрыши может только администратор.'});
   const b=await readJson(req),title=String(b.title||'').trim().slice(0,80),prize=String(b.prize||'').trim().slice(0,120),description=String(b.description||'').trim().slice(0,500),end=Date.parse(String(b.endsAt||''));
   if(!title||!prize||!Number.isFinite(end)||end<Date.now()+60000||end>Date.now()+366*86400000)return send(res,400,{error:'Укажите название, приз и дату окончания (от минуты до года).'});
   const g={id:crypto.randomUUID(),title,prize,description,endsAt:new Date(end).toISOString(),createdAt:new Date().toISOString(),status:'open',participants:[],winner:null};db.giveaways.push(g);await saveDb(db);return send(res,201,{giveaway:view(g,user.id,true)});
  }
  const m=url.pathname.match(/^\/api\/giveaways\/([\w-]+)\/(join|draw)$/);
  if(m){const g=db.giveaways.find(x=>x.id===m[1]);if(!g)return send(res,404,{error:'Розыгрыш не найден.'});
   if(m[2]==='join'&&req.method==='POST'){if(g.status!=='open'||Date.parse(g.endsAt)<=Date.now())return send(res,409,{error:'Розыгрыш уже завершён.'});if(!g.participants.some(p=>p.id===String(user.id))){g.participants.push({id:String(user.id),name:[user.first_name,user.last_name].filter(Boolean).join(' ')||user.username||'Участник',username:user.username||''});await saveDb(db);}return send(res,200,{giveaway:view(g,user.id,admin)});}
   if(m[2]==='draw'&&req.method==='POST'){if(!admin)return send(res,403,{error:'Только администратор может подвести итоги.'});if(g.status!=='open')return send(res,409,{error:'Итоги уже подведены.'});if(Date.parse(g.endsAt)>Date.now())return send(res,409,{error:'Дождитесь даты окончания.'});if(!g.participants.length)return send(res,409,{error:'Пока нет участников.'});g.winner=g.participants[crypto.randomInt(g.participants.length)];g.status='finished';g.finishedAt=new Date().toISOString();await saveDb(db);return send(res,200,{giveaway:view(g,user.id,true)});}
  }return send(res,404,{error:'Маршрут не найден.'});
 }
 const pathname=decodeURIComponent(url.pathname==='/'?'/index.html':url.pathname),file=path.resolve(root,'.'+pathname);if(!file.startsWith(root+path.sep))return send(res,403,{error:'Forbidden'});const body=await fs.readFile(file);res.writeHead(200,{'Content-Type':mime[path.extname(file)]||'application/octet-stream','X-Content-Type-Options':'nosniff'});res.end(body);
 }catch(e){if(res.headersSent)return res.end();send(res,e.status||500,{error:e.status?e.message:'Внутренняя ошибка сервера'});if(!e.status)console.error(e);}});
server.listen(port,'0.0.0.0',()=>console.log('BOR listening on :'+port));
