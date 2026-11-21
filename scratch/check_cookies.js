const { app, session } = require('electron');

app.whenReady().then(async () => {
  const ses = session.fromPartition('persist:vk_music');
  const cookies = await ses.cookies.get({});
  console.log('TOTAL COOKIES:', cookies.length);
  const authCookies = cookies.filter(c => c.name.includes('remix') || c.name.includes('sid') || c.name.includes('token') || c.name.includes('pass'));
  console.log('AUTH COOKIES:', authCookies.map(c => ({ domain: c.domain, name: c.name })));
  app.quit();
});
