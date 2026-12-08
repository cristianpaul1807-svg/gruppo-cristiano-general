/* ============================================================================
   ALMACEN — donde viven las fichas de las sedes.

   Lo usan dos paginas: la publica, para pintar las fichas, y el panel, para
   crearlas y cambiarlas.

   Trabaja de dos maneras y elige sola, segun si abajo hay URL y clave:

     CON BASE DE DATOS. Las fichas las ve todo el mundo, la puerta del panel
     la comprueba el servidor, y al mudarse de dominio no se pierde nada.

     SIN ELLA. Guarda en el navegador. Sirve para enseñar como funciona, pero
     lo que cree alguien lo ve SOLO ESE MOVIL, y el dia que la web cambie de
     dominio se queda atras: lo guardado en un navegador es por origen.

   Para pasar de una manera a la otra se rellenan las dos lineas de abajo.
   Nada mas: ninguna de las dos paginas sabe cual de las dos esta en uso.

   Se habla con Supabase por su API normal, con fetch, en vez de cargar su
   libreria: la web no tiene ni una dependencia y no hace falta estrenar la
   primera para cinco llamadas.
   ============================================================================ */
var SUPABASE = {
  url: 'https://ifmrqbnnvlmnrfbseonr.supabase.co',
  /* La clave anon. Es publica por diseño: va dentro de la pagina y cualquiera
     la ve, asi que no es un secreto y no pasa nada por tenerla aqui escrita.
     Lo que protege son las reglas de la tabla (supabase-setup.sql): con esta
     clave sola se puede LEER lo publicado y nada mas.

     Se usa la clave `anon` de siempre y no la `sb_publishable_...` nueva
     porque esta es un JWT con el rol dentro, y es lo que entienden tanto la
     API de datos como la de entrada sin ninguna duda. */
  key: 'eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9.eyJpc3MiOiJzdXBhYmFzZSIsInJlZiI6ImlmbXJxYm5udmxtbnJmYnNlb25yIiwicm9sZSI6ImFub24iLCJpYXQiOjE3OTUxODAzNTQsImV4cCI6MjExMDc1NjM1NH0.b1Zn5xpkgnYDf2PuueiT-pcwrBuW6RUZJP0OwErJ1jo'
  ,
  /* La direccion de la funcion del giornalino en Supabase
     (/functions/v1/giornalino). Si algun dia se crea con otra direccion,
     se cambia aqui. */
  funzioneGiornalino: 'giornalino'
};

/* ============================================================================
   EL RECORTE DE UNA FOTO — lo ajustan en el panel (arrastrar y zoom) y se
   pinta igual en el panel y en la web. Se guarda como {x, y, z}: el punto de
   la foto que queda en el centro de la vista (x, y en %) y el zoom (z, de 1
   a 3). La foto llena su marco (object-fit: cover) y se amplia alrededor de
   ese punto: asi lo que se ve en el panel es exactamente lo que sale.
   ============================================================================ */
function LIMPIA_RECORTE(c) {
  c = (c && typeof c === 'object') ? c : {};
  function n(v, d, a, b) { v = parseFloat(v); return isFinite(v) ? Math.min(b, Math.max(a, v)) : d; }
  return { x: Math.round(n(c.x, 50, 0, 100) * 10) / 10, y: Math.round(n(c.y, 50, 0, 100) * 10) / 10,
           z: Math.round(n(c.z, 1, 1, 3) * 100) / 100 };
}
function RECORTE(img, c) {
  c = LIMPIA_RECORTE(c);
  img.style.objectFit = 'cover';
  img.style.objectPosition = c.x + '% ' + c.y + '%';
  img.style.transformOrigin = c.x + '% ' + c.y + '%';
  img.style.transform = c.z > 1 ? 'scale(' + c.z + ')' : '';
}

/* ============================================================================
   UN PASTOR. Antes eran ["Nombre", "papel", {es, en}]; ahora cada uno es una
   ficha con su foto y su presentacion. Esto entiende las dos formas, para que
   las iglesias que todavia tienen la vieja sigan saliendo bien.
   ============================================================================ */
function PASTORE(p) {
  if (Array.isArray(p)) {
    var t = (p[2] && typeof p[2] === 'object') ? p[2] : {};
    return { nome: p[0] || '', ruolo: p[1] || '', ruolo_es: t.es || '', ruolo_en: t.en || '',
             info: '', info_es: '', info_en: '', foto: '', crop: LIMPIA_RECORTE() };
  }
  if (typeof p === 'string') return PASTORE([p, '']);
  p = p || {};
  return { nome: p.nome || '', ruolo: p.ruolo || '', ruolo_es: p.ruolo_es || '', ruolo_en: p.ruolo_en || '',
           info: p.info || '', info_es: p.info_es || '', info_en: p.info_en || '',
           foto: p.foto || '', crop: LIMPIA_RECORTE(p.crop) };
}

/* LAS CATEGORIAS DE LAS FICHAS. Vacia = una iglesia del grupo. Con nombre =
   otra realidad (un ministerio, una asociacion...) con su ficha y su pagina,
   pero que no es del grupo: en la portada sale solo su tarjeta. */
function CATEGORIA(s) { return String((s && s.categoria) || '').replace(/\s+/g, ' ').trim().slice(0, 60); }
function ES_CHIESA(s) { return !CATEGORIA(s); }
/* Los recortes de la portada y del logo de una ficha, limpios. */
function RITAGLI(r) {
  var o = {};
  ['copertina', 'logo'].forEach(function (k) { if (r && r[k] && typeof r[k] === 'object') o[k] = LIMPIA_RECORTE(r[k]); });
  return o;
}
/* Como se llama hacia fuera: «Gruppo Cristiano Parma» o, si no es del grupo,
   solo su nombre. */
function NOME_SCHEDA(s) { return s ? (ES_CHIESA(s) ? 'Gruppo Cristiano ' + s.citta : s.citta) : ''; }

