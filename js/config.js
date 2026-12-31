// הגדרות האתר
export default {
  // כתובת המתווך שפרסת ב-Cloudflare (ראו README), למשל 'https://skywatch-proxy.name.workers.dev'
  // ריק = האתר מציג את תמונת המצב שנאספת ב-GitHub כל כ-10 דקות
  proxy: 'https://falilo-skywatch-proxy.gotaoren1.workers.dev',
  // מאגר הנתונים, 'user/repo'. ריק = זיהוי אוטומטי מכתובת GitHub Pages
  repo: '',
  start: { center: [36.5, 33.2], zoom: 5 },
};
