// Solo copia online: i dati sono in dati-dashboard/dati.enc.json, cifrati (AES-256-CBC + HMAC-SHA256,
// chiave derivata dalla password con PBKDF2-SHA256). Senza password non sono leggibili.
(function () {
  'use strict';
  var form = document.getElementById('blocco'), campo = document.getElementById('blocco-pw'), msg = document.getElementById('blocco-msg');
  var bottone = form.querySelector('button');
  var VERSIONE = ((document.currentScript && document.currentScript.src) || '').split('?')[1] || '';
  var MEMO = 'ec-chiave';
  var pacchetto = null;

  function daB64(s) { var b = atob(s), a = new Uint8Array(b.length); for (var i = 0; i < b.length; i++) a[i] = b.charCodeAt(i); return a; }
  function inB64(a) { var s = ''; for (var i = 0; i < a.length; i++) s += String.fromCharCode(a[i]); return btoa(s); }

  function scarica() {
    if (pacchetto) return Promise.resolve(pacchetto);
    return fetch('dati-dashboard/dati.enc.json?' + Date.now(), { cache: 'no-store' })
      .then(function (r) { if (!r.ok) throw new Error('rete'); return r.json(); })
      .then(function (p) { pacchetto = p; return p; });
  }
  function deriva(pw, p) {
    return crypto.subtle.importKey('raw', new TextEncoder().encode(pw), 'PBKDF2', false, ['deriveBits'])
      .then(function (k) { return crypto.subtle.deriveBits({ name: 'PBKDF2', salt: daB64(p.salt), iterations: p.iter, hash: 'SHA-256' }, k, 512); })
      .then(function (bits) { return new Uint8Array(bits); });
  }
  function apri(chiavi, p) {
    var iv = daB64(p.iv), ct = daB64(p.dati), mac = daB64(p.mac);
    var unito = new Uint8Array(iv.length + ct.length); unito.set(iv); unito.set(ct, iv.length);
    return crypto.subtle.importKey('raw', chiavi.slice(32, 64), { name: 'HMAC', hash: 'SHA-256' }, false, ['verify'])
      .then(function (k) { return crypto.subtle.verify('HMAC', k, mac, unito); })
      .then(function (ok) { if (!ok) throw new Error('password'); return crypto.subtle.importKey('raw', chiavi.slice(0, 32), { name: 'AES-CBC' }, false, ['decrypt']); })
      .then(function (k) { return crypto.subtle.decrypt({ name: 'AES-CBC', iv: iv }, k, ct); })
      .then(function (buf) { return new TextDecoder().decode(buf); });
  }
  function avvia(js) {
    var d = document.createElement('script'); d.text = js; document.head.appendChild(d);
    form.hidden = true; document.body.classList.remove('bloccata');
    var a = document.createElement('script'); a.src = 'assets/app.js' + (VERSIONE ? '?' + VERSIONE : ''); document.body.appendChild(a);
  }
  function ricorda(p, chiavi) { try { sessionStorage.setItem(MEMO, JSON.stringify({ salt: p.salt, k: inB64(chiavi) })); } catch (e) { } }
  function mostraForm(testo) { form.hidden = false; bottone.disabled = false; msg.textContent = testo || ''; campo.focus(); }

  form.addEventListener('submit', function (ev) {
    ev.preventDefault();
    bottone.disabled = true; msg.textContent = 'Verifica in corso…';
    var p, chiavi;
    scarica().then(function (x) { p = x; return deriva(campo.value, p); })
      .then(function (k) { chiavi = k; return apri(chiavi, p); })
      .then(function (js) { ricorda(p, chiavi); campo.value = ''; avvia(js); })
      .catch(function (e) { mostraForm(e && e.message === 'password' ? 'Password errata.' : 'Impossibile caricare i dati. Riprova.'); });
  });

  if (!(window.crypto && crypto.subtle)) { mostraForm('Questo browser non permette di aprire la pagina protetta.'); bottone.disabled = true; return; }
  // Stessa scheda già sbloccata (es. dopo un aggiornamento della pagina): non richiede di nuovo la password.
  var memo = null;
  try { memo = JSON.parse(sessionStorage.getItem(MEMO) || 'null'); } catch (e) { }
  if (!memo) { mostraForm(); return; }
  scarica().then(function (p) {
    if (p.salt !== memo.salt) throw new Error('scaduta');
    return apri(daB64(memo.k), p);
  }).then(avvia).catch(function () { try { sessionStorage.removeItem(MEMO); } catch (e) { } mostraForm(); });
})();