var ALMACEN = (function () {
  'use strict';

  var conBase = !!(SUPABASE.url && SUPABASE.key);

  /* ==========================================================================
     CON BASE DE DATOS
     ========================================================================== */
  var LLAVE = 'gc_sesion';

  function sesion() {
    try { return JSON.parse(localStorage.getItem(LLAVE) || 'null'); }
    catch (e) { return null; }
  }

  function viva(s) {
    return !!(s && s.access_token && (!s.expires_at || s.expires_at * 1000 > Date.now()));
  }

  function cabeceras(comoEncargado) {
    var s = comoEncargado ? sesion() : null;
    return {
      'apikey': SUPABASE.key,
      'Content-Type': 'application/json',
      /* Sin sesion se usa la clave anon como portador, y entonces la base de
         datos aplica las reglas del publico: solo devuelve lo publicado. */
      'Authorization': 'Bearer ' + (viva(s) ? s.access_token : SUPABASE.key)
    };
  }

  function rest(ruta, opciones, comoEncargado) {
    opciones = opciones || {};
    var h = cabeceras(comoEncargado), k;
    for (k in (opciones.headers || {})) h[k] = opciones.headers[k];
    opciones.headers = h;
    return fetch(SUPABASE.url + '/rest/v1/' + ruta, opciones).then(function (r) {
      /* Se lee el cuerpo como texto y se decide despues, en vez de llamar a
         r.json() directamente.

         El motivo es concreto: al guardar se pide `return=minimal`, y entonces
         la respuesta buena es un 201 SIN CUERPO. r.json() sobre un cuerpo
         vacio no devuelve null, lanza — asi que cada guardado correcto salia
         en pantalla como un error, y el guardado en bloque se paraba a la
         primera ficha aunque las hubiera escrito todas. */
      return r.text().then(function (t) {
        if (!r.ok) {
          /* Los errores vienen en JSON. Se saca la frase y se tira el resto:
             lo que acaba en pantalla tiene que ser legible, no un objeto. */
          var m = t;
          try { var j = JSON.parse(t); m = j.message || j.hint || j.details || t; } catch (e) {}
          throw new Error(m || ('HTTP ' + r.status));
        }
        if (!t) return null;
        try { return JSON.parse(t); } catch (e) { return null; }
      });
    });
  }

  /* La tabla y la pagina usan los mismos nombres de campo a proposito, asi que
     esto es casi una copia. Lo que hace falta es limpiar: la tabla no acepta
     texto de mas de 1000, ni cadena vacia donde espera un numero. */
  function aFila(s) {
    function num(v) { return (v === '' || v === null || v === undefined) ? null : Number(v); }
    var fila = {
      id: s.id,
      /* entero de la base (hasta 2.147.483.647): un orden fuera de rango no
         se manda, que hace fallar el guardado entero */
      orden: (Number(s.orden) > 0 && Number(s.orden) < 2147483647) ? Math.round(Number(s.orden)) : (Number(s.orden) < 0 ? 0 : (s.orden ? 999999 : 0)),
      citta: s.citta || '',
      via: s.via || '',
      cap: s.cap || '',
      web: s.web || '',
      testo: (s.testo || '').slice(0, 1000),
      /* La descripcion en espanol y en ingles: las escribe la iglesia si
         quiere. Vacias, sale la italiana. */
      testo_es: (s.testo_es || '').slice(0, 1000),
      testo_en: (s.testo_en || '').slice(0, 1000),
      lingue: s.lingue || '',
      logo: s.logo || '',
      whatsapp: s.whatsapp || '',
      email: s.email || '',
      copertina: s.copertina || '',
      foto_pastori: s.foto_pastori || '',
      donazioni: pulisciDon(s.donazioni),
      pastori: pulisciPastori(s.pastori, s.id),
      social: (s.social && typeof s.social === 'object') ? s.social : {},
      lat: num(s.lat),
      lon: num(s.lon),
      orari: s.orari || [],
      apple: s.apple || '',
      mapa: s.mapa || '',
      publicada: s.publicada !== false
    };
    /* La categoria: vacia = iglesia del grupo. Solo se manda si la ficha la
       trae; asi una ficha guardada sin ese dato no la pierde. (La base, ademas,
       solo deja cambiarla al general.) */
    if (s.categoria !== undefined) fila.categoria = CATEGORIA(s);
    /* Como se recortan la foto de portada y el logo: {copertina:{x,y,z}, logo:{x,y,z}} */
    if (s.ritagli !== undefined) fila.ritagli = RITAGLI(s.ritagli);
    return fila;
  }

  function deFila(f) {
    return {
      id: f.id, orden: f.orden, citta: f.citta, via: f.via, cap: f.cap,
      web: f.web, testo: f.testo, testo_es: f.testo_es || '', testo_en: f.testo_en || '',
      lingue: f.lingue, logo: f.logo,
      whatsapp: f.whatsapp || '', email: f.email || '', copertina: f.copertina || '',
      foto_pastori: f.foto_pastori || '', donazioni: f.donazioni || {},
      pastori: f.pastori || [], social: f.social || {},
      lat: f.lat, lon: f.lon, orari: f.orari || [], apple: f.apple,
      mapa: f.mapa, publicada: f.publicada, categoria: f.categoria || '',
      ritagli: f.ritagli || {}
    };
  }

  /* ENTRAR CON UN NUMERO DE TELEFONO.
     Supabase solo sabe de correo + contrasena (entrar por telefono exige
     contratar SMS). Asi que un numero se convierte en una direccion interna,
     siempre la misma para el mismo numero, que nunca recibe correo:
       "340 083 7962" -> "tel.393400837962@gruppocristiano.it"
     Va en el dominio principal porque Supabase rechaza direcciones de un
     dominio sin servidor de correo; no se manda nada porque "Confirm email"
     esta apagado. Quien entra escribe su numero como quiera; el panel lo
     ensena como numero. */
  var DOM_TEL = 'gruppocristiano.it';
  function cuenta(entrada) {
    var t = String(entrada || '').trim().toLowerCase();
    if (t.indexOf('@') >= 0) return t;
    var d = t.replace(/[^0-9]/g, '');
    if (d.indexOf('00') === 0) d = d.slice(2);
    if (d.length === 10 && d.charAt(0) === '3') d = '39' + d;
    return d.length >= 8 ? 'tel.' + d + '@' + DOM_TEL : t;
  }
  function mostrar(email) {
    var m = /^tel\.(\d+)@gruppocristiano\.it$/.exec(String(email || ''));
    if (!m) return email || '';
    var d = m[1];
    return d.indexOf('39') === 0 && d.length === 12
      ? '+39 ' + d.slice(2, 5) + ' ' + d.slice(5, 8) + ' ' + d.slice(8)
      : '+' + d;
  }

  /* Los pastores, limpios: tope de 8 por iglesia, textos con tope de largo, y
     la foto solo si es de la carpeta de ESA iglesia en nuestro almacen. */
  function pulisciPastori(lista, id) {
    function c(v, n) { return String(v || '').trim().slice(0, n); }
    var pre = SUPABASE.url + '/storage/v1/object/public/media/' + id + '/pastori/';
    return (Array.isArray(lista) ? lista : []).slice(0, 8).map(PASTORE).map(function (p) {
      var foto = String(p.foto || '');
      if (conBase ? foto.indexOf(pre) !== 0 : !/^data:image\//.test(foto)) foto = '';
      return { nome: c(p.nome, 120), ruolo: c(p.ruolo, 80), ruolo_es: c(p.ruolo_es, 80), ruolo_en: c(p.ruolo_en, 80),
               info: c(p.info, 600), info_es: c(p.info_es, 600), info_en: c(p.info_en, 600),
               foto: foto, crop: LIMPIA_RECORTE(p.crop) };
    }).filter(function (p) { return p.nome; });
  }

  /* LAS DONACIONES: un enlace de PayPal y/o los datos de la transferencia.
     Se limpian aqui para que a la base solo llegue lo que se usa: el enlace,
     solo si es una web https normal; el IBAN, en mayusculas y sin espacios. */
  function pulisciDon(d) {
    d = (d && typeof d === 'object') ? d : {};
    function c(v, n) { return String(v || '').trim().slice(0, n); }
    var pp = c(d.paypal, 300);
    if (pp && !/^https?:\/\//i.test(pp)) pp = 'https://' + pp;
    if (!/^https:\/\/[^\s<>"']+$/i.test(pp)) pp = '';
    return {
      paypal: pp,
      iban: c(d.iban, 50).toUpperCase().replace(/[^A-Z0-9]/g, '').slice(0, 34),
      intestatario: c(d.intestatario, 120),
      causale: c(d.causale, 160)
    };
  }

  /* La fecha de hoy en el telefono (no en Londres): "2026-11-23". Un evento
     de hoy sigue saliendo todo el dia. */
  function hoy() {
    var d = new Date();
    return d.getFullYear() + '-' + ('0' + (d.getMonth() + 1)).slice(-2) + '-' + ('0' + d.getDate()).slice(-2);
  }

  /* Un evento, limpio y con tope de largo, como lo pide la base. */
  function aEvento(e) {
    function c(v, n) { return String(v || '').trim().slice(0, n); }
    var link = c(e.link, 500);
    if (link && !/^https?:\/\//i.test(link)) link = 'https://' + link;
    link = link.replace(/^http:\/\//i, 'https://');
    if (!/^https:\/\/[^\s<>"']+$/i.test(link)) link = '';
    return {
      titolo: c(e.titolo, 120), titolo_es: c(e.titolo_es, 120), titolo_en: c(e.titolo_en, 120),
      giorno: c(e.giorno, 10), ora: c(e.ora, 40), luogo: c(e.luogo, 160),
      /* el ultimo dia, si dura varios (retiros, conferencias); si no, null */
      fine: (/^\d{4}-\d{2}-\d{2}$/.test(String(e.fine || '')) && e.fine > e.giorno) ? e.fine : null,
      testo: c(e.testo, 1000), testo_es: c(e.testo_es, 1000), testo_en: c(e.testo_en, 1000),
      link: link, foto: c(e.foto, 600)
    };
  }

  function eventiDemo(nuevos) {
    try {
      if (nuevos) { localStorage.setItem('gcf_eventi', JSON.stringify(nuevos)); return nuevos; }
      return JSON.parse(localStorage.getItem('gcf_eventi') || '[]') || [];
    } catch (e) { return []; }
  }

  /* Las galerias en modo demo (sin base): en el navegador, como lo demas. */
  function fotosDemo(nuevas) {
    try {
      if (nuevas) { localStorage.setItem('gcf_foto', JSON.stringify(nuevas)); return nuevas; }
      return JSON.parse(localStorage.getItem('gcf_foto') || '[]') || [];
    } catch (e) { return []; }
  }

  /* De lo que se guarda en `sito`, solo los campos conocidos que vengan. */
  function soloLoDado(d) {
    var o = {};
    ['copertina', 'whatsapp'].forEach(function (k) { if (d && d[k] !== undefined) o[k] = String(d[k] || ''); });
    if (d && d.donazioni !== undefined) o.donazioni = pulisciDon(d.donazioni);
    /* Las preguntas: null = volver a las de serie; si no, una lista limpia,
       solo con los campos que se usan y con tope de largo. */
    if (d && d.domande !== undefined) {
      o.domande = d.domande === null ? null : (Array.isArray(d.domande) ? d.domande : []).slice(0, 30)
        .map(function (q) {
          function c(v, n) { return String(v || '').trim().slice(0, n); }
          return { d_it: c(q.d_it, 300), r_it: c(q.r_it, 1500), d_es: c(q.d_es, 300), r_es: c(q.r_es, 1500),
            d_en: c(q.d_en, 300), r_en: c(q.r_en, 1500), conf: !!q.conf };
        }).filter(function (q) { return q.d_it || q.d_es || q.d_en; });
    }
    function c(v, n) { return String(v || '').trim().slice(0, n); }
    /* La vision: una frase de entrada y los puntos (titulo + texto). */
    if (d && d.visione !== undefined) {
      var v = d.visione;
      o.visione = v === null ? null : {
        intro_it: c(v.intro_it, 600), intro_es: c(v.intro_es, 600), intro_en: c(v.intro_en, 600),
        punti: (Array.isArray(v.punti) ? v.punti : []).slice(0, 12).map(function (q) {
          return { t_it: c(q.t_it, 120), p_it: c(q.p_it, 1500), t_es: c(q.t_es, 120), p_es: c(q.p_es, 1500),
            t_en: c(q.t_en, 120), p_en: c(q.p_en, 1500) };
        }).filter(function (q) { return q.t_it || q.p_it || q.t_es || q.p_es || q.t_en || q.p_en; })
      };
    }
    /* «Chi siamo»: la historia, los fundadores (con su foto, solo de NUESTRO
       almacen) y la frase de cierre. */
    if (d && d.storia !== undefined) {
      var s = d.storia, pre = SUPABASE.url + '/storage/v1/object/public/media/generale/';
      o.storia = s === null ? null : {
        testo_it: c(s.testo_it, 4000), testo_es: c(s.testo_es, 4000), testo_en: c(s.testo_en, 4000),
        fondatori: (Array.isArray(s.fondatori) ? s.fondatori : []).slice(0, 6).map(function (f) {
          var foto = String(f.foto || '');
          if (conBase ? foto.indexOf(pre) !== 0 : !/^data:image\//.test(foto)) foto = '';
          return { nome: c(f.nome, 120), foto: foto, crop: LIMPIA_RECORTE(f.crop),
            t_it: c(f.t_it, 3000), t_es: c(f.t_es, 3000), t_en: c(f.t_en, 3000) };
        }).filter(function (f) { return f.nome; }),
        pie_it: c(s.pie_it, 1000), pie_es: c(s.pie_es, 1000), pie_en: c(s.pie_en, 1000)
      };
    }
    return o;
  }

  /* ==========================================================================
     SIN ELLA — el almacen del propio navegador
     ========================================================================== */
  var BASE = 'gcf';
  var TIENDA = 'sedi';
  var VERSION = 1;

  function abrir() {
    return new Promise(function (ok, mal) {
      if (!window.indexedDB) { mal(new Error('sin IndexedDB')); return; }
      var p = indexedDB.open(BASE, VERSION);
      p.onupgradeneeded = function () {
        var db = p.result;
        if (!db.objectStoreNames.contains(TIENDA)) {
          db.createObjectStore(TIENDA, { keyPath: 'id' });
        }
      };
      p.onsuccess = function () { ok(p.result); };
      p.onerror = function () { mal(p.error); };
    });
  }

  function conTienda(modo, fn) {
    return abrir().then(function (db) {
      return new Promise(function (ok, mal) {
        var tx = db.transaction(TIENDA, modo);
        var res = fn(tx.objectStore(TIENDA));
        tx.oncomplete = function () { db.close(); ok(res && res.result !== undefined ? res.result : res); };
        tx.onerror = function () { db.close(); mal(tx.error); };
      });
    });
  }

  /* ==========================================================================
     Lo que ve el resto de la web. La forma no cambia entre las dos maneras:
     por eso se puede pasar de una a otra sin tocar nada mas.
     ========================================================================== */
  return {
    /* El panel lo mira para saber si pone la cerradura de verdad o la de
       mentira, y para decirlo en pantalla en vez de que nadie lo sepa. */
    conBase: conBase,
    cuenta: cuenta,
    mostrar: mostrar,

    hayEntrado: function () {
      return conBase ? viva(sesion()) : false;
    },

    entrar: function (correo, clave) {
      if (!conBase) return Promise.reject(new Error('sin base de datos'));
      return fetch(SUPABASE.url + '/auth/v1/token?grant_type=password', {
        method: 'POST',
        headers: { 'apikey': SUPABASE.key, 'Content-Type': 'application/json' },
        body: JSON.stringify({ email: cuenta(correo), password: clave })
      }).then(function (r) {
        return r.json().then(function (d) {
          if (!r.ok) throw new Error(d.error_description || d.msg || d.error || 'no se ha podido entrar');
          try { localStorage.setItem(LLAVE, JSON.stringify(d)); } catch (e) {}
          return d;
        });
      });
    },

    salir: function () {
      try { localStorage.removeItem(LLAVE); } catch (e) {}
      return Promise.resolve();
    },

    /* Devuelve la lista ordenada, o null.

       null significa "no hay nada guardado, usa lo que viene escrito en la
       pagina" — y NO una lista vacia, que significaria "las han borrado todas
       a proposito". La diferencia importa: con null la web sigue enseñando las
       sedes de sedi.js en vez de quedarse en blanco.

       `todas` lo pide el panel, para ver tambien los borradores. La web
       publica no lo pide, y aunque lo pidiera la base de datos no se los
       daria: la regla del publico solo deja ver lo publicado. */
    leer: function (todas) {
      if (conBase) {
        return rest('sede?select=*&order=orden.asc', {}, !!todas)
          .then(function (filas) {
            if (!filas || !filas.length) return null;
            return filas.map(deFila);
          })
          /* Sin red, la web publica sigue enseñando las sedes escritas. */
          .catch(function () { return null; });
      }
      return conTienda('readonly', function (t) { return t.getAll(); })
        .then(function (lista) {
          if (!lista || !lista.length) return null;
          return lista.sort(function (a, b) { return (a.orden || 0) - (b.orden || 0); });
        })
        .catch(function () { return null; });
    },

    guardar: function (sede) {
      if (conBase) {
        /* Primero se intenta CORREGIR, y solo si no habia nada se CREA.

           Antes era un solo viaje —un "upsert", insertar y si ya existe
           fusionar— y era un error con los dos papeles: Postgres comprueba
           la regla de INSERTAR tambien en un upsert, aunque la fila exista.
           Como solo el general puede insertar, el responsable de Parma no
           habria podido guardar ni su propia ficha.

           Asi, el responsable solo pasa por la regla de corregir, que le deja
           tocar la suya. Si intentase tocar otra, la correccion no encuentra
           nada que pueda tocar, se intenta crear, y la regla de crear le
           dice que no. */
        var fila = aFila(sede);
        function intentar(f) {
          return rest('sede?id=eq.' + encodeURIComponent(f.id), {
            method: 'PATCH',
            headers: { 'Prefer': 'return=representation' },
            body: JSON.stringify(f)
          }, true).then(function (tocadas) {
            if (tocadas && tocadas.length) return null;
            return rest('sede', {
              method: 'POST',
              headers: { 'Prefer': 'return=minimal' },
              body: JSON.stringify(f)
            }, true);
          });
        }
        /* Si la base aun no tiene la columna de la categoria (falta pasar su
           SQL), una iglesia se guarda igual sin ella. Una ficha CON categoria
           no: se dice, para no guardarla como si fuera una iglesia. */
        return intentar(fila).catch(function (e) {
          if (/categoria/i.test(e.message || '') && 'categoria' in fila && !fila.categoria) {
            delete fila.categoria; return intentar(fila);
          }
          /* Sin la columna de los recortes (falta su SQL): sin recortes se
             guarda igual; con recortes se dice, para no perderlos sin avisar. */
          if (/ritagli/i.test(e.message || '') && 'ritagli' in fila) {
            if (!Object.keys(fila.ritagli).length) { delete fila.ritagli; return intentar(fila); }
            throw new Error('Per spostare e ingrandire la foto e il logo manca un passo nella banca dati.');
          }
          if (/testo(_es|_en)?_check/i.test(e.message || '')) {
            throw new Error('La descrizione è più lunga di quanto accetta ancora la banca dati (manca il passo per le descrizioni lunghe).');
          }
          if (/categoria/i.test(e.message || '') && /column|colonna|schema/i.test(e.message || '')) {
            throw new Error('Manca un passo nella banca dati per le categorie (il SQL delle categorie).');
          }
          throw e;
        });
      }
      return conTienda('readwrite', function (t) { return t.put(sede); });
    },

    borrar: function (id) {
      if (conBase) {
        return rest('sede?id=eq.' + encodeURIComponent(id), { method: 'DELETE' }, true);
      }
      return conTienda('readwrite', function (t) { return t.delete(id); });
    },

    /* ======================================================================
       LOS ACCESOS
       ====================================================================== */

    /* Quien soy: mi papel y mi sede. El panel lo mira al entrar para saber
       que ensenar. Sin base de datos no hay papeles: el modo demo se
       comporta como general, que es lo que hacia siempre. */
    yo: function () {
      if (!conBase) return Promise.resolve({ ruolo: 'generale', sede: null, attivo: true, demo: true });
      var s = sesion();
      var uid = s && s.user && s.user.id;
      if (!uid) return Promise.resolve(null);
      return rest('profilo?select=ruolo,sede,email,attivo&utente=eq.' + encodeURIComponent(uid), {}, true)
        .then(function (f) { return (f && f[0]) || null; });
    },

    /* Todos los accesos y las invitaciones pendientes. Solo lo puede leer el
       general; a cualquier otro la base de datos le devuelve listas vacias. */
    accessi: function () {
      if (!conBase) return Promise.resolve({ attivi: [], inviti: [] });
      return Promise.all([
        rest('profilo?select=utente,ruolo,sede,email,attivo&order=ruolo.asc,sede.asc', {}, true),
        rest('invito?select=email,ruolo,sede,creato', {}, true)
      ]).then(function (r) { return { attivi: r[0] || [], inviti: r[1] || [] }; });
    },

    /* Crear la cuenta de un responsable.

       Dos pasos, y el orden importa: primero la invitacion, despues el
       registro. El trigger de la base de datos solo deja crear la cuenta si
       la invitacion existe.

       El registro se hace con fetch a pelo y su respuesta se tira: trae una
       sesion para la cuenta NUEVA, y si se guardase, el general quedaria
       conectado como el responsable que acaba de crear. */
    creaAccesso: function (email, clave, ruolo, sede) {
      if (!conBase) return Promise.reject(new Error('Serve la banca dati.'));
      email = cuenta(email);
      var inv = { email: email, ruolo: ruolo, sede: ruolo === 'sede' ? sede : null };

      function limpiar(err) {
        /* Si el registro falla, la invitacion no puede quedarse colgada: con
           ella, cualquiera que supiera ese correo podria registrarse con su
           propia contrasena durante 24 horas. */
        return rest('invito?email=eq.' + encodeURIComponent(email), { method: 'DELETE' }, true)
          .catch(function () {})
          .then(function () { throw err; });
      }

      return rest('invito?on_conflict=email', {
        method: 'POST',
        headers: { 'Prefer': 'resolution=merge-duplicates,return=minimal' },
        body: JSON.stringify(inv)
      }, true).then(function () {
        return fetch(SUPABASE.url + '/auth/v1/signup', {
          method: 'POST',
          headers: { 'apikey': SUPABASE.key, 'Content-Type': 'application/json' },
          body: JSON.stringify({ email: email, password: clave })
        }).then(function (r) {
          return r.text().then(function (t) {
            var d = {}; try { d = JSON.parse(t); } catch (e) {}
            if (!r.ok) {
              var m = d.msg || d.error_description || d.message || d.error || ('HTTP ' + r.status);
              var e2 = new Error(m); e2.codigo = d.error_code || d.code || r.status;
              throw e2;
            }
            return d;
          });
        });
      }).catch(limpiar);
      /* Si lo que fallo fue la propia invitacion no habia nada que limpiar,
         pero borrar algo que no existe no hace dano: un solo camino de error
         es mas facil de seguir que dos. */
    },

    /* ======================================================================
       LAS FOTOS — la portada y el logo de cada iglesia
       ====================================================================== */

    /* Sube una imagen YA ACHICADA (lo hace el panel) a la carpeta de esa
       iglesia y devuelve su direccion publica.

       Nombre con la hora dentro (copertina-1732112345.jpg) y no siempre el
       mismo: asi una foto nueva tiene direccion nueva y ningun movil se queda
       ensenando la vieja guardada. La vieja se borra despues de guardar.

       Sin base de datos (demo), la imagen va dentro de la ficha como data URL,
       igual que el mapa: no hay donde subirla. */
    subirImagen: function (sedeId, tipo, blob) {
      if (!conBase) {
        return new Promise(function (ok, mal) {
          var fr = new FileReader();
          fr.onload = function () { ok(fr.result); };
          fr.onerror = function () { mal(fr.error); };
          fr.readAsDataURL(blob);
        });
      }
      var s = sesion();
      if (!viva(s)) return Promise.reject(new Error('Sessione scaduta.'));
      var ext = blob.type === 'image/png' ? 'png' : blob.type === 'image/webp' ? 'webp' : 'jpg';
      var ruta = encodeURIComponent(sedeId) + '/' + tipo + '-' + Date.now() + '.' + ext;
      return fetch(SUPABASE.url + '/storage/v1/object/media/' + ruta, {
        method: 'POST',
        headers: {
          'apikey': SUPABASE.key,
          'Authorization': 'Bearer ' + s.access_token,
          'Content-Type': blob.type,
          'cache-control': '31536000'
        },
        body: blob
      }).then(function (r) {
        return r.text().then(function (t) {
          if (!r.ok) {
            var m = t; try { var j = JSON.parse(t); m = j.message || j.error || t; } catch (e) {}
            throw new Error(m || ('HTTP ' + r.status));
          }
          return SUPABASE.url + '/storage/v1/object/public/media/' + ruta;
        });
      });
    },

    /* Borra una imagen que ya no se usa. Solo si es de NUESTRO almacen: una
       direccion de fuera, o un archivo de media/ de la web, no se toca. Si
       falla no pasa nada: queda un archivo de mas, no una ficha rota. */
    borrarImagen: function (url) {
      if (!conBase || !url) return Promise.resolve();
      var pre = SUPABASE.url + '/storage/v1/object/public/media/';
      if (url.indexOf(pre) !== 0) return Promise.resolve();
      var s = sesion();
      if (!viva(s)) return Promise.resolve();
      return fetch(SUPABASE.url + '/storage/v1/object/media/' + url.slice(pre.length), {
        method: 'DELETE',
        headers: { 'apikey': SUPABASE.key, 'Authorization': 'Bearer ' + s.access_token }
      }).catch(function () {});
    },

    /* Deja en la carpeta de una iglesia SOLO las fotos que usa su ficha, y
       borra el resto: las viejas que no se borraron al cambiarlas (sin red
       justo en ese momento, por ejemplo) o subidas a medias. Asi la carpeta
       nunca crece: como mucho, su portada y su logo.

       Importa por el tope de la base de datos: 6 archivos por carpeta. Sin
       limpiar, una carpeta con restos acabaria rechazando la foto nueva. */
    limpiarCarpeta: function (carpeta, enUso) {
      if (!conBase) return Promise.resolve(0);
      var s = sesion();
      if (!viva(s)) return Promise.resolve(0);
      var h = { 'apikey': SUPABASE.key, 'Authorization': 'Bearer ' + s.access_token, 'Content-Type': 'application/json' };
      var pre = SUPABASE.url + '/storage/v1/object/public/media/';
      var usados = (enUso || []).filter(Boolean).map(function (u) {
        return u.indexOf(pre) === 0 ? decodeURIComponent(u.slice(pre.length)) : '';
      });
      return fetch(SUPABASE.url + '/storage/v1/object/list/media', {
        method: 'POST', headers: h,
        body: JSON.stringify({ prefix: carpeta + '/', limit: 100 })
      }).then(function (r) { return r.ok ? r.json() : []; }).then(function (lista) {
        /* Solo los archivos sueltos de la carpeta: la subcarpeta galleria/ sale
           en la lista como una entrada sin id, y se deja en paz (la galeria
           se limpia aparte, con limpiarGaleria). */
        var sobran = (lista || []).filter(function (o) { return o && o.id && o.name.indexOf('/') < 0; })
          .map(function (o) { return carpeta + '/' + o.name; })
          .filter(function (n) { return usados.indexOf(n) < 0 && !/\/\.emptyFolderPlaceholder$/.test(n); });
        if (!sobran.length) return 0;
        return fetch(SUPABASE.url + '/storage/v1/object/media', {
          method: 'DELETE', headers: h, body: JSON.stringify({ prefixes: sobran })
        }).then(function () { return sobran.length; });
      }).catch(function () { return 0; });
    },

    /* ======================================================================
       LAS GALERIAS — fotos con su texto. Una por iglesia y la del grupo
       ('generale'). Las reglas de la base deciden quien toca cual.
       ====================================================================== */
    leerFotos: function (cartella) {
      if (conBase) {
        /* con el recorte de cada foto si la base ya tiene la columna; si no
           (falta su SQL), como antes */
        var q = '&cartella=eq.' + encodeURIComponent(cartella) + '&order=orden.asc,creada.asc';
        return rest('foto?select=id,cartella,url,testo,testo_es,testo_en,orden,crop' + q, {}, false)
          .catch(function () { return rest('foto?select=id,cartella,url,testo,testo_es,testo_en,orden' + q, {}, false); })
          .catch(function () { return []; })
          .then(function (f) { return f || []; });
      }
      return Promise.resolve(fotosDemo().filter(function (f) { return f.cartella === cartella; })
        .sort(function (a, b) { return a.orden - b.orden; }));
    },

    /* Sube la foto (ya achicada) a <cartella>/galleria/ y la apunta. */
    aggiungiFoto: function (cartella, blob, testo) {
      var self = this;
      return self.subirImagen(cartella, 'galleria/foto', blob).then(function (url) {
        var fila = { cartella: cartella, url: url, testo: String(testo || '').slice(0, 200), orden: Date.now() };
        if (!conBase) {
          fila.id = 'f' + Date.now() + Math.random().toString(36).slice(2, 6);
          var todas = fotosDemo(); todas.push(fila); fotosDemo(todas);
          return fila;
        }
        return rest('foto', {
          method: 'POST', headers: { 'Prefer': 'return=representation' }, body: JSON.stringify(fila)
        }, true).then(function (f) { return f && f[0]; }, function (e) {
          /* Si la base no la acepta (el tope de 12, por ejemplo), el archivo
             no se queda huerfano en el almacen. */
          return self.borrarImagen(url).then(function () { throw e; });
        });
      });
    },

    /* Cambia el texto o el orden. Devuelve error si las reglas no dejan. */
    cambiaFoto: function (id, datos) {
      var d = {};
      ['testo', 'testo_es', 'testo_en'].forEach(function (k) {
        if (datos[k] !== undefined) d[k] = String(datos[k] || '').slice(0, 200);
      });
      if (datos.orden !== undefined) d.orden = datos.orden;
      /* como se ve la foto en la galeria: movida y agrandada en el panel */
      if (datos.crop !== undefined) d.crop = LIMPIA_RECORTE(datos.crop);
      if (!conBase) {
        var todas = fotosDemo();
        todas.forEach(function (f) { if (f.id === id) Object.assign(f, d); });
        fotosDemo(todas);
        return Promise.resolve();
      }
      return rest('foto?id=eq.' + encodeURIComponent(id), {
        method: 'PATCH', headers: { 'Prefer': 'return=representation' }, body: JSON.stringify(d)
      }, true).then(function (f) { if (!f || !f.length) throw new Error('non è una foto tua'); }, function (e) {
        if (/crop/i.test(e.message || '')) throw new Error('per spostare e ingrandire le foto manca un passo nella banca dati');
        throw e;
      });
    },

    togliFoto: function (foto) {
      var self = this;
      if (!conBase) {
        fotosDemo(fotosDemo().filter(function (f) { return f.id !== foto.id; }));
        return Promise.resolve();
      }
      return rest('foto?id=eq.' + encodeURIComponent(foto.id), {
        method: 'DELETE', headers: { 'Prefer': 'return=representation' }
      }, true).then(function (f) {
        if (!f || !f.length) throw new Error('non è una foto tua');
        return self.borrarImagen(foto.url);
      });
    },

    /* Borra de <cartella>/galleria/ los archivos que ya no estan en la galeria
       (restos de una subida cortada). Se llama al abrir la galeria en el panel. */
    limpiarSubcarpeta: function (cartella, sub, urlsEnUso) {
      return this.limpiarGaleria(cartella, (urlsEnUso || []).filter(Boolean).map(function (u) { return { url: u }; }), sub);
    },

    limpiarGaleria: function (cartella, fotos, sub) {
      if (!conBase) return Promise.resolve(0);
      var s = sesion();
      if (!viva(s)) return Promise.resolve(0);
      var h = { 'apikey': SUPABASE.key, 'Authorization': 'Bearer ' + s.access_token, 'Content-Type': 'application/json' };
      var pre = SUPABASE.url + '/storage/v1/object/public/media/';
      var usados = (fotos || []).map(function (f) { return decodeURIComponent(String(f.url).slice(pre.length)); });
      var dir = cartella + '/' + (sub || 'galleria') + '/';
      return fetch(SUPABASE.url + '/storage/v1/object/list/media', {
        method: 'POST', headers: h, body: JSON.stringify({ prefix: dir, limit: 100 })
      }).then(function (r) { return r.ok ? r.json() : []; }).then(function (lista) {
        var sobran = (lista || []).filter(function (o) { return o && o.id && o.name.indexOf('/') < 0; })
          .map(function (o) { return dir + o.name; })
          .filter(function (n) { return usados.indexOf(n) < 0; });
        if (!sobran.length) return 0;
        return fetch(SUPABASE.url + '/storage/v1/object/media', {
          method: 'DELETE', headers: h, body: JSON.stringify({ prefixes: sobran })
        }).then(function () { return sobran.length; });
      }).catch(function () { return 0; });
    },

    /* ======================================================================
       LA WEB DEL GRUPO — lo que sube el general (por ahora, la portada)
       ====================================================================== */

    /* Devuelve {copertina: '...'} o null si no hay nada (y entonces la web
       usa la foto que trae de serie). Sin red, null: nunca deja la portada
       en blanco por un fallo. */
    leerSito: function () {
      if (conBase) {
        return rest('sito?select=copertina,whatsapp,domande,visione,storia,donazioni&limit=1', {}, false)
          .then(function (f) { return (f && f[0]) || null; })
          .catch(function () { return null; });
      }
      try { return Promise.resolve(JSON.parse(localStorage.getItem('gcf_sito') || 'null')); }
      catch (e) { return Promise.resolve(null); }
    },

    /* Solo el general: la base de datos rechaza a cualquier otro. Se pide la
       fila de vuelta para saber si de verdad se cambio: si las reglas no le
       dejan, PostgREST no da error, devuelve cero filas. */
    guardarSito: function (datos) {
      if (conBase) {
        return rest('sito?id=eq.true', {
          method: 'PATCH',
          headers: { 'Prefer': 'return=representation' },
          /* Solo lo que se pasa: guardar el numero no borra la foto, ni al reves. */
          body: JSON.stringify(soloLoDado(datos))
        }, true).then(function (f) {
          if (!f || !f.length) throw new Error('solo l\'amministratore generale può cambiarla');
          return f[0];
        });
      }
      var antes = {};
      try { antes = JSON.parse(localStorage.getItem('gcf_sito') || '{}') || {}; } catch (e) {}
      var todo = Object.assign({ copertina: '', whatsapp: '', domande: null, visione: null, storia: null, donazioni: {} }, antes, soloLoDado(datos));
      try { localStorage.setItem('gcf_sito', JSON.stringify(todo)); } catch (e) {}
      return Promise.resolve(todo);
    },

    /* ======================================================================
       LOS EVENTOS — los proximos de cada iglesia y los del grupo.
       ====================================================================== */

    /* Los de hoy en adelante, por fecha. Sin cartella, los de TODAS (la
       portada los junta). Sin red, una lista vacia: la seccion no sale. */
    leerEventi: function (cartella) {
      var desde = hoy();
      if (conBase) {
        /* Sigue saliendo mientras no haya terminado: hasta su ultimo dia. Si
           la base todavia no tiene la columna `fine` (falta pegar el SQL), se
           piden como antes: mejor sin el «hasta» que sin eventos. */
        var filtro = (cartella ? '&cartella=eq.' + encodeURIComponent(cartella) : '') + '&order=giorno.asc,ora.asc&limit=60';
        var campos = 'id,cartella,titolo,titolo_es,titolo_en,giorno,ora,luogo,testo,testo_es,testo_en,foto,link';
        return rest('evento?select=' + campos + ',fine&or=(giorno.gte.' + desde + ',fine.gte.' + desde + ')' + filtro, {}, false)
          .catch(function () { return rest('evento?select=' + campos + '&giorno=gte.' + desde + filtro, {}, false); })
          .then(function (f) { return f || []; }).catch(function () { return []; });
      }
      return Promise.resolve(eventiDemo().filter(function (e) {
        return (e.fine || e.giorno) >= desde && (!cartella || e.cartella === cartella);
      }).sort(function (a, b) { return (a.giorno + a.ora) < (b.giorno + b.ora) ? -1 : 1; }));
    },

    /* Todos los de una carpeta, pasados incluidos: para el panel. */
    tuttiEventi: function (cartella) {
      if (conBase) {
        return rest('evento?select=*&cartella=eq.' + encodeURIComponent(cartella)
          + '&order=giorno.asc,ora.asc', {}, true).then(function (f) { return f || []; });
      }
      return Promise.resolve(eventiDemo().filter(function (e) { return e.cartella === cartella; })
        .sort(function (a, b) { return (a.giorno + a.ora) < (b.giorno + b.ora) ? -1 : 1; }));
    },

    /* Crear (sin id) o cambiar (con id). La imagen ya viene subida: su
       direccion va en datos.foto. */
    guardaEvento: function (cartella, datos) {
      var fila = aEvento(datos);
      if (!fila.titolo || !/^\d{4}-\d{2}-\d{2}$/.test(fila.giorno)) {
        return Promise.reject(new Error('Servono il titolo e la data.'));
      }
      if (!conBase) {
        var todos = eventiDemo();
        if (datos.id) todos.forEach(function (e) { if (e.id === datos.id) Object.assign(e, fila); });
        else { fila.id = 'e' + Date.now(); fila.cartella = cartella; todos.push(fila); }
        eventiDemo(todos);
        return Promise.resolve(fila);
      }
      if (!datos.id) fila.cartella = cartella;
      function enviar(f) {
        if (datos.id) {
          return rest('evento?id=eq.' + encodeURIComponent(datos.id), {
            method: 'PATCH', headers: { 'Prefer': 'return=representation' }, body: JSON.stringify(f)
          }, true).then(function (r) { if (!r || !r.length) throw new Error('non è un evento tuo'); return r[0]; });
        }
        return rest('evento', {
          method: 'POST', headers: { 'Prefer': 'return=representation' }, body: JSON.stringify(f)
        }, true).then(function (r) { return r && r[0]; });
      }
      /* Si la base todavia no tiene la columna `fine` (falta el SQL), se
         guarda sin el «hasta», en vez de no guardar nada. */
      return enviar(fila).catch(function (e) {
        if (!/'fine'/.test(e.message || '')) throw e;
        var sin = Object.assign({}, fila); delete sin.fine;
        return enviar(sin);
      });
    },

    togliEvento: function (ev) {
      var self = this;
      if (!conBase) {
        eventiDemo(eventiDemo().filter(function (e) { return e.id !== ev.id; }));
        return Promise.resolve();
      }
      return rest('evento?id=eq.' + encodeURIComponent(ev.id), {
        method: 'DELETE', headers: { 'Prefer': 'return=representation' }
      }, true).then(function (f) {
        if (!f || !f.length) throw new Error('non è un evento tuo');
        return self.borrarImagen(ev.foto);
      });
    },

    /* Los que ya pasaron (de ayer para atras) se borran solos, con su
       imagen: asi el tope de 20 nunca se llena de eventos viejos. */
    pulisciEventi: function (cartella) {
      var self = this, h = hoy();
      return self.tuttiEventi(cartella).then(function (lista) {
        var viejos = (lista || []).filter(function (e) { return (e.fine || e.giorno) < h; });
        return Promise.all(viejos.map(function (e) { return self.togliEvento(e).catch(function () {}); }))
          .then(function () { return (lista || []).filter(function (e) { return (e.fine || e.giorno) >= h; }); });
      });
    },

    /* ======================================================================
       LAS TRADUCCIONES AUTOMATICAS — lo que dejan vacio en espanol o en
       ingles. Las hace la funcion `traduci` del servidor (DeepL) y las
       guarda: aqui solo se piden. Devuelve {texto italiano: traduccion}.
       Sin funcion, sin red o sin llave de DeepL: {} y la web ensena el
       italiano, que es mejor que un hueco.
       ====================================================================== */
    traduzioni: function (lingua) {
      if (!conBase || (lingua !== 'es' && lingua !== 'en')) return Promise.resolve({});
      return fetch(SUPABASE.url + '/functions/v1/traduci?lingua=' + lingua, {
        headers: { 'apikey': SUPABASE.key, 'Authorization': 'Bearer ' + SUPABASE.key }
      }).then(function (r) { return r.ok ? r.json() : null; })
        .then(function (d) { return (d && d.testi && typeof d.testi === 'object') ? d.testi : {}; })
        .catch(function () { return {}; });
    },

    /* ======================================================================
       EL GIORNALINO — los numeros (PDF + portada) y la suscripcion por email.
       Los numeros los lee cualquiera; los sube y los manda el general. La
       suscripcion pasa por la funcion `giornalino` del servidor: la web no
       ve nunca la lista de emails.
       ====================================================================== */
    leerGiornalini: function () {
      if (conBase) {
        return rest('giornalino?select=*&order=data.desc,creato.desc&limit=36', {}, false)
          .then(function (f) { return f || []; }).catch(function () { return []; });
      }
      try { return Promise.resolve(JSON.parse(localStorage.getItem('gcf_giornalino') || '[]') || []); }
      catch (e) { return Promise.resolve([]); }
    },

    /* Sube el PDF o su portada al almacen `giornalino` y devuelve su direccion. */
    subirGiornalino: function (blob, nombre) {
      if (!conBase) {
        return new Promise(function (ok, mal) {
          var fr = new FileReader(); fr.onload = function () { ok(fr.result); }; fr.onerror = function () { mal(fr.error); };
          fr.readAsDataURL(blob);
        });
      }
      var s = sesion();
      if (!viva(s)) return Promise.reject(new Error('Sessione scaduta.'));
      var ruta = nombre + '-' + Date.now() + (blob.type === 'application/pdf' ? '.pdf' : '.jpg');
      return fetch(SUPABASE.url + '/storage/v1/object/giornalino/' + ruta, {
        method: 'POST',
        headers: { 'apikey': SUPABASE.key, 'Authorization': 'Bearer ' + s.access_token,
                   'Content-Type': blob.type, 'cache-control': '31536000' },
        body: blob
      }).then(function (r) {
        return r.text().then(function (t) {
          if (!r.ok) { var m = t; try { var j = JSON.parse(t); m = j.message || j.error || t; } catch (e) {} throw new Error(m || ('HTTP ' + r.status)); }
          return SUPABASE.url + '/storage/v1/object/public/giornalino/' + ruta;
        });
      });
    },

    guardaGiornalino: function (g) {
      var fila = { titolo: String(g.titolo || '').trim().slice(0, 120), data: g.data, pdf: g.pdf, copertina: g.copertina || '' };
      if (!conBase) {
        var l = []; try { l = JSON.parse(localStorage.getItem('gcf_giornalino') || '[]') || []; } catch (e) {}
        fila.id = 'g' + Date.now(); fila.inviato = null; l.unshift(fila);
        try { localStorage.setItem('gcf_giornalino', JSON.stringify(l)); } catch (e) {}
        return Promise.resolve(fila);
      }
      return rest('giornalino', { method: 'POST', headers: { 'Prefer': 'return=representation' }, body: JSON.stringify(fila) }, true)
        .then(function (f) { return f && f[0]; });
    },

    /* Quita un numero y sus dos archivos. */
    togliGiornalino: function (g) {
      if (!conBase) {
        var l = []; try { l = JSON.parse(localStorage.getItem('gcf_giornalino') || '[]') || []; } catch (e) {}
        try { localStorage.setItem('gcf_giornalino', JSON.stringify(l.filter(function (x) { return x.id !== g.id; }))); } catch (e) {}
        return Promise.resolve();
      }
      var s = sesion(), pre = SUPABASE.url + '/storage/v1/object/public/giornalino/';
      return rest('giornalino?id=eq.' + encodeURIComponent(g.id), { method: 'DELETE', headers: { 'Prefer': 'return=representation' } }, true)
        .then(function (f) {
          if (!f || !f.length) throw new Error('solo l\'amministratore generale');
          var archivos = [g.pdf, g.copertina].filter(function (u) { return u && u.indexOf(pre) === 0; })
            .map(function (u) { return u.slice(pre.length); });
          if (!archivos.length || !viva(s)) return;
          return fetch(SUPABASE.url + '/storage/v1/object/giornalino', {
            method: 'DELETE',
            headers: { 'apikey': SUPABASE.key, 'Authorization': 'Bearer ' + s.access_token, 'Content-Type': 'application/json' },
            body: JSON.stringify({ prefixes: archivos })
          }).catch(function () {});
        });
    },

    /* Llama a la funcion `giornalino`. Desde la web (apuntarse) con la clave
       publica; desde el panel (enviar) con la sesion del general. */
    funzioneGiornalino: function (datos, comoGeneral) {
      if (!conBase) return Promise.resolve({ stato: 'inviata', demo: true });
      var s = comoGeneral ? sesion() : null;
      return fetch(SUPABASE.url + '/functions/v1/' + (SUPABASE.funzioneGiornalino || 'giornalino'), {
        method: 'POST',
        headers: { 'apikey': SUPABASE.key, 'Content-Type': 'application/json',
                   'Authorization': 'Bearer ' + (s && viva(s) ? s.access_token : SUPABASE.key) },
        body: JSON.stringify(datos)
      }).then(function (r) {
        return r.text().then(function (t) {
          var d = {}; try { d = JSON.parse(t); } catch (e) {}
          if (!r.ok) { var e2 = new Error(d.errore || ('HTTP ' + r.status)); e2.codigo = d.errore; e2.status = r.status; throw e2; }
          return d;
        });
      });
    },

    /* Los suscritos, para el general (las reglas no se los dan a nadie mas). */
    /* LAS ESTADISTICAS. Una visita = alguien abre esta pagina; si recarga o
       vuelve en la misma pestana el mismo dia no cuenta otra vez (eso lo
       recuerda sessionStorage, que muere al cerrar la pestana: no es una
       cookie ni identifica a nadie). No cuentan los robots ni quien tiene el
       panel abierto en este navegador. Si algo falla, no pasa nada: la web
       sigue igual. */
    contaVisita: function (pagina) {
      if (!conBase) return;
      try {
        if (navigator.webdriver || /bot|crawl|spider|slurp|preview|lighthouse/i.test(navigator.userAgent)) return;
        if (viva(sesion())) return;
        var hoy = new Date().toISOString().slice(0, 10), k = 'gc_vis_' + pagina;
        if (sessionStorage.getItem(k) === hoy) return;
        sessionStorage.setItem(k, hoy);
      } catch (e) { return; }
      var ref = '', fonte = 'diretto';
      try { ref = document.referrer ? new URL(document.referrer).hostname.toLowerCase() : ''; } catch (e) {}
      var utm = '';
      try { utm = (new URLSearchParams(location.search).get('utm_source') || '').toLowerCase(); } catch (e) {}
      var de = utm || ref;
      if (/(^|\.)google\./.test(de) || de === 'google') fonte = 'google';
      else if (/facebook|(^|\.)fb\.|^fb$/.test(de)) fonte = 'facebook';
      else if (/instagram|^ig$/.test(de)) fonte = 'instagram';
      else if (ref && ref === location.hostname.toLowerCase()) fonte = 'interno';
      else if (de) fonte = 'altro';
      var disp = (window.matchMedia && matchMedia('(pointer:coarse)').matches) || /Mobi|Android/i.test(navigator.userAgent) ? 'mobile' : 'pc';
      var lingua = (window.LINGUA ? LINGUA() : document.documentElement.lang || 'it').slice(0, 2);
      try {
        fetch(SUPABASE.url + '/rest/v1/rpc/conta_visita', {
          method: 'POST', headers: cabeceras(false), keepalive: true,
          body: JSON.stringify({ p: pagina, f: fonte, d: disp, l: lingua })
        }).catch(function () {});
      } catch (e) {}
    },

    /* Los totales de visitas desde un dia (AAAA-MM-DD), ya sumados por la
       base. pagina = 'generale', el id de una iglesia, o null = todo lo que
       esta cuenta puede ver (el general, todo; una iglesia, lo suyo). */
    statistiche: function (desde, pagina) {
      if (!conBase) return Promise.resolve(null);
      return rest('rpc/statistiche', {
        method: 'POST', body: JSON.stringify({ desde: desde, p: pagina || null })
      }, true);
    },

    iscritti: function () {
      if (!conBase) return Promise.resolve([]);
      return rest('iscritto?select=email,lingua,confermato,creato&order=creato.desc', {}, true).then(function (f) { return f || []; });
    },
    togliIscritto: function (email) {
      return rest('iscritto?email=eq.' + encodeURIComponent(email), { method: 'DELETE' }, true);
    },

    /* Anular una invitacion que se quedo a medias. */
    annullaInvito: function (email) {
      if (!conBase) return Promise.resolve();
      return rest('invito?email=eq.' + encodeURIComponent(String(email).toLowerCase()),
        { method: 'DELETE' }, true);
    },

    /* Quitar o devolver un acceso. No se borra la cuenta: se apaga. Asi, si
       vuelve, se le enciende y sigue con su misma contrasena. */
    cambiaAccesso: function (utente, attivo) {
      if (!conBase) return Promise.reject(new Error('Serve la banca dati.'));
      return rest('profilo?utente=eq.' + encodeURIComponent(utente), {
        method: 'PATCH',
        headers: { 'Prefer': 'return=minimal' },
        body: JSON.stringify({ attivo: !!attivo })
      }, true);
    },

    /* Cada uno cambia SU contrasena. La del general la eligen juntos el dia
       que se crea, pero luego cada responsable debe poder poner la suya. */
    cambiaPassword: function (nueva) {
      if (!conBase) return Promise.reject(new Error('Serve la banca dati.'));
      var s = sesion();
      if (!viva(s)) return Promise.reject(new Error('Sessione scaduta.'));
      return fetch(SUPABASE.url + '/auth/v1/user', {
        method: 'PUT',
        headers: {
          'apikey': SUPABASE.key, 'Content-Type': 'application/json',
          'Authorization': 'Bearer ' + s.access_token
        },
        body: JSON.stringify({ password: nueva })
      }).then(function (r) {
        return r.text().then(function (t) {
          var d = {}; try { d = JSON.parse(t); } catch (e) {}
          if (!r.ok) throw new Error(d.msg || d.error_description || d.message || ('HTTP ' + r.status));
          return d;
        });
      });
    },

    /* Para el boton de "volver a como estaba": deja la lista vacia y la web
       publica vuelve a las sedes escritas en sedi.js. */
    vaciar: function () {
      if (conBase) {
        /* PostgREST no borra sin filtro, a proposito, para que nadie vacie una
           tabla por error. Este filtro lo cumplen todas las filas. */
        return rest('sede?id=neq.__ninguna__', { method: 'DELETE' }, true);
      }
      return conTienda('readwrite', function (t) { return t.clear(); });
    }
  };
})();
