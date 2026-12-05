const token = process.env.BOT_TOKEN;
const appUrl = process.env.APP_URL;
if (!token || !appUrl || !/^https:\/\//.test(appUrl)) {
  console.error('Set BOT_TOKEN and APP_URL (an HTTPS URL) in .env first.');
  process.exit(1);
}
const response = await fetch(`https://api.telegram.org/bot${token}/setChatMenuButton`, {
  method: 'POST', headers: { 'Content-Type': 'application/json' },
  body: JSON.stringify({ menu_button: { type: 'web_app', text: 'BOR', web_app: { url: appUrl } } })
});
const result = await response.json();
if (!result.ok) { console.error(result.description || 'Telegram rejected the request'); process.exit(1); }
console.log(`Telegram menu button now opens ${appUrl}`);
