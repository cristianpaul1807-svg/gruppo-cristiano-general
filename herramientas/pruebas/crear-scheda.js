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
const archivos = new Map();
const galeria = [{ id: 'g1', cartella: 'generale', url: URL_FALSA + '/storage/v1/object/public/media/generale/galleria/foto-1.png', testo: 'La cena', orden: 1 }];
let fallos = 0;
const ok = (c, t) => { console.log((c ? '  ✔ ' : '  ✘ ') + t); if (!c) fallos++; };
const json = (r, st, b) => r.fulfill({ status: st, contentType: 'application/json', body: b === undefined ? '' : JSON.stringify(b) });

function revisar(d) {   // lo que la base real rechaza
  if (d.orden != null && (!Number.isInteger(d.orden) || d.orden > INT_MAX || d.orden < -INT_MAX - 1))
    return { code: '22003', message: 'value "' + d.orden + '" is out of range for type integer' };
  if (d.categoria != null && String(d.categoria).length > 60) return { code: '23514', message: 'sede_categoria_corta' };
  for (const k of ['testo', 'testo_es', 'testo_en'])
    if (d[k] != null && String(d[k]).length > 1000) return { code: '23514', message: 'new row violates check constraint "sede_testi_lunghi"' };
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
  if (ruta === '/rest/v1/foto') {
    const c = (u.searchParams.get('cartella') || '').slice(3), id = (u.searchParams.get('id') || '').slice(3);
    if (m === 'GET') return json(route, 200, galeria.filter(f => !c || f.cartella === c));
    if (m === 'PATCH') { const f = galeria.find(x => x.id === id); Object.assign(f, req.postDataJSON()); return json(route, 200, [f]); }
  }
  // el almacen de fotos: se guarda lo que se sube y se sirve despues
  if (ruta.startsWith('/storage/v1/object/list/')) return json(route, 200, []);
  if (ruta.startsWith('/storage/v1/object/public/')) {
    const f = archivos.get(ruta.slice('/storage/v1/object/public/'.length));
    return f ? route.fulfill({ status: 200, contentType: f.tipo, body: f.datos }) : json(route, 404, {});
  }
  if (ruta.startsWith('/storage/v1/object/') && m === 'POST') {
    archivos.set(ruta.slice('/storage/v1/object/'.length), { tipo: req.headers()['content-type'], datos: req.postDataBuffer() });
    return json(route, 200, { Key: ruta });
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

  console.log('\nLO QUE PIDIO EL PASTOR (diciembre 2026)');
  const foto = path.join(__dirname, 'foto-prueba.png');
  await p.click('#lista .ficha:has(h3:text-is("Uniti in Cristo")) button:text-is("Modifica")'); await p.waitForTimeout(500);
  // descripcion larga
  const largo = 'Ispirati dall’insegnamento di Gesù. '.repeat(20).slice(0, 599) + '.';
  await p.fill('#testo', largo);
  ok((await p.textContent('#cuenta')) === '600 / 1000', 'la descripcion admite 600 caracteres: ' + await p.textContent('#cuenta'));
  // coordenadas pegadas como numeros, y aviso con el enlace corto de Google
  await p.fill('#pegar', 'https://maps.app.goo.gl/AbCdEf123'); await p.waitForTimeout(200);
  ok((await p.textContent('#err-sede')).includes('link corto'), 'con el enlace corto de Google explica que hacer');
  await p.fill('#pegar', '44.807619, 10.293595'); await p.waitForTimeout(200);
  ok((await p.inputValue('#lat')) === '44.807619' && (await p.inputValue('#lon')) === '10.293595', 'los dos numeros pegados llenan las coordenadas');
  ok(await p.isVisible('#trova-coord'), 'esta el boton «Trova le coordinate dall’indirizzo»');
  // portada y logo con recorte
  await p.setInputFiles('#sub-copertina input[type=file]', foto); await p.waitForTimeout(1200);
  await p.setInputFiles('#sub-logo input[type=file]', foto); await p.waitForTimeout(1200);
  ok(await p.isVisible('#rec-copertina .rec-marco') && await p.isVisible('#rec-logo .rec-marco.redondo'), 'salen los editores para mover y agrandar portada y logo');
  await p.$eval('#rec-copertina .rec-zoom input', e => { e.value = '1.8'; e.dispatchEvent(new Event('input')); });
  const mc = await (await p.$('#rec-copertina .rec-marco')).boundingBox();
  await p.mouse.move(mc.x + mc.width / 2, mc.y + mc.height / 2); await p.mouse.down();
  await p.mouse.move(mc.x + mc.width / 2 + 40, mc.y + mc.height / 2 + 20, { steps: 5 }); await p.mouse.up();
  await p.$eval('#rec-logo .rec-zoom input', e => { e.value = '1.4'; e.dispatchEvent(new Event('input')); });
  await p.click('#f-sede button[type=submit]'); await p.waitForTimeout(2500);
  const u2 = sede.get('uniti-in-cristo');
  ok(u2.testo.length === 600, 'se guarda la descripcion entera (' + u2.testo.length + ')' + (u2.testo.length === 600 ? '' : ': ' + await p.textContent('#err-sede')));
  ok(u2.ritagli && u2.ritagli.copertina && u2.ritagli.copertina.z === 1.8 && u2.ritagli.copertina.x < 50 && u2.ritagli.logo.z === 1.4,
    'y los recortes: ' + JSON.stringify(u2.ritagli));
  ok(/\/storage\/v1\/object\/public\/media\/uniti-in-cristo\/copertina-/.test(u2.copertina || ''), 'la portada se sube a su carpeta');

  // la portada de la web
  const ctx2 = await b.newContext({ viewport: { width: 360, height: 760 }, isMobile: true, hasTouch: true });
  await ctx2.route('**/almacen.js', async r => {
    let t = await (await r.fetch()).text();
    t = t.replace(/url:\s*'[^']*'/, `url: '${URL_FALSA}'`).replace(/key:\s*'[^']*'/, `key: 'anon'`);
    r.fulfill({ status: 200, contentType: 'application/javascript', body: t });
  });
  await ctx2.route(URL_FALSA + '/**', supabase);
  await ctx2.route(/fonts\.(googleapis|gstatic)\.com/, r => r.fulfill({ status: 200, body: '' }));
  const w = await ctx2.newPage(); w.on('pageerror', e => errores.push('web: ' + e.message));
  await w.goto(BASE + '/?lang=it', { waitUntil: 'load' }); await w.waitForTimeout(2500);
  const h = await w.evaluate(() => ({
    nombre: getComputedStyle(document.querySelector('nav .brand-text')).display,
    enIglesias: !!document.querySelector('#sedi-lista #sede-uniti-in-cristo'),
    bloque: !document.getElementById('altri-bloque').hidden,
    titulo: document.querySelector('#altri-bloque h2').textContent,
    enBloque: !!document.querySelector('#altri-lista #sede-uniti-in-cristo'),
    zoom: (document.querySelector('#sede-uniti-in-cristo .sede-mappa.foto img') || {}).style.transform,
    sello: !!document.querySelector('#sede-uniti-in-cristo .sello-marco img'),
    lineas: getComputedStyle(document.querySelector('#sede-uniti-in-cristo .sede-testo')).webkitLineClamp
  }));
  ok(h.nombre !== 'none', 'a 360 px el nombre «Gruppo Cristiano» sale en la cabecera');
  ok(await w.evaluate(() => !document.getElementById('nav-altri').hidden && document.getElementById('nav-altri').getAttribute('href') === '#altri-bloque'), 'en el menu de arriba sale «Altri ministeri»');
  ok(h.bloque && !h.enIglesias && h.enBloque && h.titulo === 'Altri ministeri del Gruppo Cristiano', 'el ministerio va aparte, en «' + h.titulo + '»');
  ok(h.zoom === 'scale(1.8)' && h.sello, 'en su tarjeta la portada sale agrandada y el logo recortado en su circulo');
  ok(h.lineas === '5', 'en la tarjeta la descripcion larga se corta a 5 lineas');
  await ctx2.close();

  console.log('\nRESPONSABILI Y GALERIA (diciembre 2026)');
  archivos.set('media/generale/galleria/foto-1.png', { tipo: 'image/png', datos: fs.readFileSync(foto) });
  await p.click('#lista .ficha:has(h3:text-is("Uniti in Cristo")) button:text-is("Modifica")'); await p.waitForTimeout(500);
  ok((await p.textContent('#et-pastori')) === 'Responsabili' && (await p.textContent('#mas-pastore')) === '+ Aggiungi responsabile',
    'en un ministerio el panel dice «Responsabili», no «Pastori»');
  await p.click('#mas-pastore'); await p.waitForTimeout(200);
  ok((await p.getAttribute('#pastori-lista input[placeholder^="Titolo"]', 'placeholder') || '').includes('presidente'), 'y el titulo de cada uno: «Titolo (es. presidente…)»');
  await p.click('#cancelar');
  await p.click('#lista .ficha:has(h3:text-is("Fidenza")) button:text-is("Modifica")'); await p.waitForTimeout(500);
  ok((await p.textContent('#et-pastori')) === 'Pastori', 'en una iglesia sigue «Pastori»');
  await p.click('#cancelar');
  // galeria: mover y agrandar una foto
  await p.click('#sito-galeria'); await p.waitForTimeout(1200);
  ok(await p.isVisible('#gal-lista .rec-marco'), 'en la galeria cada foto tiene su editor para mover y agrandar');
  await p.$eval('#gal-lista .rec-zoom input', e => { e.value = '1.6'; e.dispatchEvent(new Event('input')); });
  ok(!(await p.isDisabled('#gal-salva')), 'tocar el recorte activa «Salva le modifiche»');
  await p.click('#gal-salva'); await p.waitForTimeout(1200);
  ok(galeria[0].crop && galeria[0].crop.z === 1.6, 'se guarda el recorte de la foto: ' + JSON.stringify(galeria[0].crop));
  const ctx3 = await b.newContext({ viewport: { width: 1200, height: 900 } });
  await ctx3.route('**/almacen.js', async r => {
    let t = await (await r.fetch()).text();
    t = t.replace(/url:\s*'[^']*'/, `url: '${URL_FALSA}'`).replace(/key:\s*'[^']*'/, `key: 'anon'`);
    r.fulfill({ status: 200, contentType: 'application/javascript', body: t });
  });
  await ctx3.route(URL_FALSA + '/**', supabase);
  await ctx3.route(/fonts\.(googleapis|gstatic)\.com/, r => r.fulfill({ status: 200, body: '' }));
  const v = await ctx3.newPage(); v.on('pageerror', e => errores.push('web: ' + e.message));
  await v.goto(BASE + '/?lang=it', { waitUntil: 'load' }); await v.waitForTimeout(2500);
  ok((await v.$eval('#galleria-lista img', i => i.style.transform).catch(() => '')) === 'scale(1.6)', 'en la galeria del sitio la foto sale agrandada como en el panel');
  await ctx3.close();

  ok(!errores.length, 'sin errores JS' + (errores.length ? ': ' + errores.join(' | ') : ''));
  console.log(fallos ? '\n' + fallos + ' FALLOS' : '\nTODO BIEN');
  await b.close(); srv.close(); process.exit(fallos ? 1 : 0);
})().catch(e => { console.error(e); process.exit(1); });
