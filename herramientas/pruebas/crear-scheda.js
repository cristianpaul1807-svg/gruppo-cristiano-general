/* PRUEBA: crear una ficha nueva desde el panel, contra un Supabase simulado
   que aplica los mismos limites que la base real (orden = integer, la
   categoria solo la cambia el general).

   Nacio del fallo de diciembre de 2026: el panel ponia de orden la hora en
   milisegundos y la base lo rechazaba («value ... is out of range for type
   integer»), asi que NINGUNA ficha nueva se podia crear.

   Uso:  node herramientas/pruebas/crear-scheda.js
   (sirve la carpeta del repositorio en un puerto local; no toca nada real) */
const { chromium } = require('playwright');
const http = require('http'), fs = require('fs'), path = require('path');

const RAIZ = path.resolve(__dirname, '..', '..');
const URL_FALSA = 'https://simulado.supabase.co';
const INT_MAX = 2147483647;
const sede = new Map([
  ['parma', { id: 'parma', orden: 0, citta: 'Parma', publicada: true, categoria: '' }],
  ['fidenza', { id: 'fidenza', orden: 1, citta: 'Fidenza', publicada: true, categoria: '' }],
  ['reggio-emilia', { id: 'reggio-emilia', orden: 2, citta: 'Reggio Emilia', publicada: true, categoria: '' }],
  ['massa-carrara', { id: 'massa-carrara', orden: 3, citta: 'Massa-Carrara', publicada: true, categoria: '' }],
]);
let fallos = 0;
const ok = (c, t) => { console.log((c ? '  ✔ ' : '  ✘ ') + t); if (!c) fallos++; };
const json = (r, st, b) => r.fulfill({ status: st, contentType: 'application/json', body: b === undefined ? '' : JSON.stringify(b) });

function revisar(d) {   // lo que la base real rechaza
  if (d.orden != null && (!Number.isInteger(d.orden) || d.orden > INT_MAX || d.orden < -INT_MAX - 1))
    return { code: '22003', message: 'value "' + d.orden + '" is out of range for type integer' };
  if (d.categoria != null && String(d.categoria).length > 60) return { code: '23514', message: 'sede_categoria_corta' };
  return null;
}

async function supabase(route) {
  const req = route.request(), u = new URL(req.url()), m = req.method(), ruta = u.pathname;
  if (ruta === '/auth/v1/token') return json(route, 200, { access_token: 'tok', expires_at: Math.floor(Date.now() / 1000) + 3600, user: { id: 'gen', email: 'gen@x.it' } });
  if (ruta === '/rest/v1/profilo' && m === 'GET') {
    if (u.searchParams.get('utente')) return json(route, 200, [{ ruolo: 'generale', sede: null, email: 'gen@x.it', attivo: true }]);
    return json(route, 200, []);
  }
  if (ruta === '/rest/v1/sede') {
    if (m === 'GET') return json(route, 200, [...sede.values()].sort((a, b) => a.orden - b.orden));
    const d = req.postDataJSON(), mal = revisar(d);
    if (mal) return json(route, 400, mal);
    if (m === 'PATCH') { const id = (u.searchParams.get('id') || '').slice(3); if (!sede.has(id)) return json(route, 200, []); sede.set(id, Object.assign({}, sede.get(id), d)); return json(route, 200, [sede.get(id)]); }
    if (m === 'POST') { sede.set(d.id, d); return json(route, 201); }
  }
  if (m === 'GET') return json(route, 200, ruta.startsWith('/functions/') ? {} : []);
  return json(route, 200, {});
}

(async () => {
  const srv = http.createServer((q, r) => {
    let f = path.join(RAIZ, decodeURIComponent(q.url.split('?')[0]));
    if (fs.existsSync(f) && fs.statSync(f).isDirectory()) f = path.join(f, 'index.html');
    if (!f.startsWith(RAIZ) || !fs.existsSync(f)) { r.writeHead(404); return r.end(); }
    const t = { '.html': 'text/html', '.js': 'text/javascript', '.css': 'text/css', '.png': 'image/png', '.jpg': 'image/jpeg' }[path.extname(f)] || 'application/octet-stream';
    r.writeHead(200, { 'Content-Type': t }); fs.createReadStream(f).pipe(r);
  });
  await new Promise(res => srv.listen(0, '127.0.0.1', res));
  const BASE = 'http://127.0.0.1:' + srv.address().port;
  const b = await chromium.launch(), ctx = await b.newContext({ viewport: { width: 1280, height: 900 } });
  await ctx.route('**/almacen.js', async r => {
    let t = await (await r.fetch()).text();
    t = t.replace(/url:\s*'[^']*'/, `url: '${URL_FALSA}'`).replace(/key:\s*'[^']*'/, `key: 'anon'`);
    r.fulfill({ status: 200, contentType: 'application/javascript', body: t });
  });
  await ctx.route(URL_FALSA + '/**', supabase);
  await ctx.route(/fonts\.(googleapis|gstatic)\.com/, r => r.fulfill({ status: 200, body: '' }));
  const p = await ctx.newPage(), errores = [];
  p.on('pageerror', e => errores.push(e.message)); p.on('dialog', d => d.accept());

  console.log('CREAR UNA FICHA NUEVA DESDE EL PANEL');
  await p.goto(BASE + '/panel/', { waitUntil: 'load' });
  await p.fill('#usuario', 'gen@x.it'); await p.fill('#clave', 'x'); await p.click('#b-entrar');
  await p.waitForTimeout(1500);

  // 1) un ministerio con categoria nueva (lo que intento el pastor)
  await p.click('#nueva'); await p.waitForTimeout(400);
  await p.selectOption('#categoria', '__nuova__');
  await p.fill('#categoria-nuova', 'Ministero');
  await p.fill('#citta', 'Uniti in Cristo');
  await p.fill('#soc-facebook', 'https://www.facebook.com/share/prova/');
  await p.click('#f-sede button[type=submit]'); await p.waitForTimeout(1500);
  const u = sede.get('uniti-in-cristo');
  ok(!!u, 'la ficha se crea' + (u ? '' : ': ' + await p.textContent('#err-sede')));
  ok(u && u.orden === 4, 'con orden 4, detras de las cuatro iglesias (' + (u && u.orden) + ')');
  ok(u && u.categoria === 'Ministero', 'y con su categoria');

  // 2) una iglesia normal, despues
  await p.click('#nueva'); await p.waitForTimeout(400);
  await p.fill('#citta', 'Modena');
  await p.click('#f-sede button[type=submit]'); await p.waitForTimeout(1500);
  const mo = sede.get('modena');
  ok(mo && mo.orden === 5 && mo.categoria === '', 'una iglesia nueva despues: orden 5 y sin categoria' + (mo ? '' : ': ' + await p.textContent('#err-sede')));

  // 3) editar una existente no le cambia el orden
  await p.click('#lista .ficha:has(h3:text-is("Fidenza")) button:text-is("Modifica")'); await p.waitForTimeout(400);
  await p.click('#f-sede button[type=submit]'); await p.waitForTimeout(1200);
  ok(sede.get('fidenza').orden === 1, 'guardar Fidenza no le cambia el orden');

  ok(!errores.length, 'sin errores JS' + (errores.length ? ': ' + errores.join(' | ') : ''));
  console.log(fallos ? '\n' + fallos + ' FALLOS' : '\nTODO BIEN');
  await b.close(); srv.close(); process.exit(fallos ? 1 : 0);
})().catch(e => { console.error(e); process.exit(1); });
