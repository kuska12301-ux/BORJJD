const token=process.env.BOT_TOKEN,appUrl=process.env.APP_URL;
if(!token||!appUrl||!appUrl.startsWith('https://')){console.error('Set BOT_TOKEN and APP_URL (HTTPS) in .env.');process.exit(1);}
const r=await fetch('https://api.telegram.org/bot'+token+'/setChatMenuButton',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({menu_button:{type:'web_app',text:'BOR',web_app:{url:appUrl}}})});
const d=await r.json();if(!d.ok){console.error(d.description||'Telegram request failed');process.exit(1);}console.log('Telegram menu button now opens '+appUrl);
