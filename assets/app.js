(function () {
  'use strict';
  var NON_IND = 'Non indicato';
  var CATEGORIE = ['FV', 'FV balcone', 'Clima', 'Caldaia', 'Batteria', 'Generico'];
  var COLORE = '#b8f53c';
  var COLORE_ND = '#52525b';
  var MAX_VOCI = 12;      // voci mostrate nei grafici per categoria
  var CHIP_VISIBILI = 8;  // pulsanti mostrati prima di «Mostra tutti»
  var PAGINE = {};        // pagine collegate ai dati
  var AGGIORNAMENTI = {}; // id pagina -> data/ora dell'ultimo aggiornamento dei suoi dati
  var paginaAttiva = 'sintesi'; // scheda di apertura

  function $(id) { return document.getElementById(id); }

  /* ---------- Filtri condivisi tra le schede ----------
     Periodo, prodotto (categoria), ufficio (gruppo) e regione vivono in un solo stato: cambiando scheda restano.
     Gli insiemi in sel non si riassegnano mai (le schede tengono il riferimento): si svuotano con clear(). */
  var FSTATO = { preset: 'tutto', da: '', a: '', sel: { categoria: new Set(), gruppo: new Set(), regione: new Set() } };
  var FILTRI_NOMI = { periodo: 'Periodo', categoria: 'Prodotto', gruppo: 'Ufficio', regione: 'Regione' };
  var PRESET_NOMI = { '7g': 'Ultimi 7 giorni', '30g': 'Ultimi 30 giorni', mese: 'Questo mese', mesescorso: 'Mese scorso' };
  function firmaFiltri() {
    return JSON.stringify([FSTATO.preset, FSTATO.da, FSTATO.a].concat(['categoria', 'gruppo', 'regione'].map(function (k) { return Array.from(FSTATO.sel[k]).sort(); })));
  }
  firmaFiltri.vuota = JSON.stringify(['tutto', '', '', [], [], []]);
  function azzeraFiltri() {
    FSTATO.preset = 'tutto'; FSTATO.da = ''; FSTATO.a = '';
    Object.keys(FSTATO.sel).forEach(function (k) { FSTATO.sel[k].clear(); });
  }
  // Per ogni scheda e ogni filtro: il campo dei dati che la scheda usa, oppure null + il motivo per cui il filtro non vale lì.
  // Un filtro con campo null non si applica mai ai dati della scheda: se è attivo la scheda lo mostra spento (vedi mostraNonApplicati).
  var MOTIVO_DA_COLLEGARE = 'la scheda non legge ancora questo filtro';
  function nonAppl(motivo) { return { campo: null, motivo: motivo }; }
  var FILTRI_PER_SCHEDA = {
    // Sintesi: tutti e quattro i filtri valgono almeno su lead, firmati e consolidati; sulle tappe incassato e margine ufficio e regione
    // mancano nel file e il periodo vale per mese di fattura: la scheda lo dice dentro ogni pannello (vedi creaSintesi).
    sintesi: { periodo: { campo: 'data' }, categoria: { campo: 'categoria' }, gruppo: { campo: 'gruppo' }, regione: { campo: 'regione' } },
    lead: { periodo: { campo: 'data' }, categoria: { campo: 'categoria' }, gruppo: { campo: 'gruppo' }, regione: { campo: 'regione' } },
    firmati: { periodo: { campo: 'dataFirma' }, categoria: { campo: 'categoria' }, gruppo: { campo: 'gruppo' }, regione: { campo: 'regione' } },
    consolidati: { periodo: { campo: 'data' }, categoria: { campo: 'categoria' }, gruppo: { campo: 'gruppo' }, regione: { campo: 'regione' } },
    pagamenti: {
      periodo: { campo: 'mese' }, categoria: { campo: 'categoria' }, // periodo condiviso = mesi di fattura toccati dalle date
      gruppo: nonAppl("il file degli incassi non indica l'ufficio"), regione: nonAppl('il file degli incassi non indica la regione')
    },
    // KPI: lead (data del lead) e contratti firmati (data di firma) hanno tutti e quattro i campi; la quota media del gettone resta su tutti gli ordini.
    kpi: { periodo: { campo: 'data' }, categoria: { campo: 'categoria' }, gruppo: { campo: 'gruppo' }, regione: { campo: 'regione' } }
  };
  function testoFiltro(k) {
    if (k !== 'periodo') return Array.from(FSTATO.sel[k]).join(', ');
    if (FSTATO.preset !== 'tutto' && FSTATO.preset !== 'personalizzato') return PRESET_NOMI[FSTATO.preset] || FSTATO.preset;
    return (FSTATO.da ? 'dal ' + formatData(FSTATO.da) : '') + (FSTATO.a ? ' al ' + formatData(FSTATO.a) : '');
  }
  // Filtri attivi che la scheda non può applicare: chip spenti accanto alla barra, con il motivo; mai come filtro funzionante.
  function mostraNonApplicati(id) {
    var el = $('pag-' + id), reg = FILTRI_PER_SCHEDA[id];
    if (!el || !reg) return;
    var box = el.querySelector('.filtri-spenti');
    if (!box) {
      box = document.createElement('div'); box.className = 'filtri-spenti'; box.setAttribute('aria-live', 'polite');
      var barra = el.querySelector('.filtri-barra'), h1 = el.querySelector('h1');
      if (barra) barra.parentNode.insertBefore(box, barra.nextSibling); else if (h1) h1.parentNode.insertBefore(box, h1.nextSibling); else el.appendChild(box);
    }
    box.textContent = '';
    Object.keys(FILTRI_NOMI).forEach(function (k) {
      var t = testoFiltro(k);
      if (!t || reg[k].campo) return;
      var s = document.createElement('span'); s.className = 'filtri-tag spento';
      var n = document.createElement('b'); n.textContent = FILTRI_NOMI[k];
      s.appendChild(n); s.appendChild(document.createTextNode(' ' + t + ' · non applicato a questa scheda: ' + reg[k].motivo));
      box.appendChild(s);
    });
  }

  /* ---------- Scheda e filtri nel link ----------
     Formato (nel frammento, quindi vale anche da file://): #<scheda>?periodo=<preset>&da=<aaaa-mm-gg>&a=<aaaa-mm-gg>&prodotto=<v>&ufficio=<v>&regione=<v>
     I valori multipli ripetono il parametro. Si scrive con replaceState (nessun ricaricamento, nessuna voce in più nella cronologia). */
  var LINK_CAMPI = { prodotto: 'categoria', ufficio: 'gruppo', regione: 'regione' };
  var PRESET_OK = /^(tutto|7g|30g|mese|mesescorso|personalizzato|\d{4})$/, DATA_OK = /^\d{4}-\d\d-\d\d$/;
  function scriviLink() {
    var p = new URLSearchParams();
    if (FSTATO.preset !== 'tutto') p.set('periodo', FSTATO.preset);
    if (FSTATO.da) p.set('da', FSTATO.da);
    if (FSTATO.a) p.set('a', FSTATO.a);
    Object.keys(LINK_CAMPI).forEach(function (n) { Array.from(FSTATO.sel[LINK_CAMPI[n]]).sort().forEach(function (v) { p.append(n, v); }); });
    var s = p.toString(), h = '#' + paginaAttiva + (s ? '?' + s : '');
    if (location.hash !== h) history.replaceState(null, '', h);
  }
  function leggiLink() {
    var h = location.hash.slice(1), i = h.indexOf('?');
    return { scheda: i < 0 ? h : h.slice(0, i), p: new URLSearchParams(i < 0 ? '' : h.slice(i + 1)) };
  }
  // Porta i parametri del link nello stato condiviso; ciò che non è valido si scarta e si segnala in #avviso.
  function applicaLink(p) {
    var scarti = [], per = p.get('periodo'), da = p.get('da'), a = p.get('a');
    azzeraFiltri();
    if (per) { if (PRESET_OK.test(per)) FSTATO.preset = per; else scarti.push('Periodo «' + per + '»'); }
    if (da) { if (DATA_OK.test(da)) FSTATO.da = da; else scarti.push('Dal «' + da + '»'); }
    if (a) { if (DATA_OK.test(a)) FSTATO.a = a; else scarti.push('Al «' + a + '»'); }
    if (FSTATO.preset === 'tutto' && (FSTATO.da || FSTATO.a)) FSTATO.preset = 'personalizzato';
    if (!FSTATO.da && !FSTATO.a && FSTATO.preset !== 'tutto' && FSTATO.preset !== 'personalizzato') { var ip = intervalloPreset(FSTATO.preset); FSTATO.da = ip[0]; FSTATO.a = ip[1]; } // link con solo il nome del periodo: le date si ricavano come al clic sul tasto
    Object.keys(LINK_CAMPI).forEach(function (n) {
      p.getAll(n).forEach(function (v) {
        if (n === 'prodotto' && CATEGORIE.indexOf(v) < 0) scarti.push('Prodotto «' + v + '»'); else FSTATO.sel[LINK_CAMPI[n]].add(v);
      });
    });
    segnalaScarti(scarti);
  }
  function segnalaScarti(scarti) {
    if (scarti.length) errore('Il link conteneva filtri non più presenti nei dati, ignorati: ' + scarti.join(', ') + '.');
  }
  // Uffici, regioni e anni si controllano quando i dati sono arrivati: un valore sparito dai file viene tolto.
  function validaLink() {
    var fonti = [KPI.lead, KPI.vendite].filter(Boolean).map(function (d) { return d.righe; }), scarti = [];
    if (!fonti.length) return;
    ['gruppo', 'regione'].forEach(function (k) {
      var ok = new Set();
      fonti.forEach(function (rr) { rr.forEach(function (r) { ok.add(r[k]); }); });
      Array.from(FSTATO.sel[k]).forEach(function (v) { if (!ok.has(v)) { FSTATO.sel[k].delete(v); scarti.push(FILTRI_NOMI[k] + ' «' + v + '»'); } });
    });
    if (/^\d{4}$/.test(FSTATO.preset) && !fonti.some(function (rr) { return rr.some(function (r) { return r.data && r.data.slice(0, 4) === FSTATO.preset; }); })) {
      scarti.push('Periodo «' + FSTATO.preset + '»'); FSTATO.preset = 'tutto'; FSTATO.da = ''; FSTATO.a = '';
    }
    segnalaScarti(scarti);
    if (scarti.length && PAGINE[paginaAttiva]) PAGINE[paginaAttiva].mostrata();
    scriviLink();
  }
  // Ogni clic o modifica può aver cambiato un filtro: il link si riallinea dopo che i gestori hanno agito.
  ['click', 'change', 'input'].forEach(function (ev) { document.addEventListener(ev, function () { setTimeout(scriviLink, 50); }); });

  // Livello degli effetti: su dispositivi lenti o con risparmio dati si spengono aloni e sfocature (classe su <html>, vedi style.css).
  (function () {
    var mq = function (q) { return !!(window.matchMedia && window.matchMedia(q).matches); };
    var c = navigator.connection || {};
    var lento = (navigator.hardwareConcurrency && navigator.hardwareConcurrency <= 4) || (navigator.deviceMemory && navigator.deviceMemory <= 4) ||
      mq('(prefers-reduced-data: reduce)') || mq('(prefers-reduced-transparency: reduce)') || c.saveData === true;
    if (lento) document.documentElement.classList.add('effetti-leggeri');
  })();

  // Numeri: SEMPRE con il punto delle migliaia (anche a 4 cifre) e la virgola decimale.
  function fmt(n, decimali) {
    var s = Number(n).toFixed(decimali || 0).split('.');
    s[0] = s[0].replace(/\B(?=(\d{3})+(?!\d))/g, '.');
    return s.join(',');
  }
  function euro(n) { return fmt(n, 2) + ' €'; }
  function perc(n, tot) { return tot ? fmt(n * 100 / tot, 1) + '%' : '–'; }

  function formatData(iso) { var p = iso.split('-'); return p[2] + '/' + p[1] + '/' + p[0]; }
  function formatDataOra(s) {
    var d = new Date(s);
    if (isNaN(d)) return s;
    return d.toLocaleDateString('it-IT', { day: '2-digit', month: 'long', year: 'numeric' }) +
      ' alle ' + d.toLocaleTimeString('it-IT', { hour: '2-digit', minute: '2-digit' });
  }
  function due(n) { return (n < 10 ? '0' : '') + n; }
  function isoLocale(d) { return d.getFullYear() + '-' + due(d.getMonth() + 1) + '-' + due(d.getDate()); }
  function addGiorni(iso, n) {
    var d = new Date(iso + 'T00:00:00Z');
    d.setUTCDate(d.getUTCDate() + n);
    return d.toISOString().slice(0, 10);
  }

  // Prodotto → categoria. Nei nomi composti (x + y, x/y, x e y, x con y) vale il primo prodotto.
  function categoriaProdotto(p) {
    var s = String(p || '').toUpperCase().replace(/\s+/g, ' ').trim();
    var primo = s.split(/\s*(?:\+|\/|,|;|&| E | CON )\s*/)[0].trim();
    if (/^FOTOV/.test(primo)) return /BALCONE/.test(primo) ? 'FV balcone' : 'FV';
    if (/BALCONE/.test(primo)) return 'FV balcone'; // es. «DA BALCONE» scritto senza «fotovoltaico»
    if (/^(CLIMA|CONDIZIONATOR)/.test(primo)) return 'Clima';
    if (/^CALDAI/.test(primo)) return 'Caldaia';
    if (/^(BATTERI|ACCUMUL)/.test(primo)) return 'Batteria';
    return 'Generico';
  }

  // Raggruppa per campo: numero di righe (n) e importo (eur). Ordina per la misura scelta, «Non indicato» in fondo.
  function aggrega(righe, campo, misura) {
    var m = new Map();
    righe.forEach(function (r) {
      var v = m.get(r[campo]);
      if (!v) { v = { chiave: r[campo], n: 0, eur: 0 }; m.set(r[campo], v); }
      v.n++; v.eur += r.importo || 0;
    });
    return Array.from(m.values()).sort(function (a, b) {
      if (a.chiave === NON_IND) return 1;
      if (b.chiave === NON_IND) return -1;
      return b[misura] - a[misura] || b.n - a.n || a.chiave.localeCompare(b.chiave, 'it');
    });
  }
  function leader(dati) {
    for (var i = 0; i < dati.length; i++) if (dati[i].chiave !== NON_IND) return dati[i];
    return null;
  }

  // Nome di regione senza accenti, spazi e trattini: serve ad abbinare i dati alle sagome della cartina.
  function normReg(s) { return String(s || '').normalize('NFD').replace(/[̀-ͯ]/g, '').toUpperCase().replace(/[^A-Z]/g, ''); }

  // Confronto con il periodo precedente. tipo: 'rel' = variazione %, 'pp' = punti percentuali, 'relinv' = % dove scendere è meglio.
  function variazione(cur, prev, tipo) {
    if (cur == null || prev == null || isNaN(cur) || isNaN(prev)) return null;
    var d;
    if (tipo === 'pp') d = cur - prev;
    else { if (!prev) return null; d = (cur - prev) * 100 / prev; }
    var unita = tipo === 'pp' ? ' punti' : '%';
    if (Math.abs(d) < 0.05) return { testo: '= invariato', classe: 'pari' };
    var su = d > 0, bene = tipo === 'relinv' ? !su : su;
    return { testo: (su ? '▲ +' : '▼ −') + fmt(Math.abs(d), 1) + unita, classe: bene ? 'su' : 'giu' };
  }
  function aggiungiDelta(div, v, extra) {
    var s = document.createElement('dd');
    s.className = 'sotto delta ' + v.classe; s.textContent = v.testo + (extra || '');
    div.appendChild(s);
  }
  // Sposta una data di n mesi; l'ultimo giorno del mese resta l'ultimo giorno del mese.
  function spostaMese(iso, n) {
    var p = iso.split('-'), y = +p[0], m = +p[1] - 1, g = +p[2];
    var ultimo = new Date(y, m + 1, 0).getDate() === g, fine = new Date(y, m + n + 1, 0).getDate();
    return isoLocale(new Date(y, m + n, ultimo ? fine : Math.min(g, fine)));
  }
  // Periodo di confronto: mese o anno precedente per i pulsanti mese/anno, altrimenti lo stesso numero di giorni subito prima.
  function periodoPrecedente(da, a, preset) {
    if (!da || !a) return null;
    var oggi = isoLocale(new Date()), fine = a > oggi ? oggi : a;
    if (fine < da) return null;
    if (preset === 'mesescorso') return { da: spostaMese(da, -1), a: spostaMese(fine, -1), nome: 'sul mese precedente' };
    if (preset === 'mese') return { da: spostaMese(da, -1), a: spostaMese(fine, -1), nome: 'sullo stesso periodo del mese precedente' };
    if (/^\d{4}$/.test(preset)) return { da: spostaMese(da, -12), a: spostaMese(fine, -12), nome: "sullo stesso periodo dell'anno precedente" };
    var n = Math.round((new Date(fine + 'T00:00:00Z') - new Date(da + 'T00:00:00Z')) / 86400000) + 1;
    return { da: addGiorni(da, -n), a: addGiorni(da, -1), nome: n === 1 ? 'sul giorno precedente' : 'sui ' + fmt(n) + ' giorni precedenti' };
  }

  if (window.Chart) {
    Chart.defaults.color = '#7d8a90';
    Chart.defaults.borderColor = 'rgba(255, 255, 255, .07)';
    Chart.defaults.font.family = '"Segoe UI Variable", "Segoe UI", system-ui, sans-serif';
  }
  var MOTO_RIDOTTO = !!(window.matchMedia && window.matchMedia('(prefers-reduced-motion: reduce)').matches);
  var baseOpt = { responsive: true, maintainAspectRatio: false, animation: MOTO_RIDOTTO ? false : { duration: 650, easing: 'easeOutQuart' } };

  // Leggera profondità dei grafici: sfumatura sulle barre e ombra morbida sotto.
  var SFUM = { '#b8f53c': ['#6c9619', '#d9ff80'], '#52525b': ['#34343b', '#787883'], '#fb923c': ['#ad5510', '#ffbd80'] };
  function sfum(base, orizz) {
    return function (c) {
      var a = c.chart.chartArea, s = SFUM[base];
      if (!a || !s) return base;
      var g = orizz ? c.chart.ctx.createLinearGradient(a.left, 0, a.right, 0) : c.chart.ctx.createLinearGradient(0, a.bottom, 0, a.top);
      g.addColorStop(0, s[0]); g.addColorStop(1, s[1]);
      return g;
    };
  }
  if (window.Chart) {
    Chart.register({
      id: 'profondita',
      beforeDatasetDraw: function (chart) {
        var x = chart.ctx; x.save();
        x.shadowColor = 'rgba(0, 0, 0, .6)'; x.shadowBlur = 7; x.shadowOffsetX = 2; x.shadowOffsetY = 3;
      },
      afterDatasetDraw: function (chart) { chart.ctx.restore(); }
    });
  }

  // Linea luminosa dell'andamento: bagliore dietro la linea (raggio da --alone-linea, 0 con effetti-leggeri) e area sfumata sotto.
  function raggioLinea() {
    var v = parseFloat(getComputedStyle(document.documentElement).getPropertyValue('--alone-linea'));
    return isNaN(v) ? 14 : v;
  }
  var LINEA_LUMINOSA = {
    id: 'lineaLuminosa',
    beforeDatasetDraw: function (chart) {
      var r = raggioLinea(); chart.ctx.save();
      if (r > 0) { chart.ctx.shadowColor = 'rgba(184, 245, 60, .85)'; chart.ctx.shadowBlur = r; }
    },
    afterDatasetDraw: function (chart) { chart.ctx.restore(); }
  };
  function areaLinea(c) {
    var a = c.chart.chartArea;
    if (!a) return 'rgba(184, 245, 60, .15)';
    var g = c.chart.ctx.createLinearGradient(0, a.top, 0, a.bottom);
    g.addColorStop(0, 'rgba(184, 245, 60, .32)'); g.addColorStop(1, 'rgba(184, 245, 60, 0)');
    return g;
  }

  // Numeri del totale complessivo: la prima volta che entrano nello schermo partono da zero e scorrono fino al valore.
  // Una volta per pagina a ogni apertura; al cambio filtro il valore si aggiorna subito (ferma()).
  var RE_NUM = /\d{1,3}(?:\.\d{3})+(?:,\d+)?|\d+(?:,\d+)?/;

  // Totale a cifre separate (contatore a scorrimento): ogni cifra sta in una casella con un nastro 0-9 che sale fino alla cifra.
  // Il testo già formattato da fmt() entra com'è (punti delle migliaia compresi). Senza scorrimento con «riduci movimento» o
  // .effetti-leggeri: lo decide lo stile (transition: none), qui il valore è sempre scritto subito.
  function cifreApplica(el) {
    var cifre = (el.dataset.valore || '').replace(/\D/g, '').split('');
    Array.prototype.forEach.call(el.querySelectorAll('.nastro'), function (n, i) { n.style.setProperty('--d', cifre[i] || 0); });
  }
  function cifreScrivi(el, testo) {
    el.dataset.valore = testo;
    el.setAttribute('aria-label', testo); el.setAttribute('role', 'text');
    var sig = testo.replace(/\d/g, '0');
    if (el.dataset.firma === sig) { cifreApplica(el); return; }
    // numero di cifre cambiato (o prima scrittura): si ricostruiscono le caselle, partendo da 0 e scorrendo al valore
    el.dataset.firma = sig; el.setAttribute('data-cifre', ''); el.textContent = '';
    var k = 0;
    testo.split('').forEach(function (c) {
      var s = document.createElement('span'); s.setAttribute('aria-hidden', 'true');
      if (/\d/.test(c)) {
        s.className = 'cifra';
        var n = document.createElement('span'); n.className = 'nastro'; n.style.setProperty('--i', k++); n.style.setProperty('--d', 0);
        for (var d = 0; d < 10; d++) { var g = document.createElement('span'); g.textContent = d; n.appendChild(g); }
        s.appendChild(n);
      } else { s.className = 'sep'; s.textContent = c; }
      el.appendChild(s);
    });
    void el.offsetWidth; // il nastro parte da 0 già disegnato: così lo scorrimento si vede
    cifreApplica(el);
  }
  // Prima entrata nello schermo: le cifre tornano a 0 senza scorrere e salgono al valore.
  // Salgono quando il pannello ha finito di comparire: partendo subito scorrerebbero mentre è ancora trasparente e non si vedrebbero.
  // Dove le cifre non scorrono («riduci movimento», .effetti-leggeri) il valore è scritto subito, senza mostrare gli zeri.
  function cifreDaZero(el) {
    if (el.__daZero || !el.dataset.valore) return;
    el.__daZero = true;
    var nastri = el.querySelectorAll('.nastro');
    if (!nastri.length || !(parseFloat(getComputedStyle(nastri[0]).transitionDuration) > 0)) { cifreApplica(el); return; }
    el.classList.add('ferme');
    Array.prototype.forEach.call(nastri, function (n) { n.style.setProperty('--d', 0); });
    void el.offsetWidth;
    el.classList.remove('ferme');
    dopoIngresso(el, function () { cifreApplica(el); });
  }
  // Chiama fai() quando le animazioni di ingresso dell'elemento e dei pannelli che lo contengono sono finite (subito se non ce ne sono).
  function dopoIngresso(el, fai) {
    var attese = [];
    for (var x = el; x && x.nodeType === 1 && x.getAnimations; x = x.parentElement) {
      x.getAnimations().forEach(function (a) {
        var t = a.effect && a.effect.getComputedTiming ? a.effect.getComputedTiming() : null;
        if (a.animationName && a.playState !== 'finished' && a.finished && (!t || t.iterations !== Infinity)) attese.push(a.finished);
      });
    }
    if (!attese.length || !window.Promise) { fai(); return; }
    var fatto = false, una = function () { if (!fatto) { fatto = true; fai(); } };
    Promise.all(attese).then(una, una);
    setTimeout(una, 1500); // rete di sicurezza: le cifre non restano mai a zero
  }

  function contatore(sezione) {
    var fatto = false, gen = 0;
    function avvia() {
      fatto = true;
      var mio = ++gen, voci = [];
      Array.prototype.forEach.call(sezione.querySelectorAll('[data-cifre]'), cifreDaZero);
      Array.prototype.forEach.call(sezione.querySelectorAll('.numero-grande:not([data-cifre]), .importo-totale, .kpi dd:not(.sotto)'), function (el) {
        var t = el.textContent, m = RE_NUM.exec(t);
        if (!m) return;
        var val = parseFloat(m[0].replace(/\./g, '').replace(',', '.'));
        if (!val) return;
        voci.push({ el: el, pre: t.slice(0, m.index), post: t.slice(m.index + m[0].length), val: val, dec: m[0].indexOf(',') >= 0 ? m[0].split(',')[1].length : 0, fin: t });
      });
      var t0 = null, durata = 1500;
      function passo(ora) {
        if (mio !== gen) return;
        if (t0 == null) t0 = ora;
        var p = Math.min(1, (ora - t0) / durata), e = 1 - Math.pow(1 - p, 3);
        voci.forEach(function (v) { v.el.textContent = p >= 1 ? v.fin : v.pre + fmt(v.val * e, v.dec) + v.post; });
        if (p < 1) requestAnimationFrame(passo);
      }
      voci.forEach(function (v) { v.el.textContent = v.pre + fmt(0, v.dec) + v.post; });
      requestAnimationFrame(passo);
    }
    // Si osserva il numero grande, non l'intero pannello: su telefono il pannello è molto alto e il conteggio
    // deve partire quando il numero entra nello schermo. Parte anche con «riduci movimento» attivo sul dispositivo
    // (è un testo che cambia, non un oggetto che si sposta): richiesta esplicita del proprietario.
    if (window.IntersectionObserver) {
      var oss = new IntersectionObserver(function (e) {
        if (fatto || !e.some(function (x) { return x.isIntersecting; })) return;
        oss.disconnect(); avvia();
      }, { threshold: 0.6 });
      oss.observe(sezione.querySelector('.numero-grande') || sezione);
    }
    // ferma() si chiama all'inizio di ogni aggiornamento (cambio filtro, periodo, misura...): interrompe il conteggio
    // in corso e, se il numero e' gia' stato mostrato la prima volta, lo rifa' partire da zero appena i testi nuovi
    // sono stati scritti (nel frame successivo).
    var inAttesa = false;
    return {
      ferma: function () {
        gen++;
        if (!fatto || inAttesa) return;
        inAttesa = true;
        requestAnimationFrame(function () { inAttesa = false; avvia(); });
      }
    };
  }

  function chip(testo, n) {
    var b = document.createElement('button');
    b.type = 'button'; b.className = 'chip'; b.setAttribute('aria-pressed', 'false');
    b.appendChild(document.createTextNode(testo));
    if (n != null) { var s = document.createElement('small'); s.textContent = fmt(n); b.appendChild(s); }
    return b;
  }

  /* ---------- Barra filtri unica ----------
     Avvolge il <search class="filtri"> già generato: chiusa mostra solo i filtri attivi, al clic apre il pannello con
     TUTTI i pulsanti. Non tocca la logica: i pulsanti, i gestori e gli id restano gli stessi (vengono solo spostati). */
  var BARRA_APERTA = {};
  // Su telefono, a foglio filtri aperto, la pagina dietro non scorre (classe filtri-foglio su <html>). La classe è una sola per
  // tutte le pagine: si decide guardando se c'è un foglio aperto nella pagina in vista. Si ricalcola quando si apre o chiude
  // una barra, quando lo schermo passa la soglia e quando si cambia pagina.
  var MQ_TEL = window.matchMedia ? window.matchMedia('(max-width: 600px)') : { matches: false };
  function bloccaSfondo() {
    document.documentElement.classList.toggle('filtri-foglio', MQ_TEL.matches && !!document.querySelector('.pagina:not([hidden]) .filtri-pannello:not([hidden])'));
  }
  if (MQ_TEL.addEventListener) MQ_TEL.addEventListener('change', bloccaSfondo);
  function barraFiltri(el) {
    var s = el.querySelector('search.filtri');
    if (!s || s.dataset.barra) return;
    s.dataset.barra = '1';
    var id = el.id, idPann = 'filtri-pannello-' + id;
    var pann = document.createElement('div');
    pann.className = 'filtri-pannello'; pann.id = idPann;
    while (s.firstChild) pann.appendChild(s.firstChild);
    var barra = document.createElement('div');
    barra.className = 'filtri-barra';
    var apri = document.createElement('button');
    apri.type = 'button'; apri.className = 'filtri-apri';
    apri.setAttribute('aria-controls', idPann);
    apri.innerHTML = '<span class="filtri-lbl">Filtri</span><span class="filtri-n" aria-hidden="true">0</span>' +
      '<span class="filtri-attivi" aria-live="polite"></span><span class="filtri-freccia" aria-hidden="true"></span>';
    var chiudi = document.createElement('button');
    chiudi.type = 'button'; chiudi.className = 'filtri-chiudi'; chiudi.textContent = 'Fatto';
    barra.appendChild(apri);
    // Su telefono il pannello sale dal basso (foglio): velo scuro dietro, maniglia e titolo in cima, «Fatto» in fondo.
    // Sono gli stessi pulsanti e gli stessi gestori della barra: qui si aggiunge solo il contorno del foglio.
    var velo = document.createElement('div');
    velo.className = 'filtri-velo'; velo.hidden = true; velo.setAttribute('aria-hidden', 'true');
    var testa = document.createElement('div');
    testa.className = 'filtri-testa';
    testa.innerHTML = '<span class="filtri-maniglia" aria-hidden="true"></span><span class="filtri-titolo">Filtri</span>';
    var xchiudi = document.createElement('button');
    xchiudi.type = 'button'; xchiudi.className = 'filtri-x'; xchiudi.setAttribute('aria-label', 'Chiudi i filtri'); xchiudi.textContent = '×';
    testa.appendChild(xchiudi);
    s.appendChild(velo); s.appendChild(barra); s.appendChild(pann);
    pann.insertBefore(testa, pann.firstChild);
    pann.appendChild(chiudi);
    var testoChip = function (b) { return (b.firstChild && b.firstChild.nodeType === 3 ? b.firstChild.nodeValue : b.textContent).trim(); };
    function imposta(aperta) {
      BARRA_APERTA[id] = !!aperta;
      pann.hidden = !aperta; s.classList.toggle('aperta', !!aperta);
      velo.hidden = !aperta;
      if (!aperta) s.classList.remove('gia-aperta');
      apri.setAttribute('aria-expanded', String(!!aperta));
      bloccaSfondo();
    }
    velo.addEventListener('click', function () { imposta(false); apri.focus(); });
    xchiudi.addEventListener('click', function () { imposta(false); apri.focus(); });
    function aggiorna() {
      var voci = [];
      Array.prototype.forEach.call(pann.querySelectorAll('.filtro-riga'), function (riga) {
        var nome = (riga.querySelector('.filtro-nome') || {}).textContent;
        var cont = riga.querySelector('.chips');
        if (!cont) return;
        var prem = Array.prototype.filter.call(cont.querySelectorAll('.chip[aria-pressed="true"]'), function (b) {
          if (cont.dataset.r === 'periodo') return b.dataset.preset !== 'tutto';
          if (cont.dataset.r === 'misura') return b.dataset.misura !== 'n';
          return true;
        });
        var testi = [];
        if (cont.dataset.r === 'periodo' && !prem.length) {
          var ii = pann.querySelectorAll('input[type="date"]');
          if (ii.length && (ii[0].value || ii[1].value)) testi.push((ii[0].value ? 'dal ' + formatData(ii[0].value) : '') + (ii[1].value ? ' al ' + formatData(ii[1].value) : ''));
        }
        var coperti = [];
        prem.forEach(function (b) { if (b.classList.contains('macro') && b.dataset.membri) { try { coperti = coperti.concat(JSON.parse(b.dataset.membri)); } catch (e) { /* macro senza membri leggibili */ } } });
        prem.forEach(function (b) {
          if (!b.classList.contains('macro') && b.dataset.valore != null && coperti.indexOf(b.dataset.valore) >= 0) return;
          testi.push(testoChip(b));
        });
        if (testi.length) voci.push([nome, testi]);
      });
      var box = apri.querySelector('.filtri-attivi');
      box.textContent = '';
      voci.forEach(function (v) {
        var t = document.createElement('span'); t.className = 'filtri-tag';
        var n = document.createElement('b'); n.textContent = v[0];
        t.appendChild(n); t.appendChild(document.createTextNode(' ' + v[1].join(', ')));
        box.appendChild(t);
      });
      if (!voci.length) { var z = document.createElement('span'); z.className = 'filtri-nessuno'; z.textContent = 'nessun filtro attivo · tutti i dati'; box.appendChild(z); }
      apri.querySelector('.filtri-n').textContent = String(voci.length);
      s.classList.toggle('con-filtri', voci.length > 0);
    }
    apri.addEventListener('click', function () { imposta(pann.hidden); });
    chiudi.addEventListener('click', function () { imposta(false); apri.focus(); });
    s.addEventListener('keydown', function (e) { if (e.key === 'Escape' && !pann.hidden) { imposta(false); apri.focus(); } });
    ['click', 'input', 'change'].forEach(function (ev) { pann.addEventListener(ev, function () { requestAnimationFrame(aggiorna); }); });
    if (window.MutationObserver) new MutationObserver(aggiorna).observe(pann, { subtree: true, childList: true, attributes: true, attributeFilter: ['aria-pressed'] });
    // Barra ricostruita mentre era aperta (ridisegno dei Consolidati): niente ingresso e niente nuova salita del foglio (vedi style.css).
    if (BARRA_APERTA[id]) { s.classList.add('senza-ingresso'); s.classList.add('gia-aperta'); }
    imposta(!!BARRA_APERTA[id]);
    aggiorna();
  }

  function intervalloPreset(id) {
    var oggi = new Date(), o = isoLocale(oggi);
    if (id === '7g') return [addGiorni(o, -6), o];
    if (id === '30g') return [addGiorni(o, -29), o];
    if (id === 'mese') return [isoLocale(new Date(oggi.getFullYear(), oggi.getMonth(), 1)), isoLocale(new Date(oggi.getFullYear(), oggi.getMonth() + 1, 0))];
    if (id === 'mesescorso') return [isoLocale(new Date(oggi.getFullYear(), oggi.getMonth() - 1, 1)), isoLocale(new Date(oggi.getFullYear(), oggi.getMonth(), 0))];
    if (/^\d{4}$/.test(id)) return [id + '-01-01', id + '-12-31'];
    return ['', ''];
  }

  /* ---------- Pagina collegata ai dati (motore comune a LEAD e CONTRATTI FIRMATI) ---------- */
  function creaPagina(cfg, righeTutte) {
    var el = $('pag-' + cfg.id);
    var st = { misura: 'n', gran: 'giorno', sel: {} }; // periodo e filtri condivisi: FSTATO
    var charts = {}, mappe = {}, mia = null;
    // Andamento: su periodi lunghi (oltre 180 giorni) si parte dalle barre per settimana.
    (function () {
      var d = righeTutte.filter(function (r) { return r.data; }).map(function (r) { return r.data; }).sort();
      if (d.length && (new Date(d[d.length - 1]) - new Date(d[0])) / 86400000 > 180) st.gran = 'settimana';
    })();
    cfg.filtri.forEach(function (f) { st.sel[f.campo] = FSTATO.sel[f.campo] || new Set(); });
    function q(s) { return el.querySelector(s); }

    // Scena centrale: la cartina è un pannello a sé, a tutta larghezza, subito sotto il totale (una per ogni blocco con mappa).
    function scenaHtml() {
      var s = '';
      if (!window.ITALIA) return s;
      cfg.blocchi.forEach(function (gr) {
        gr.voci.forEach(function (b) {
          if (!b.mappa) return;
          s += '<section class="blocco scena" data-sc="' + b.campo + '"><h2>' + b.titolo + ' · clic su una regione = filtro</h2>' +
            '<div class="mappa" data-m="' + b.campo + '"><svg class="mappa-fili" aria-hidden="true"></svg>' +
            '<div class="mappa-etichetta" aria-hidden="true" hidden><span class="me-tipo"></span><span class="me-nome"></span>' +
            '<b class="me-val"></b><span class="me-perc"></span></div></div>' +
            '<p class="mappa-info" aria-live="polite"></p>' +
            '<p class="mappa-scala" aria-hidden="true"><span>meno</span><i></i><span>più</span></p></section>';
        });
      });
      return s;
    }

    var h = '<h1>' + cfg.titolo + '</h1><search class="filtri" aria-label="Filtri">' +
      '<div class="filtro-riga"><span class="filtro-nome">Periodo</span><div class="chips" data-r="periodo" role="group" aria-label="Periodo"></div>' +
      '<div class="date"><label for="' + cfg.id + '-da">Dal</label><input type="date" id="' + cfg.id + '-da">' +
      '<label for="' + cfg.id + '-a">Al</label><input type="date" id="' + cfg.id + '-a"></div></div>';
    cfg.filtri.forEach(function (f) {
      h += '<div class="filtro-riga"><span class="filtro-nome">' + f.nome + '</span><div class="chips" data-f="' + f.campo + '" role="group" aria-label="' + f.nome + '"></div></div>';
    });
    if (cfg.importo) {
      h += '<div class="filtro-riga"><span class="filtro-nome">Misura</span><div class="chips" data-r="misura" role="group" aria-label="Misura"></div></div>';
    }
    h += '<div class="filtro-riga filtro-azioni"><span class="filtro-nome"></span><button type="button" class="azzera" data-r="azzera">Azzera filtri</button>' +
      '<span class="nota">Più pulsanti attivi nella stessa riga = somma delle voci. Nessun pulsante attivo = tutte. Clic su una barra dei grafici o su una regione della cartina = filtro.' +
      (cfg.importo ? ' Grafici, classifiche e percentuali seguono la misura scelta.' : '') + '</span></div></search>' +
      '<div class="sala' + (window.ITALIA && cfg.blocchi.some(function (g) { return g.voci.some(function (b) { return b.mappa; }); }) ? '' : ' sala-piana') + '">' +
      '<section class="totale"><div class="totale-num"><h2>Totale complessivo</h2><p class="numero-grande" data-r="totale">–</p>' +
      '<p class="importo-totale" data-r="importo" hidden></p><p class="periodo" data-r="periodo-txt">dal – al –</p>' +
      '<p class="selezione" data-r="selezione" aria-live="polite"></p><p class="delta pari" data-r="delta"></p></div><dl class="kpi" data-r="kpi"></dl></section>' +
      scenaHtml() +
      '<section class="blocco andamento"><div class="blocco-testa"><h2 data-r="tit-and"></h2><div class="chips" data-r="gran" role="group" aria-label="Raggruppa per"></div></div>' +
      '<div class="grafico alto"><canvas data-r="graf-giorno" role="img" aria-label="Grafico: andamento nel tempo"></canvas></div></section>';
    cfg.blocchi.forEach(function (gruppo) {
      if (gruppo.titolo) h += '<h2 class="titolo-gruppo">' + gruppo.titolo + '</h2>';
      h += '<div class="tre">';
      gruppo.voci.forEach(function (b) {
        h += '<section class="blocco" data-b="' + b.campo + '"><h2>' + b.titolo + '</h2>' +
          (b.grafico === false ? '' : '<div class="grafico"><canvas role="img" aria-label="Grafico per ' + b.titolo + '"></canvas></div>') +
          '<table><thead><tr><th scope="col">' + b.titolo + '</th><th scope="col" class="num">' + cfg.colN + '</th><th scope="col" class="num">%</th>' +
          (cfg.importo ? '<th scope="col" class="num eur">Importo</th>' : '') + '</tr></thead><tbody></tbody></table></section>';
      });
      h += '</div>';
    });
    h += '</div><p class="piede">' + cfg.piede + '</p>';
    el.innerHTML = h; barraFiltri(el);

    var inDa = $(cfg.id + '-da'), inA = $(cfg.id + '-a');
    inDa.value = FSTATO.da; inA.value = FSTATO.a;
    var conta = contatore(q('.totale'));

    // Clic su una barra o su una regione della cartina = stesso effetto del pulsante del filtro.
    function sincronizza(campo) {
      Array.prototype.forEach.call(el.querySelectorAll('[data-f="' + campo + '"] .chip[data-valore]'), function (b) {
        b.setAttribute('aria-pressed', String(st.sel[campo].has(b.dataset.valore)));
      });
      aggiornaMacro(campo);
    }
    // Un macro filtro è acceso quando sono accesi tutti gli uffici che comprende (quelli presenti nei dati).
    function aggiornaMacro(campo) {
      Array.prototype.forEach.call(el.querySelectorAll('[data-f="' + campo + '"] .chip.macro'), function (b) {
        var pres = JSON.parse(b.dataset.membri);
        b.setAttribute('aria-pressed', String(pres.length > 0 && pres.every(function (v) { return st.sel[campo].has(v); })));
      });
    }
    function alterna(campo, chiave) {
      var set = st.sel[campo];
      if (!set) return;
      if (set.has(chiave)) set.delete(chiave); else set.add(chiave);
      sincronizza(campo); applica();
    }

    // Andamento: barre per giorno, per settimana (dal lunedì) o per mese.
    function secchio(iso) {
      if (st.gran === 'mese') return iso.slice(0, 7);
      if (st.gran === 'settimana') return addGiorni(iso, -((new Date(iso + 'T00:00:00Z').getUTCDay() + 6) % 7));
      return iso;
    }
    function dopoSecchio(k) {
      if (st.gran === 'mese') { var y = +k.slice(0, 4), mm = +k.slice(5); return mm === 12 ? (y + 1) + '-01' : y + '-' + due(mm + 1); }
      return addGiorni(k, st.gran === 'settimana' ? 7 : 1);
    }
    function nomeSecchio(k) { return st.gran === 'mese' ? meseTxt(k) : formatData(k); }
    function titoloSecchio(k) { return st.gran === 'settimana' ? 'Settimana dal ' + formatData(k) + ' al ' + formatData(addGiorni(k, 6)) : nomeSecchio(k); }
    var cg = q('[data-r="gran"]');
    [['giorno', 'Giorno'], ['settimana', 'Settimana'], ['mese', 'Mese']].forEach(function (x) {
      var b = chip(x[1]);
      b.dataset.gran = x[0];
      b.addEventListener('click', function () { st.gran = x[0]; segna(cg, 'gran', st.gran); perGiorno(filtra()); });
      cg.appendChild(b);
    });
    segna(cg, 'gran', st.gran);

    // Cartina dell'Italia: ogni regione è colorata in base al suo valore; il clic la usa come filtro.
    function creaMappa(b) {
      var box = q('[data-m="' + b.campo + '"]'), info = box.parentNode.querySelector('.mappa-info'), NS = 'http://www.w3.org/2000/svg', base = '';
      var fili = box.querySelector('.mappa-fili'), lab = box.querySelector('.mappa-etichetta');
      var inEv = null, totMappa = 0;   // inEv: regione sotto il puntatore/focus (serve all'etichetta quando nessuna è scelta)
      var svg = document.createElementNS(NS, 'svg');
      svg.setAttribute('viewBox', window.ITALIA.vb); svg.setAttribute('role', 'group'); svg.setAttribute('aria-label', 'Cartina delle regioni');
      var forme = window.ITALIA.regioni.map(function (r) {
        var p = document.createElementNS(NS, 'path'), f = { nome: r.n, norm: normReg(r.n), el: p, dato: null, testo: r.n };
        p.setAttribute('d', r.d); p.setAttribute('tabindex', '0'); p.setAttribute('role', 'button');
        function scegli() { if (f.dato) alterna(b.campo, f.dato.chiave); }
        p.addEventListener('click', scegli);
        p.addEventListener('keydown', function (e) { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); scegli(); } });
        ['mouseenter', 'focus', 'pointerdown'].forEach(function (ev) { p.addEventListener(ev, function () { info.textContent = f.testo; info.classList.add('viva'); inEv = f; etichetta_(); }); });
        document.addEventListener('pointerdown', function (e) { if (e.pointerType !== 'mouse' && !svg.contains(e.target)) { info.textContent = base; info.classList.remove('viva'); inEv = null; etichetta_(); } });
        ['mouseleave', 'blur'].forEach(function (ev) { p.addEventListener(ev, function () { info.textContent = base; info.classList.remove('viva'); inEv = null; etichetta_(); }); });
        svg.appendChild(p);
        return f;
      });
      box.appendChild(svg);

      // Etichetta collegata: nome e valore della regione (o delle regioni) scelta, unita alla cartina da una linea.
      // Una regione scelta → la sua etichetta. Più regioni scelte → un'unica etichetta con il totale e una linea per regione.
      // Nessuna scelta → la regione sotto il puntatore/focus, altrimenti la regione leader (etichetta tratteggiata).
      // Il macro filtro Sicilia accende uffici, non regioni: la cartina si ricalcola sui loro dati e l'etichetta guida segue la regione in testa.
      function centro(f) {
        var bb = f.el.getBBox(), ctm = svg.getScreenCTM(), r = box.getBoundingClientRect();
        if (!ctm) return null;
        var pt = svg.createSVGPoint(); pt.x = bb.x + bb.width / 2; pt.y = bb.y + bb.height / 2;
        var s = pt.matrixTransform(ctm);
        return { x: s.x - r.left, y: s.y - r.top };
      }
      function etichetta_() {
        if (!lab) return;
        var scelte = forme.filter(function (f) { return f.dato && st.sel[b.campo].has(f.dato.chiave); }), modo = 'scelta';
        if (!scelte.length) {
          var vivo = inEv && inEv.dato ? inEv : null, guida = null;
          if (!vivo) forme.forEach(function (f) { if (f.dato && (!guida || valore(f.dato) > valore(guida.dato))) guida = f; });
          scelte = vivo ? [vivo] : (guida ? [guida] : []); modo = vivo ? 'vivo' : 'guida';
        }
        var W = box.clientWidth, H = box.clientHeight;
        if (!scelte.length || !W || !H) { lab.hidden = true; fili.textContent = ''; return; }
        var somma = scelte.reduce(function (s, f) { return s + valore(f.dato); }, 0);
        lab.hidden = false;
        lab.className = 'mappa-etichetta ' + modo;
        lab.querySelector('.me-tipo').textContent = modo === 'guida' ? 'Regione leader' : (modo === 'vivo' ? 'Regione' : (scelte.length > 1 ? 'Regioni scelte' : 'Regione scelta'));
        lab.querySelector('.me-nome').textContent = scelte.length > 1 ? scelte.length + ' regioni' : scelte[0].nome;
        lab.querySelector('.me-val').textContent = etichetta(somma);
        lab.querySelector('.me-perc').textContent = perc(somma, totMappa) + ' del totale';
        var cs = scelte.map(centro).filter(Boolean);
        if (!cs.length) return;
        var cx = cs.reduce(function (s, c) { return s + c.x; }, 0) / cs.length, cy = cs.reduce(function (s, c) { return s + c.y; }, 0) / cs.length;
        // lato dell'etichetta: dalla parte in cui cade la regione, così la linea non attraversa la cartina
        var destra = cx >= W / 2, w = lab.offsetWidth, hh = lab.offsetHeight, marg = Math.max(6, W * 0.02);
        var top = Math.max(6, Math.min(H - hh - 6, cy - hh / 2));
        lab.style.top = top + 'px'; lab.style.left = (destra ? W - w - marg : marg) + 'px';
        var ax = destra ? W - w - marg : marg + w, ay = top + hh / 2;
        fili.setAttribute('viewBox', '0 0 ' + W + ' ' + H); fili.setAttribute('width', W); fili.setAttribute('height', H);
        fili.textContent = '';
        cs.forEach(function (c) {
          var l = document.createElementNS(NS, 'path');
          l.setAttribute('d', 'M' + ax.toFixed(1) + ' ' + ay.toFixed(1) + 'L' + c.x.toFixed(1) + ' ' + c.y.toFixed(1));
          var d = document.createElementNS(NS, 'circle');
          d.setAttribute('cx', c.x.toFixed(1)); d.setAttribute('cy', c.y.toFixed(1)); d.setAttribute('r', 3.5);
          fili.appendChild(l); fili.appendChild(d);
        });
      }
      if (window.ResizeObserver) new ResizeObserver(function () { etichetta_(); }).observe(box);
      return {
        aggiorna: function (dati, totM) {
          var idx = {}, max = 0, nd = null, fuori = 0;
          dati.forEach(function (d) { if (d.chiave === NON_IND) nd = d; else idx[normReg(d.chiave)] = d; });
          forme.forEach(function (f) {
            f.dato = idx[f.norm] || null;
            if (f.dato) { max = Math.max(max, valore(f.dato)); delete idx[f.norm]; }
          });
          Object.keys(idx).forEach(function (k) { fuori += valore(idx[k]); });
          forme.forEach(function (f) {
            var v = f.dato ? valore(f.dato) : 0, k = max && v ? 0.12 + 0.88 * Math.sqrt(v / max) : 0;
            f.el.style.fill = v ? 'rgb(' + Math.round(40 + 144 * k) + ',' + Math.round(46 + 199 * k) + ',' + Math.round(34 + 26 * k) + ')' : '';
            f.el.classList.toggle('vuota', !f.dato);
            f.el.classList.toggle('attiva', !!f.dato && st.sel[b.campo].has(f.dato.chiave));
            f.testo = f.nome + ': ' + (f.dato ? etichetta(v) + ' · ' + perc(v, totM) : 'nessun dato');
            f.el.setAttribute('aria-label', f.testo);
          });
          base = 'Clicca una regione per filtrare.' + (nd ? ' Senza regione: ' + etichetta(valore(nd)) + '.' : '') +
            (fuori ? ' Non sulla cartina: ' + etichetta(fuori) + '.' : '');
          info.textContent = base; info.classList.remove('viva');
          totMappa = totM; etichetta_();
        }
      };
    }
    cfg.blocchi.forEach(function (gr) {
      gr.voci.forEach(function (b) { if (b.mappa && window.ITALIA) mappe[b.campo] = creaMappa(b); });
    });

    function valore(d) { return d[st.misura]; }
    function etichetta(v) { return st.misura === 'eur' ? euro(v) : fmt(v) + ' ' + cfg.unita; }
    function tick(v) { return st.misura === 'eur' ? fmt(v) + ' €' : fmt(v); }
    function descrivi(d) { return cfg.importo ? fmt(d.n) + ' ' + cfg.unita + ' · ' + euro(d.eur) : fmt(d.n) + ' ' + cfg.unita; }

    function disegna(nome, canvas, config) {
      if (charts[nome]) charts[nome].destroy();
      charts[nome] = new Chart(canvas, config);
    }

    function blocco(b, righe, totM) {
      var sez = q('[data-b="' + b.campo + '"]');
      var dati = aggrega(righe, b.campo, st.misura);
      if (b.grafico !== false) {
        var nd = dati.filter(function (d) { return d.chiave === NON_IND; });
        var altri = dati.filter(function (d) { return d.chiave !== NON_IND; });
        var graf = altri.slice(0, MAX_VOCI);
        var resto = altri.slice(MAX_VOCI);
        if (resto.length) {
          graf.push({
            chiave: 'Altre ' + resto.length + ' voci', altre: true,
            n: resto.reduce(function (s, d) { return s + d.n; }, 0), eur: resto.reduce(function (s, d) { return s + d.eur; }, 0)
          });
        }
        graf = graf.concat(nd);
        var canvas = sez.querySelector('canvas');
        canvas.parentNode.style.height = Math.max(200, graf.length * 26 + 40) + 'px';
        disegna(b.campo, canvas, {
          type: 'bar',
          data: {
            labels: graf.map(function (d) { return d.chiave; }),
            datasets: [{
              data: graf.map(valore),
              backgroundColor: function (c) {
                var d = graf[c.dataIndex];
                return sfum(d && (d.chiave === NON_IND || d.altre) ? COLORE_ND : COLORE, true)(c);
              },
              borderColor: 'rgba(255, 255, 255, .2)', borderWidth: 1,
              borderRadius: 6
            }]
          },
          options: Object.assign({}, baseOpt, {
            indexAxis: 'y',
            // Clic su una barra = filtro su quella voce (solo se la voce ha un filtro; «Altre N voci» non è cliccabile).
            onClick: function (ev, els) {
              var d = els.length ? graf[els[0].index] : null;
              if (d && !d.altre && st.sel[b.campo]) setTimeout(function () { alterna(b.campo, d.chiave); }, 0);
            },
            onHover: function (ev, els) {
              var d = els.length ? graf[els[0].index] : null;
              if (ev.native && ev.native.target) ev.native.target.style.cursor = d && !d.altre && st.sel[b.campo] ? 'pointer' : '';
            },
            plugins: { legend: { display: false }, tooltip: { callbacks: { label: function (c) { return etichetta(c.parsed.x); } } } },
            scales: { x: { beginAtZero: true, ticks: { precision: 0, callback: tick } }, y: { grid: { display: false } } }
          })
        });
      }
      var tb = sez.querySelector('tbody');
      tb.textContent = '';
      var pos = 0;
      dati.forEach(function (d) {
        var tr = tb.insertRow();
        var c0 = tr.insertCell();
        if (d.chiave === NON_IND) { c0.className = 'nonind'; c0.textContent = d.chiave; }
        else { pos++; c0.textContent = (b.classifica ? pos + '. ' : '') + d.chiave; }
        var c1 = tr.insertCell(); c1.className = 'num'; c1.textContent = fmt(d.n);
        var c2 = tr.insertCell(); c2.className = 'num'; c2.textContent = perc(valore(d), totM);
        if (cfg.importo) { var c3 = tr.insertCell(); c3.className = 'num eur'; c3.textContent = euro(d.eur); }
      });
      return dati;
    }

    function perGiorno(righe, senzaGrafico) {
      var m = new Map(), senza = 0;
      righe.forEach(function (r) {
        if (!r.data) { senza++; return; }
        var v = m.get(r.data);
        if (!v) { v = { d: r.data, n: 0, eur: 0 }; m.set(r.data, v); }
        v.n++; v.eur += r.importo || 0;
      });
      var date = Array.from(m.keys()).sort();
      var labels = [], valori = [];
      if (date.length) {
        var sec = new Map();
        m.forEach(function (v, giorno) {
          var k = secchio(giorno), t = sec.get(k);
          if (!t) { t = { n: 0, eur: 0 }; sec.set(k, t); }
          t.n += v.n; t.eur += v.eur;
        });
        for (var d = secchio(date[0]), ult = secchio(date[date.length - 1]); d <= ult; d = dopoSecchio(d)) {
          labels.push(d); valori.push(sec.has(d) ? valore(sec.get(d)) : 0);
        }
      }
      if (!senzaGrafico) q('[data-r="tit-and"]').textContent = cfg.titoloGiorno.replace('{g}', st.gran);
      // Andamento a istogramma (richiesta del titolare: colonne, non curva): stessa serie, per giorno, settimana o mese.
      if (!senzaGrafico) disegna('giorno', q('[data-r="graf-giorno"]'), {
        type: 'bar',
        data: {
          labels: labels.map(nomeSecchio),
          datasets: [{
            data: valori, backgroundColor: sfum(COLORE, false), borderRadius: st.gran === 'giorno' ? 2 : 5, barPercentage: 1, categoryPercentage: st.gran === 'giorno' ? 0.9 : 0.78
          }]
        },
        options: Object.assign({}, baseOpt, {
          interaction: { mode: 'index', intersect: false },
          layout: { padding: { top: 8, right: 8 } },
          plugins: { legend: { display: false }, tooltip: { callbacks: { title: function (c) { return titoloSecchio(labels[c[0].dataIndex]); }, label: function (c) { return etichetta(c.parsed.y); } } } },
          scales: {
            x: { ticks: { maxTicksLimit: 12, maxRotation: 0 }, grid: { display: false } },
            y: { beginAtZero: true, ticks: { precision: 0, callback: tick }, grid: { color: 'rgba(255, 255, 255, .05)' }, border: { display: false } }
          }
        })
      });
      var picco = null;
      m.forEach(function (v) { if (!picco || valore(v) > valore(picco)) picco = v; });
      return { dal: date[0] || null, al: date[date.length - 1] || null, giorni: date.length, senza: senza, picco: picco };
    }

    function render(righe) {
      conta.ferma();
      var tot = righe.length;
      var totEur = righe.reduce(function (s, r) { return s + (r.importo || 0); }, 0);
      var totM = st.misura === 'eur' ? totEur : tot;
      cifreScrivi(q('[data-r="totale"]'), fmt(tot));
      if (cfg.importo) {
        var pi = q('[data-r="importo"]');
        pi.hidden = false;
        pi.textContent = cfg.unita + ' · ' + euro(totEur) + ' IVA inclusa';
      }
      var g = perGiorno(righe);
      q('[data-r="periodo-txt"]').textContent = g.dal ? 'dal ' + formatData(g.dal) + ' al ' + formatData(g.al) : 'nessun dato con questi filtri';
      var agg = {};
      cfg.blocchi.forEach(function (gruppo) {
        gruppo.voci.forEach(function (b) {
          agg[b.campo] = blocco(b, righe, totM);
          if (mappe[b.campo]) mappe[b.campo].aggiorna(agg[b.campo], totM);
        });
      });
      var ctx = {
        righe: righe, tot: tot, totEur: totEur, totM: totM, agg: agg, g: g, unita: cfg.unita,
        leader: function (nome, campo) {
          var v = leader(agg[campo]);
          return [nome, v ? v.chiave : '–', v ? 'con ' + perc(valore(v), totM) + ' (' + descrivi(v) + ')' : '', v && totM ? valore(v) * 100 / totM : null, 'pp'];
        },
        picco: function () {
          return ['Giorno migliore', g.picco ? etichetta(valore(g.picco)) : '–', g.picco ? 'il ' + formatData(g.picco.d) : ''];
        }
      };
      var dl = q('[data-r="kpi"]');
      dl.textContent = '';
      // Confronto con il periodo precedente (con un periodo scelto); senza periodo: ultimi 30 giorni contro i 30 prima.
      var pd = q('[data-r="delta"]'), pp = periodoPrecedente(inDa.value, inA.value, FSTATO.preset), kp = null;
      if (pp) {
        var prec = contestoPrec(filtra(pp.da, pp.a), ctx);
        kp = cfg.kpi(prec);
        var vt = variazione(totM, prec.totM, 'rel');
        var era = 'dal ' + formatData(pp.da) + ' al ' + formatData(pp.a) + ': ' + etichetta(prec.totM);
        pd.className = 'delta ' + (vt ? vt.classe : 'pari');
        pd.textContent = vt ? vt.testo + ' ' + pp.nome + ' (' + era + ')' : 'Periodo precedente senza dati (' + era + ')';
      } else if (!inDa.value && !inA.value) {
        var oggi = isoLocale(new Date());
        var m1 = misuraDi(filtra(addGiorni(oggi, -29), oggi)), m0 = misuraDi(filtra(addGiorni(oggi, -59), addGiorni(oggi, -30)));
        var v30 = variazione(m1, m0, 'rel');
        pd.className = 'delta ' + (v30 ? v30.classe : 'pari');
        pd.textContent = 'Ultimi 30 giorni: ' + etichetta(m1) + (v30 ? ' · ' + v30.testo + ' sui 30 precedenti (' + etichetta(m0) + ')' : '');
      } else { pd.className = 'delta pari'; pd.textContent = ''; }
      var code = [];
      cfg.kpi(ctx).forEach(function (k, i) {
        var div = document.createElement('div');
        var conf = kp && k[3] != null ? variazione(k[3], kp[i][3], k[4]) : null;
        if (conf) code.push([div, conf, ' · prima ' + kp[i][1]]);
        var dt = document.createElement('dt'); dt.textContent = k[0]; div.appendChild(dt);
        var dd = document.createElement('dd'); dd.textContent = k[1]; div.appendChild(dd);
        if (k[2]) { var s = document.createElement('dd'); s.className = 'sotto'; s.textContent = k[2]; div.appendChild(s); }
        dl.appendChild(div);
      });
      code.forEach(function (x) { aggiungiDelta(x[0], x[1], x[2]); });
    }

    function misuraDi(righe) {
      return st.misura === 'eur' ? righe.reduce(function (s, r) { return s + (r.importo || 0); }, 0) : righe.length;
    }
    // Stessi KPI calcolati sul periodo precedente. Per i «leader» si guarda la quota che aveva allora la voce oggi in testa.
    function contestoPrec(righe, rif) {
      var totEur = righe.reduce(function (s, r) { return s + (r.importo || 0); }, 0);
      var totM = st.misura === 'eur' ? totEur : righe.length, agg = {};
      cfg.blocchi.forEach(function (gr) {
        gr.voci.forEach(function (b) { agg[b.campo] = aggrega(righe, b.campo, st.misura); });
      });
      return {
        righe: righe, tot: righe.length, totEur: totEur, totM: totM, agg: agg, g: perGiorno(righe, true), unita: cfg.unita,
        leader: function (nome, campo) {
          var cap = leader(rif.agg[campo]);
          var stessa = cap ? agg[campo].filter(function (d) { return d.chiave === cap.chiave; })[0] : null;
          var quota = cap && totM ? (stessa ? valore(stessa) : 0) * 100 / totM : null;
          return [nome, quota == null ? '–' : fmt(quota, 1) + '%', '', quota, 'pp'];
        },
        picco: function () { return ['Giorno migliore', '–', '']; }
      };
    }

    function filtra(da, a) {
      if (da === undefined) { da = inDa.value; a = inA.value; }
      return righeTutte.filter(function (r) {
        if (da || a) {
          if (!r.data) return false;
          if (da && r.data < da) return false;
          if (a && r.data > a) return false;
        }
        for (var i = 0; i < cfg.filtri.length; i++) {
          var set = st.sel[cfg.filtri[i].campo];
          if (set.size && !set.has(r[cfg.filtri[i].campo])) return false;
        }
        return true;
      });
    }

    function applica() {
      mia = firmaFiltri();
      var sel = filtra();
      render(sel);
      q('[data-r="selezione"]').textContent = sel.length === righeTutte.length
        ? cfg.tutte + ', nessun filtro attivo'
        : fmt(sel.length) + ' ' + cfg.unita + ' su ' + fmt(righeTutte.length) + ' (filtri attivi)';
    }

    function segna(cont, attr, val) {
      Array.prototype.forEach.call(cont.children, function (b) { b.setAttribute('aria-pressed', String(b.dataset[attr] === val)); });
    }

    // Meccanismo comune delle spiegazioni al tocco: tocco o Invio sul tasto «i» apre; secondo tocco, tocco fuori o Esc chiude.
    var spiegAperta = null;
    function chiudiSpiegazione() {
      if (!spiegAperta) return;
      spiegAperta.b.classList.remove('tip-aperta'); spiegAperta.i.setAttribute('aria-expanded', 'false'); spiegAperta = null;
    }
    function spiegazione(b, inf) {
      var era = spiegAperta && spiegAperta.b === b;
      chiudiSpiegazione();
      if (era) return;
      var r = b.getBoundingClientRect();
      b.style.setProperty('--tip-off', Math.max(0, r.left - 8) + 'px');
      b.classList.add('tip-aperta'); inf.setAttribute('aria-expanded', 'true'); spiegAperta = { b: b, i: inf };
    }
    document.addEventListener('pointerdown', function (e) { if (spiegAperta && !e.target.closest('.chip-info')) chiudiSpiegazione(); });
    document.addEventListener('keydown', function (e) { if (e.key === 'Escape') chiudiSpiegazione(); });

    function rigaChips(campo, voci, macro) {
      var cont = q('[data-f="' + campo + '"]');
      (macro || []).forEach(function (m) {
        var pres = m.voci.filter(function (c) { return voci.some(function (v) { return v.chiave === c; }); });
        var n = voci.reduce(function (s, v) { return pres.indexOf(v.chiave) >= 0 ? s + v.n : s; }, 0);
        var b = chip(m.nome, n);
        b.classList.add('macro');
        b.dataset.membri = JSON.stringify(pres);
        b.dataset.tip = 'Comprende: ' + m.voci.join(', ');
        b.setAttribute('aria-label', m.nome + '. Comprende: ' + m.voci.join(', '));
        b.addEventListener('click', function () {
          var set = st.sel[campo], tutti = pres.length > 0 && pres.every(function (v) { return set.has(v); });
          pres.forEach(function (v) { if (tutti) set.delete(v); else set.add(v); });
          sincronizza(campo); applica();
        });
        cont.appendChild(b);
        // Equivalente al tocco del suggerimento: tasto «i» accanto al pulsante (il tocco sul pulsante resta il filtro).
        var inf = document.createElement('button');
        inf.type = 'button'; inf.className = 'chip-info'; inf.textContent = 'i';
        inf.setAttribute('aria-label', 'Che cosa comprende ' + m.nome); inf.setAttribute('aria-expanded', 'false');
        inf.addEventListener('click', function (e) { e.stopPropagation(); spiegazione(b, inf); });
        cont.appendChild(inf);
      });
      voci.forEach(function (v, i) {
        var b = chip(v.chiave, v.n);
        b.dataset.valore = v.chiave;
        if (i >= CHIP_VISIBILI) b.classList.add('extra');
        b.addEventListener('click', function () {
          var set = st.sel[campo];
          if (set.has(v.chiave)) set.delete(v.chiave); else set.add(v.chiave);
          b.setAttribute('aria-pressed', String(set.has(v.chiave)));
          aggiornaMacro(campo);
          applica();
        });
        cont.appendChild(b);
      });
      if (voci.length > CHIP_VISIBILI) {
        var piu = chip('Mostra tutti (' + voci.length + ')');
        piu.classList.add('altro');
        piu.setAttribute('aria-expanded', 'false');
        piu.removeAttribute('aria-pressed');
        piu.addEventListener('click', function () {
          var aperta = cont.classList.toggle('aperta');
          piu.setAttribute('aria-expanded', String(aperta));
          piu.firstChild.nodeValue = aperta ? 'Mostra meno' : 'Mostra tutti (' + voci.length + ')';
        });
        cont.appendChild(piu);
      }
    }

    // Periodo
    var cp = q('[data-r="periodo"]');
    var anni = Array.from(new Set(righeTutte.filter(function (r) { return r.data; }).map(function (r) { return r.data.slice(0, 4); }))).sort();
    [['tutto', 'Tutto'], ['7g', 'Ultimi 7 giorni'], ['30g', 'Ultimi 30 giorni'], ['mese', 'Questo mese'], ['mesescorso', 'Mese scorso']]
      .concat(anni.map(function (a) { return [a, a]; }))
      .forEach(function (p) {
        var b = chip(p[1]);
        b.dataset.preset = p[0];
        b.addEventListener('click', function () {
          FSTATO.preset = p[0];
          var i = intervalloPreset(p[0]);
          inDa.value = i[0]; inA.value = i[1]; FSTATO.da = i[0]; FSTATO.a = i[1];
          segna(cp, 'preset', FSTATO.preset); applica();
        });
        cp.appendChild(b);
      });
    [inDa, inA].forEach(function (inp) {
      inp.addEventListener('change', function () {
        FSTATO.da = inDa.value; FSTATO.a = inA.value;
        FSTATO.preset = (inDa.value || inA.value) ? 'personalizzato' : 'tutto';
        segna(cp, 'preset', FSTATO.preset); applica();
      });
    });
    // Filtri per voce
    cfg.filtri.forEach(function (f) {
      var voci = aggrega(righeTutte, f.campo, 'n');
      if (f.fisse) {
        voci = f.fisse.map(function (c) {
          var t = voci.filter(function (d) { return d.chiave === c; })[0];
          return { chiave: c, n: t ? t.n : 0 };
        });
      }
      rigaChips(f.campo, voci, f.macro);
    });
    // Misura (solo pagine con importo)
    var cm = q('[data-r="misura"]');
    if (cm) {
      [['n', 'Numero contratti'], ['eur', 'Importo €']].forEach(function (m) {
        var b = chip(m[1]);
        b.dataset.misura = m[0];
        b.addEventListener('click', function () { st.misura = m[0]; segna(cm, 'misura', st.misura); applica(); });
        cm.appendChild(b);
      });
      segna(cm, 'misura', st.misura);
    }
    q('[data-r="azzera"]').addEventListener('click', function () {
      azzeraFiltri();
      cfg.filtri.forEach(function (f) { st.sel[f.campo].clear(); }); // anche i filtri propri della scheda (consulente)
      inDa.value = ''; inA.value = '';
      Array.prototype.forEach.call(el.querySelectorAll('.chip[data-valore], .chip.macro'), function (b) { b.setAttribute('aria-pressed', 'false'); });
      segna(cp, 'preset', FSTATO.preset); applica();
    });
    // Filtri cambiati in un'altra scheda: pulsanti, date e dati si riallineano allo stato condiviso.
    function ripristina() {
      inDa.value = FSTATO.da; inA.value = FSTATO.a;
      cfg.filtri.forEach(function (f) { sincronizza(f.campo); });
      segna(cp, 'preset', FSTATO.preset); applica();
      el.querySelector('.filtri-pannello').dispatchEvent(new Event('change')); // la barra rilegge i filtri attivi
    }
    cfg.filtri.forEach(function (f) { sincronizza(f.campo); });
    segna(cp, 'preset', FSTATO.preset);
    applica();

    return {
      stato: st, applica: applica, righe: righeTutte,
      // I grafici disegnati mentre la pagina era nascosta vanno ridimensionati.
      mostrata: function () {
        if (mia !== firmaFiltri()) ripristina();
        Object.keys(charts).forEach(function (k) { charts[k].resize(); });
        mostraNonApplicati(cfg.id);
      }
    };
  }

  /* ---------- Configurazione delle pagine collegate ---------- */
  function mediana(v) {
    if (!v.length) return null;
    var s = v.slice().sort(function (a, b) { return a - b; }), m = Math.floor(s.length / 2);
    return s.length % 2 ? s[m] : (s[m - 1] + s[m]) / 2;
  }

  // Macro filtri degli uffici: un pulsante che accende insieme più uffici (i nomi sono quelli scritti nei fogli).
  var MACRO_UFFICI = [
    { nome: 'Sicilia', voci: ['CO-STANZE', 'WB SIRACUSA', 'TEAM LEAD', 'SELLING ENERGIA ISPICA', 'TLS NEXT CATANIA', 'SUPERVISOR', 'WB AVOLA', 'PECORAIO'] }
  ];

  var FILTRI_BASE = [
    { campo: 'categoria', nome: 'Prodotto', fisse: CATEGORIE },
    { campo: 'gruppo', nome: 'Ufficio', macro: MACRO_UFFICI },
    { campo: 'regione', nome: 'Regione' }
  ];
  var BLOCCHI_BASE = [
    { campo: 'categoria', titolo: 'Prodotto' },
    { campo: 'gruppo', titolo: 'Ufficio' },
    { campo: 'regione', titolo: 'Regione', mappa: true }
  ];

  var CFG = {
    lead: {
      id: 'lead', titolo: 'Lead generate', unita: 'lead', colN: 'Lead', tutte: 'Tutte le lead',
      titoloGiorno: 'Lead per {g}', importo: false,
      filtri: FILTRI_BASE,
      blocchi: [{ voci: BLOCCHI_BASE }],
      kpi: function (c) {
        var fv = c.agg.categoria.filter(function (d) { return d.chiave === 'FV'; })[0];
        var nFv = fv ? fv.n : 0;
        return [
          ['Lead fotovoltaico', perc(nFv, c.tot), c.tot ? fmt(nFv) + ' lead' : '', c.tot ? nFv * 100 / c.tot : null, 'pp'],
          c.leader('Prodotto principale', 'categoria'),
          c.leader('Ufficio leader', 'gruppo'),
          c.leader('Regione leader', 'regione'),
          ['Media per giorno', c.g.giorni ? fmt((c.tot - c.g.senza) / c.g.giorni, 1) : '–', c.g.giorni ? 'su ' + fmt(c.g.giorni) + ' giorni con lead' : '', c.g.giorni ? (c.tot - c.g.senza) / c.g.giorni : null, 'rel'],
          c.picco()
        ];
      },
      piede: 'Dati letti dal foglio «LEAD TOTALE» (sola lettura). Prodotto: i nomi composti (x + y) contano nella categoria del primo prodotto; tutto ciò che non è FV, FV balcone, Clima, Caldaia o Batteria è in «Generico». I campi vuoti sono contati come «Non indicato».'
    },
    firmati: {
      id: 'firmati', titolo: 'Contratti firmati', unita: 'contratti firmati', colN: 'Contratti', tutte: 'Tutti i contratti firmati',
      titoloGiorno: 'Contratti firmati per {g} (data firma)', importo: true,
      filtri: FILTRI_BASE.concat([{ campo: 'consulente', nome: 'Consulente' }]),
      blocchi: [
        { voci: BLOCCHI_BASE },
        { voci: [{ campo: 'consulente', titolo: 'Consulente' }, { campo: 'segnalatore', titolo: 'Classifica segnalatori', classifica: true }] },
        {
          titolo: 'Stato pratica', voci: [
            { campo: 'sopralluogo', titolo: 'Esito sopralluogo', grafico: false },
            { campo: 'finanziaria', titolo: 'Esito finanziaria', grafico: false },
            { campo: 'installazione', titolo: 'Esito installazione', grafico: false }
          ]
        }
      ],
      kpi: function (c) {
        var conImporto = c.righe.filter(function (r) { return r.importo != null; }).length;
        var gg = c.righe.filter(function (r) { return r.giorni != null; }).map(function (r) { return r.giorni; });
        var med = mediana(gg);
        var media = gg.length ? gg.reduce(function (s, x) { return s + x; }, 0) / gg.length : null;
        return [
          ['Importo totale', euro(c.totEur), 'IVA inclusa', c.tot ? c.totEur : null, 'rel'],
          ['Valore medio contratto', conImporto ? euro(c.totEur / conImporto) : '–', conImporto ? 'IVA inclusa, su ' + fmt(conImporto) + ' contratti' : '', conImporto ? c.totEur / conImporto : null, 'rel'],
          c.leader('Prodotto principale', 'categoria'),
          c.leader('Ufficio leader', 'gruppo'),
          c.leader('Regione leader', 'regione'),
          c.leader('Consulente leader', 'consulente'),
          c.leader('Primo segnalatore', 'segnalatore'),
          ['Da lead a firma', med != null ? fmt(med, med % 1 ? 1 : 0) + ' giorni' : '–', med != null ? 'mediana · media ' + fmt(media, 1) + ' giorni' : '', med, 'relinv'],
          c.picco()
        ];
      },
      piede: 'Dati letti dal foglio «VENDITE» (sola lettura). Ogni riga del foglio è un contratto: sono contati tutti, compresi quelli con un esito KO e i clienti con due impianti. Importi IVA inclusa. Periodo riferito alla data di firma. Prodotto: stessa regola delle lead (nei nomi composti vale il primo prodotto). In pagina non ci sono nomi di clienti, codici fiscali o telefoni.'
    }
  };

  /* ---------- Pagine in attesa dei dati ---------- */
  var PAGINE_VUOTE = {
    firmati: { titolo: 'Contratti firmati', unita: 'contratti firmati' },
    consolidati: { titolo: 'Contratti consolidati', unita: 'contratti consolidati' },
    pagamenti: { titolo: 'Incassi e pagamenti', unita: 'incassi e pagamenti' }
  };

  function paginaVuota(id, p) {
    function chipsSpenti(voci) {
      return voci.map(function (v) { return '<button type="button" class="chip" disabled>' + v + '</button>'; }).join('');
    }
    function riga(nome, voci) {
      return '<div class="filtro-riga"><span class="filtro-nome">' + nome + '</span><div class="chips">' + chipsSpenti(voci) + '</div></div>';
    }
    function blocco(titolo) {
      return '<section class="blocco"><h2>' + titolo + '</h2><div class="grafico vuoto">In attesa dei dati</div>' +
        '<table><thead><tr><th scope="col">' + titolo + '</th><th scope="col" class="num">N.</th><th scope="col" class="num">%</th></tr></thead>' +
        '<tbody><tr><td class="nonind">–</td><td class="num">–</td><td class="num">–</td></tr></tbody></table></section>';
    }
    function kpi(nome) { return '<div><dt>' + nome + '</dt><dd>–</dd></div>'; }
    $('pag-' + id).innerHTML =
      '<h1>' + p.titolo + '</h1>' +
      '<p class="attesa">Pagina pronta ma ancora vuota: in attesa del collegamento del file dati e delle regole di calcolo.</p>' +
      '<div class="filtri" aria-label="Filtri (non ancora attivi)">' +
        riga('Periodo', ['Tutto', 'Ultimi 7 giorni', 'Ultimi 30 giorni', 'Questo mese', 'Mese scorso']) +
        riga('Prodotto', CATEGORIE) +
        riga('Ufficio', ['Tutti gli uffici']) +
        riga('Regione', ['Tutte le regioni']) +
        '<div class="filtro-riga filtro-azioni"><span class="filtro-nome"></span><button type="button" class="azzera" disabled>Azzera filtri</button></div>' +
      '</div>' +
      '<section class="totale"><div class="totale-num"><h2>Totale complessivo</h2><p class="numero-grande">–</p>' +
        '<p class="periodo">dal – al –</p><p class="selezione">Nessun dato collegato (' + p.unita + ')</p></div>' +
        '<dl class="kpi">' + kpi('Prodotto principale') + kpi('Ufficio leader') + kpi('Regione leader') + kpi('Media per giorno') + '</dl></section>' +
      '<section class="blocco"><h2>' + p.titolo + ' per giorno</h2><div class="grafico alto vuoto">In attesa dei dati</div></section>' +
      '<div class="tre">' + blocco('Prodotto') + blocco('Ufficio') + blocco('Regione') + '</div>';
  }

  /* ---------- Pagina PAGAMENTI: venduto, incassato da S.E. srl, uscite per persona, margine ---------- */
  var MESI = ['gen', 'feb', 'mar', 'apr', 'mag', 'giu', 'lug', 'ago', 'set', 'ott', 'nov', 'dic'];
  var COLORE_USCITE = '#fb923c';
  var COLORE_CONTRIBUTI = '#a78bfa'; // contributi: costo che non va in tasca al commerciale
  function meseTxt(ym) { return /^\d{4}-\d{2}$/.test(ym || '') ? MESI[+ym.slice(5) - 1] + ' ' + ym.slice(0, 4) : (ym || NON_IND); }
  function som(righe, campo) { return righe.reduce(function (s, r) { return s + (r[campo] || 0); }, 0); }
  function cella(tr, testo, classe) { var c = tr.insertCell(); if (classe) c.className = classe; c.textContent = testo; return c; }
  function ordini(n) { return fmt(n) + (n === 1 ? ' ordine' : ' ordini'); }

  function creaPagamenti(righeTutte) {
    var el = $('pag-pagamenti');
    var FILTRI = [
      { campo: 'mese', nome: 'Mese fattura', etichetta: meseTxt, perChiave: true },
      { campo: 'categoria', nome: 'Prodotto' },
      { campo: 'area', nome: 'Area' },
      { campo: 'segnalatore', nome: 'Segnalatore' },
      { campo: 'venditore', nome: 'Venditore' },
      { campo: 'stato', nome: 'Stato' }
    ];
    var sel = {}, charts = {}, mia = null;
    FILTRI.forEach(function (f) { sel[f.campo] = FSTATO.sel[f.campo] || new Set(); }); // «Prodotto» è il filtro condiviso
    function q(s) { return el.querySelector(s); }
    function tabella(nome, colonne) {
      return '<div class="scorri"><table data-t="' + nome + '"><thead><tr>' + colonne.map(function (c) {
        return '<th scope="col"' + (c[1] ? ' class="' + c[1] + '"' : '') + '>' + c[0] + '</th>';
      }).join('') + '</tr></thead><tbody></tbody></table></div>';
    }
    var COL_SINTESI = [['Ordini', 'num'], ['Venduto IVA incl.', 'num eur'], ['Incassato S.E.', 'num eur'], ['Uscite', 'num eur'], ['di cui contributi', 'num eur contributi'], ['Margine', 'num eur'], ['Incassato da definire', 'num eur']];

    var h = '<h1>Incassi e pagamenti</h1><search class="filtri" aria-label="Filtri">' +
      '<div class="filtro-riga"><span class="filtro-nome">Periodo · mese di fattura</span><div class="chips" data-r="periodo" role="group" aria-label="Periodo, riferito al mese di fattura"></div>' +
      '<div class="date"><label for="pagamenti-da">Dal</label><input type="date" id="pagamenti-da">' +
      '<label for="pagamenti-a">Al</label><input type="date" id="pagamenti-a"></div></div>';
    FILTRI.forEach(function (f) {
      h += '<div class="filtro-riga"><span class="filtro-nome">' + f.nome + '</span><div class="chips" data-f="' + f.campo + '" role="group" aria-label="' + f.nome + '"></div></div>';
    });
    h += '<div class="filtro-riga filtro-azioni"><span class="filtro-nome"></span><button type="button" class="azzera" data-r="azzera">Azzera filtri</button>' +
      '<span class="nota">Periodo = mesi di fattura toccati dalle date (il file non ha il giorno dell\'incasso). Ufficio e regione non sono nel file degli incassi: qui non si applicano. Più pulsanti attivi nella stessa riga = somma delle voci. Nessun pulsante attivo = tutte.</span></div></search>' +
      '<section class="totale"><div class="totale-num"><h2>Totale complessivo</h2><p class="numero-grande" data-r="totale">–</p>' +
      '<p class="importo-totale" data-r="importo"></p><p class="periodo" data-r="periodo-txt">dal – al –</p>' +
      '<p class="selezione" data-r="selezione" aria-live="polite"></p></div><dl class="kpi" data-r="kpi"></dl></section>' +
      '<section class="blocco"><h2>Incassato da S.E. srl per mese di fattura: uscite, margine e quota da definire</h2>' +
      '<div class="grafico alto"><canvas data-r="graf-mese" role="img" aria-label="Grafico: incassato per mese diviso in uscite, margine e quota da definire"></canvas></div>' +
      tabella('mese', [['Mese fattura', '']].concat(COL_SINTESI)) + '</section>' +
      '<h2 class="titolo-gruppo">Quanto spendiamo e per chi</h2>' +
      '<section class="blocco largo"><h2>Persone</h2>' +
      tabella('persone', [['Persona', ''], ['Ruolo', ''], ['Tipo di contratto', ''], ['Ordini', 'num'], ['Pagato', 'num eur'], ['Modalità', ''], ['Nota', '']]) + '</section>' +
      '<div class="tre"><section class="blocco largo"><h2>Modalità di pagamento</h2>' + tabella('modalita', [['Modalità', ''], ['Compensi', 'num'], ['%', 'num'], ['Importo', 'num eur']]) + '</section>' +
      '<section class="blocco largo"><h2>Tipo di contratto</h2>' + tabella('tipo', [['Ruolo · contratto', ''], ['Ordini', 'num'], ['%', 'num'], ['Importo', 'num eur']]) + '</section></div>' +
      '<h2 class="titolo-gruppo">Venduto, incassato, uscite e margine</h2>' +
      '<div class="tre"><section class="blocco largo"><h2>Prodotto</h2>' + tabella('categoria', [['Prodotto', '']].concat(COL_SINTESI)) + '</section>' +
      '<section class="blocco largo"><h2>Area</h2>' + tabella('area', [['Area', '']].concat(COL_SINTESI)) + '</section></div>' +
      '<section class="blocco largo"><h2>Dettaglio ordini</h2>' +
      tabella('dettaglio', [['Riga', 'num'], ['Mese fattura', ''], ['Data firma', ''], ['Prodotto', ''], ['Area', ''], ['Venduto IVA incl.', 'num eur'], ['Incassato S.E.', 'num eur'],
        ['Segnalatore', ''], ['Contratto', ''], ['Compenso segn.', 'num eur'], ['Modalità', ''], ['Venditore', ''], ['Compenso vend.', 'num eur'], ['Contributi', 'num eur contributi'], ['Uscite', 'num eur'], ['Margine', 'num eur']]) + '</section>' +
      '<p class="piede">Dati letti dal foglio «Riepilogo Totale» (sola lettura). Venduto = totale ordine IVA inclusa. Incassato da S.E. srl = gettone di vendita, imponibile IVA esclusa. ' +
      'Uscite = compenso segnalatore (colonna Z) più compenso venditore (colonna AJ) più contributi del segnalatore (colonna AA, in viola: costo che non va in tasca al commerciale); le celle vuote o in errore (#N/D) sono ignorate. Margine = gettone imponibile meno uscite. ' +
      'Gli ordini «incassati, da pagare alle persone» hanno il margine ancora in errore nel file: le loro uscite già scritte sono contate, il margine resta fuori dai totali finché il file non lo calcola. ' +
      'In pagina non ci sono nomi di clienti né codici ordine.</p>';
    el.innerHTML = h; barraFiltri(el);
    var conta = contatore(q('.totale'));

    // Clic su un mese del grafico = stesso effetto del pulsante del filtro Periodo.
    function alterna(campo, chiave) {
      var set = sel[campo];
      if (set.has(chiave)) set.delete(chiave); else set.add(chiave);
      Array.prototype.forEach.call(el.querySelectorAll('[data-f="' + campo + '"] .chip[data-valore]'), function (b) {
        b.setAttribute('aria-pressed', String(set.has(b.dataset.valore)));
      });
      applica();
    }
    function corpo(nome) { var tb = q('[data-t="' + nome + '"] tbody'); tb.textContent = ''; return tb; }
    function riepilogo(righe) {
      var def = righe.filter(function (r) { return !r.daDefinire; });
      var att = righe.filter(function (r) { return r.daDefinire; });
      return {
        n: righe.length, nDef: def.length, nAtt: att.length,
        venduto: som(righe, 'venduto'), gettone: som(righe, 'gettone'), gettDef: som(def, 'gettone'), gettAtt: som(att, 'gettone'),
        seg: som(righe, 'segCompenso'), ven: som(righe, 'venCompenso'), uscite: som(righe, 'uscita'), contr: som(righe, 'contributi'), margine: som(def, 'margine'),
        comp: som(righe, 'uscita') - som(righe, 'contributi'),
        restoAtt: som(att, 'gettone') - som(att, 'uscita')
      };
    }
    function gruppi(righe, campo) {
      var m = new Map();
      righe.forEach(function (r) { if (!m.has(r[campo])) m.set(r[campo], []); m.get(r[campo]).push(r); });
      return Array.from(m.keys()).map(function (k) { var t = riepilogo(m.get(k)); t.chiave = k; return t; });
    }
    function rigaSintesi(tb, etichetta, t, classe) {
      var tr = tb.insertRow(); if (classe) tr.className = classe;
      cella(tr, etichetta);
      cella(tr, fmt(t.n), 'num'); cella(tr, euro(t.venduto), 'num eur'); cella(tr, euro(t.gettone), 'num eur');
      cella(tr, euro(t.uscite), 'num eur'); cella(tr, t.contr ? euro(t.contr) : '–', 'num eur contributi'); cella(tr, t.nDef ? euro(t.margine) : 'da definire', 'num eur');
      cella(tr, t.nAtt ? euro(t.gettAtt) : '–', 'num eur');
    }
    function sintesi(nome, righe, campo, etichetta, perChiave) {
      var dati = gruppi(righe, campo).sort(function (a, b) {
        return perChiave ? String(a.chiave).localeCompare(String(b.chiave)) : b.gettone - a.gettone;
      });
      var tb = corpo(nome);
      dati.forEach(function (t) { rigaSintesi(tb, etichetta ? etichetta(t.chiave) : t.chiave, t); });
      rigaSintesi(tb, 'Totale', riepilogo(righe), 'riga-totale');
      return dati;
    }

    function persone(righe) {
      var m = new Map();
      function voce(nome, ruolo) {
        var k = ruolo + '|' + nome, v = m.get(k);
        if (!v) { v = { nome: nome, ruolo: ruolo, contr: 0, ordini: 0, pagato: 0, daPagare: 0, attesa: 0, comeVenditore: 0, tipi: new Set(), modi: new Set() }; m.set(k, v); }
        return v;
      }
      righe.forEach(function (r) {
        var s = voce(r.segnalatore, 'Segnalatore'), v = voce(r.venditore, 'Venditore');
        s.ordini++; v.ordini++;
        if (r.daDefinire) { if (r.segCompenso == null) s.attesa++; if (r.venCompenso == null) v.attesa++; }
        if (r.segTipo) s.tipi.add(r.segTipo);
        if (r.venTipo) v.tipi.add(r.venTipo);
        s.contr += r.contributi || 0;
        s.pagato += r.segCompenso || 0; v.pagato += r.venCompenso || 0;
        if (r.segCompenso > 0 && r.segModalita) s.modi.add(r.segModalita);
        if (r.venCompenso > 0 && r.venModalita) v.modi.add(r.venModalita);
        if (r.segMese === 'DA PAGARE') s.daPagare += r.segCalcolato || 0;
        if (!(r.segCompenso > 0) && r.segnalatore === r.venditore && r.venCompenso > 0) s.comeVenditore++;
      });
      var tb = corpo('persone');
      Array.from(m.values()).sort(function (a, b) {
        return b.pagato - a.pagato || b.daPagare - a.daPagare || b.ordini - a.ordini || a.nome.localeCompare(b.nome, 'it');
      }).forEach(function (p) {
        var note = [];
        if (p.daPagare > 0) note.push('Da pagare: ' + euro(p.daPagare));
        if (p.attesa) note.push(ordini(p.attesa) + (p.attesa === 1 ? ' incassato' : ' incassati') + ', compenso da definire');
        if (p.comeVenditore) note.push('Compenso pagato come venditore');
        if (p.contr > 0) note.push('Contributi (costo, non in tasca): ' + euro(p.contr));
        if (!p.pagato && !note.length) note.push('Nessun compenso previsto');
        var tr = tb.insertRow();
        cella(tr, p.nome); cella(tr, p.ruolo); cella(tr, Array.from(p.tipi).join(', ') || '–');
        cella(tr, fmt(p.ordini), 'num'); cella(tr, euro(p.pagato), 'num eur' + (p.pagato ? '' : ' zero'));
        cella(tr, Array.from(p.modi).join(', ') || '–'); cella(tr, note.join(' · '), 'nonind');
      });
    }

    function compensi(righe) {
      // Un compenso = una voce segnalatore o venditore di un ordine con uscite definite (anche a zero).
      var modi = new Map(), tipi = new Map(), totN = 0, totEur = 0;
      function somma(m, k, eur) { var v = m.get(k); if (!v) { v = { chiave: k, n: 0, eur: 0 }; m.set(k, v); } v.n++; v.eur += eur; }
      righe.forEach(function (r) {
        [['Segnalatore', r.segTipo, r.segCompenso, r.segModalita], ['Venditore', r.venTipo, r.venCompenso, r.venModalita]].forEach(function (c) {
          if (r.daDefinire && c[2] == null) return;
          c[2] = c[2] || 0;
          totN++; totEur += c[2];
          somma(modi, c[2] > 0 ? (c[3] || NON_IND) : 'Nessun compenso (zero)', c[2]);
          somma(tipi, c[0] + ' · ' + (c[1] || NON_IND), c[2]);
        });
      });
      [['modalita', modi], ['tipo', tipi]].forEach(function (t) {
        var tb = corpo(t[0]);
        Array.from(t[1].values()).sort(function (a, b) { return b.eur - a.eur || b.n - a.n; }).forEach(function (d) {
          var tr = tb.insertRow();
          cella(tr, d.chiave); cella(tr, fmt(d.n), 'num'); cella(tr, perc(d.eur, totEur), 'num'); cella(tr, euro(d.eur), 'num eur' + (d.eur ? '' : ' zero'));
        });
      });
    }

    function dettaglio(righe) {
      var tb = corpo('dettaglio');
      righe.slice().sort(function (a, b) { return String(a.mese).localeCompare(String(b.mese)) || a.riga - b.riga; }).forEach(function (r) {
        var tr = tb.insertRow(), att = r.daDefinire;
        cella(tr, fmt(r.riga), 'num'); cella(tr, meseTxt(r.mese)); cella(tr, r.dataFirma ? formatData(r.dataFirma) : '–');
        cella(tr, r.categoria); cella(tr, r.area);
        cella(tr, euro(r.venduto || 0), 'num eur'); cella(tr, euro(r.gettone || 0), 'num eur');
        cella(tr, r.segnalatore); cella(tr, r.segTipo || '–');
        var segND = att && r.segCompenso == null, venND = att && r.venCompenso == null;
        var seg = segND ? 'da definire' : euro(r.segCompenso || 0);
        if (!att && r.segMese === 'DA PAGARE') seg += ' (da pagare ' + euro(r.segCalcolato || 0) + ')';
        cella(tr, seg, 'num eur' + (r.segCompenso > 0 ? '' : ' zero'));
        cella(tr, segND ? '–' : (r.segCompenso > 0 ? (r.segModalita || '–') : (r.segMese === 'DA PAGARE' ? 'DA PAGARE' : 'NESSUNA')));
        cella(tr, r.venditore);
        cella(tr, venND ? 'da definire' : euro(r.venCompenso || 0), 'num eur' + (r.venCompenso > 0 ? '' : ' zero'));
        cella(tr, r.contributi > 0 ? euro(r.contributi) : '–', 'num eur contributi');
        cella(tr, euro(r.uscita || 0), 'num eur');
        cella(tr, att ? 'da definire' : euro(r.margine || 0), 'num eur' + (att ? ' zero' : ''));
      });
    }

    function grafico(mesi) {
      if (charts.mese) charts.mese.destroy();
      function serie(nome, campo, colore) { return { label: nome, data: mesi.map(function (t) { return Math.round(t[campo] * 100) / 100; }), backgroundColor: sfum(colore, false), borderColor: 'rgba(255, 255, 255, .18)', borderWidth: 1, borderRadius: 5 }; }
      charts.mese = new Chart(q('[data-r="graf-mese"]'), {
        type: 'bar',
        data: {
          labels: mesi.map(function (t) { return meseTxt(t.chiave); }),
          datasets: [serie('Compensi alle persone', 'comp', COLORE_USCITE), serie('Contributi', 'contr', COLORE_CONTRIBUTI), serie('Margine', 'margine', COLORE), serie('Incassato, margine da definire', 'restoAtt', COLORE_ND)]
        },
        options: Object.assign({}, baseOpt, {
          onClick: function (ev, els) {
            if (!els.length) return;
            var k = mesi[els[0].index].chiave;
            setTimeout(function () { alterna('mese', k); }, 0);
          },
          onHover: function (ev, els) { if (ev.native && ev.native.target) ev.native.target.style.cursor = els.length ? 'pointer' : ''; },
          plugins: { legend: { position: 'bottom' }, tooltip: { callbacks: { label: function (c) { return c.dataset.label + ': ' + euro(c.parsed.y); } } } },
          scales: { x: { stacked: true, grid: { display: false } }, y: { stacked: true, beginAtZero: true, ticks: { callback: function (v) { return fmt(v) + ' €'; } } } }
        })
      });
    }

    // mese (facoltativo): sostituisce il filtro Periodo con quel solo mese, per il confronto con il mese precedente.
    function filtra(mese) {
      var per = mese ? null : sintPeriodo(); // periodo condiviso: mesi di fattura da «dal» ad «al»
      return righeTutte.filter(function (r) {
        if (per && (per.da || per.a)) {
          if (!/^\d{4}-\d{2}$/.test(r.mese || '')) return false;
          if (per.da && r.mese < per.da.slice(0, 7)) return false;
          if (per.a && r.mese > per.a.slice(0, 7)) return false;
        }
        for (var i = 0; i < FILTRI.length; i++) {
          var set = sel[FILTRI[i].campo];
          if (mese && FILTRI[i].campo === 'mese') { if (r.mese !== mese) return false; continue; }
          if (set.size && !set.has(r[FILTRI[i].campo])) return false;
        }
        return true;
      });
    }

    function applica() {
      mia = firmaFiltri();
      conta.ferma();
      var righe = filtra(), t = riepilogo(righe);
      cifreScrivi(q('[data-r="totale"]'), fmt(t.n));
      q('[data-r="importo"]').textContent = 'ordini · venduto ' + euro(t.venduto) + ' IVA inclusa';
      var firme = righe.filter(function (r) { return r.dataFirma; }).map(function (r) { return r.dataFirma; }).sort();
      var mesi = righe.filter(function (r) { return /^\d{4}-\d{2}$/.test(r.mese || ''); }).map(function (r) { return r.mese; }).sort();
      q('[data-r="periodo-txt"]').textContent = firme.length ? 'firme dal ' + formatData(firme[0]) + ' al ' + formatData(firme[firme.length - 1]) : 'nessun dato con questi filtri';
      q('[data-r="selezione"]').textContent = (mesi.length ? 'Inviti a fatturare da ' + meseTxt(mesi[0]) + ' a ' + meseTxt(mesi[mesi.length - 1]) + ' · ' : '') +
        (righe.length === righeTutte.length ? 'tutti gli ordini, nessun filtro attivo' : ordini(righe.length) + ' su ' + fmt(righeTutte.length) + ' (filtri attivi)');
      var daPag = righe.filter(function (r) { return !r.daDefinire && r.segMese === 'DA PAGARE'; });
      var suDef = t.nDef ? 'su ' + ordini(t.nDef) + ' con margine definito' : '';
      var kpi = [
        ['Venduto', euro(t.venduto), 'IVA inclusa', 'venduto', 'rel'],
        ['Incassato da S.E. srl', euro(t.gettone), 'gettone IVA esclusa · ' + perc(t.gettone, t.venduto) + ' del venduto', 'gettone', 'rel'],
        ['Uscite totali', euro(t.uscite), perc(t.uscite, t.gettone) + ' del gettone · segnalatori + venditori + contributi', 'uscite', 'relinv'],
        ['Uscite segnalatori', euro(t.seg), perc(t.seg, t.uscite) + ' delle uscite'],
        ['Uscite venditori', euro(t.ven), perc(t.ven, t.uscite) + ' delle uscite'],
        ['Contributi', euro(t.contr), 'costo che non va ai commerciali · ' + perc(t.contr, t.uscite) + ' delle uscite', null, null, 'contributi'],
        ['Margine S.E. srl', t.nDef ? euro(t.margine) : 'da definire', t.nDef ? perc(t.margine, t.gettDef) + ' del gettone, ' + suDef : '', 'margine', 'rel'],
        ['Incassato, da pagare alle persone', euro(t.gettAtt), t.nAtt ? ordini(t.nAtt) + ': margine da definire' : 'nessun ordine in attesa'],
        ['Segnalatori da pagare', euro(som(daPag, 'segCalcolato')), daPag.length ? ordini(daPag.length) + ' segnati «DA PAGARE»' : 'nessuno']
      ];
      var dl = q('[data-r="kpi"]');
      dl.textContent = '';
      // Confronto con il mese precedente: solo quando nel filtro Periodo è scelto un solo mese.
      var soli = Array.from(sel.mese), mp = soli.length === 1 && /^\d{4}-\d{2}$/.test(soli[0]) ? spostaMese(soli[0] + '-01', -1).slice(0, 7) : null;
      var tp = mp ? riepilogo(filtra(mp)) : null, code = [];
      kpi.forEach(function (k) {
        var div = document.createElement('div');
        if (k[5]) div.className = k[5];
        var definito = k[3] !== 'margine' || (tp && t.nDef && tp.nDef);
        var conf = tp && tp.n && k[3] && definito ? variazione(t[k[3]], tp[k[3]], k[4]) : null;
        if (conf) code.push([div, conf, ' su ' + meseTxt(mp) + ' (' + euro(tp[k[3]]) + ')']);
        var dt = document.createElement('dt'); dt.textContent = k[0]; div.appendChild(dt);
        var dd = document.createElement('dd'); dd.textContent = k[1]; div.appendChild(dd);
        if (k[2]) { var s = document.createElement('dd'); s.className = 'sotto'; s.textContent = k[2]; div.appendChild(s); }
        dl.appendChild(div);
      });
      code.forEach(function (x) { aggiungiDelta(x[0], x[1], x[2]); });
      grafico(sintesi('mese', righe, 'mese', meseTxt, true));
      persone(righe); compensi(righe);
      sintesi('categoria', righe, 'categoria'); sintesi('area', righe, 'area');
      dettaglio(righe);
    }

    FILTRI.forEach(function (f) {
      var cont = q('[data-f="' + f.campo + '"]');
      var voci = aggrega(righeTutte, f.campo, 'n');
      if (f.perChiave) voci.sort(function (a, b) { return String(a.chiave).localeCompare(String(b.chiave)); });
      voci.forEach(function (v) {
        var b = chip(f.etichetta ? f.etichetta(v.chiave) : v.chiave, v.n);
        b.dataset.valore = v.chiave;
        b.setAttribute('aria-pressed', String(sel[f.campo].has(v.chiave)));
        b.addEventListener('click', function () {
          var set = sel[f.campo];
          if (set.has(v.chiave)) set.delete(v.chiave); else set.add(v.chiave);
          b.setAttribute('aria-pressed', String(set.has(v.chiave)));
          applica();
        });
        cont.appendChild(b);
      });
    });
    // Periodo condiviso (stessi pulsanti delle altre schede): qui vale sul mese di fattura.
    var cp = q('[data-r="periodo"]'), inDa = $('pagamenti-da'), inA = $('pagamenti-a');
    function sincronizzaPeriodo() {
      inDa.value = FSTATO.da; inA.value = FSTATO.a;
      Array.prototype.forEach.call(cp.querySelectorAll('[data-preset]'), function (b) { b.setAttribute('aria-pressed', String(FSTATO.preset === b.dataset.preset)); });
    }
    var anni = Array.from(new Set(righeTutte.filter(function (r) { return /^\d{4}-/.test(r.mese || ''); }).map(function (r) { return r.mese.slice(0, 4); }))).sort();
    [['tutto', 'Tutto'], ['7g', 'Ultimi 7 giorni'], ['30g', 'Ultimi 30 giorni'], ['mese', 'Questo mese'], ['mesescorso', 'Mese scorso']]
      .concat(anni.map(function (a) { return [a, a]; })).forEach(function (p) {
        var b = chip(p[1]);
        b.dataset.preset = p[0];
        b.addEventListener('click', function () {
          var i = intervalloPreset(p[0]);
          FSTATO.preset = p[0]; FSTATO.da = i[0]; FSTATO.a = i[1];
          sincronizzaPeriodo(); applica();
        });
        cp.appendChild(b);
      });
    [inDa, inA].forEach(function (inp) {
      inp.addEventListener('change', function () {
        FSTATO.da = inDa.value; FSTATO.a = inA.value;
        FSTATO.preset = (inDa.value || inA.value) ? 'personalizzato' : 'tutto';
        sincronizzaPeriodo(); applica();
      });
    });
    sincronizzaPeriodo();
    q('[data-r="azzera"]').addEventListener('click', function () {
      azzeraFiltri(); // anche ufficio e regione condivisi: qui compaiono solo come chip spenti
      FILTRI.forEach(function (f) { sel[f.campo].clear(); });
      Array.prototype.forEach.call(el.querySelectorAll('.chip[data-valore]'), function (b) { b.setAttribute('aria-pressed', 'false'); });
      sincronizzaPeriodo(); applica(); mostraNonApplicati('pagamenti');
    });
    applica();
    return {
      righe: righeTutte, applica: applica, riepilogo: riepilogo,
      mostrata: function () {
        if (mia !== firmaFiltri()) { // periodo o «Prodotto» cambiati in un'altra scheda
          sincronizzaPeriodo();
          Array.prototype.forEach.call(el.querySelectorAll('[data-f="categoria"] .chip[data-valore]'), function (b) { b.setAttribute('aria-pressed', String(sel.categoria.has(b.dataset.valore))); });
          applica();
        }
        Object.keys(charts).forEach(function (k) { charts[k].resize(); });
        mostraNonApplicati('pagamenti');
      }
    };
  }

  // Accordo: queste persone non hanno compensi diretti sulle vendite, quindi il loro compenso non e' mai "da definire": e' zero.
  var SENZA_COMPENSO = ['CANNIZZARO MARCO', "GIOSUE' GIACOMO", 'NONNARI LUCIA FRANCESCA'];
  function senzaCompensi(dati) {
    dati.righe.forEach(function (r) {
      if (!r.daDefinire) return;
      if (r.segCompenso == null && SENZA_COMPENSO.indexOf(r.segnalatore) >= 0) {
        r.segCompenso = 0; r.segCalcolato = 0; r.segTipo = r.segTipo || 'NESSUNO'; r.segMese = r.segMese || 'MAI'; r.segModalita = 'NESSUNA';
      }
      if (r.venCompenso == null && SENZA_COMPENSO.indexOf(r.venditore) >= 0) {
        r.venCompenso = 0; r.venTipo = r.venTipo || 'NESSUNO'; r.venMese = r.venMese || 'MAI';
      }
      if (r.segCompenso != null && r.venCompenso != null) { // ora l'ordine e' completo: calcolo uscita e margine
        r.daDefinire = false;
        r.uscita = (r.segCompenso || 0) + (r.venCompenso || 0) + (r.contributi || 0);
        r.margine = (r.gettone || 0) - r.uscita;
      }
    });
  }

  function collegaPagamenti(dati) {
    senzaCompensi(dati);
    dati.righe.forEach(function (r) {
      r.categoria = categoriaProdotto(r.prodotto);
      r.stato = r.daDefinire ? 'Incassato, margine da definire' : 'Margine definito';
      if (!r.mese) r.mese = NON_IND;
    });
    AGGIORNAMENTI.pagamenti = dati.ultimoAggiornamento;
    PAGINE.pagamenti = creaPagamenti(dati.righe);
    if (dati.righe.length !== dati.totaleRighe) {
      errore('Attenzione (Incassi e pagamenti): le righe lette (' + fmt(dati.righe.length) + ') non coincidono con il totale dichiarato (' + fmt(dati.totaleRighe) + ').');
    }
    if (paginaAttiva === 'pagamenti') { mostraAggiornamento(); PAGINE.pagamenti.mostrata(); }
    CONS.pagamenti = dati.righe; collegaConsolidati(); // seconda riga dei consolidati: provvigioni S.E. srl
    collegaKpi(); // il gettone atteso dei KPI usa la quota media del gettone sul venduto
    aggiornaSintesi();
  }

  /* ---------- Pagina CONTRATTI CONSOLIDATI: quattro dati macro sui contratti firmati ---------- */
  // Lo stato di ogni contratto è calcolato da estrai_vendite.ps1 (colonna «DA CONSIDERARE CONSOLIDATO» + esito installazione).
  var STATI_CONS = [['ko', 'Certi in KO'], ['pagato', 'Certi in OK e incassati'], ['daIncassare', 'Certi in OK da incassare'], ['lavorazione', 'In lavorazione']];
  // Scenari sulla lavorazione, scelta del titolare: 5% (predefinito), 8%, 10%. Elenco unico per Contratti consolidati e KPI Sales (vedi INTEGRATION.md).
  var SCENARI_CONS = [5, 8, 10]; // quota della lavorazione che si stima pagata a S.E. srl
  var CONS = { vendite: null, pagamenti: null, scenario: 5, sel: new Set() }; // i due file arrivano separati: la pagina si ridisegna quando arriva ciascuno
  // Barra filtri condivisa (periodo, prodotto, ufficio, regione): html + collegamento allo stato FSTATO.
  // prefisso = id dei campi data (prefisso-da / prefisso-a); ridisegna(foco) ricostruisce la scheda sullo stato nuovo.
  function htmlFiltriCondivisi(prefisso) {
    return '<div class="filtro-riga"><span class="filtro-nome">Periodo</span><div class="chips" data-r="periodo" role="group" aria-label="Periodo"></div>' +
      '<div class="date"><label for="' + prefisso + '-da">Dal</label><input type="date" id="' + prefisso + '-da">' +
      '<label for="' + prefisso + '-a">Al</label><input type="date" id="' + prefisso + '-a"></div></div>' +
      ['categoria', 'gruppo', 'regione'].map(function (k) {
        return '<div class="filtro-riga"><span class="filtro-nome">' + FILTRI_NOMI[k] + '</span><div class="chips" data-f="' + k + '" role="group" aria-label="' + FILTRI_NOMI[k] + '"></div></div>';
      }).join('');
  }
  function collegaFiltriCondivisi(el, righeTutte, ridisegna, prefisso) {
    var cp = el.querySelector('[data-r="periodo"]'), inDa = $(prefisso + '-da'), inA = $(prefisso + '-a');
    inDa.value = FSTATO.da; inA.value = FSTATO.a;
    var anni = Array.from(new Set(righeTutte.filter(function (r) { return r.data; }).map(function (r) { return r.data.slice(0, 4); }))).sort();
    [['tutto', 'Tutto'], ['7g', 'Ultimi 7 giorni'], ['30g', 'Ultimi 30 giorni'], ['mese', 'Questo mese'], ['mesescorso', 'Mese scorso']]
      .concat(anni.map(function (a) { return [a, a]; })).forEach(function (p) {
        var b = chip(p[1]);
        b.dataset.preset = p[0]; b.setAttribute('aria-pressed', String(FSTATO.preset === p[0]));
        b.addEventListener('click', function () {
          var i = intervalloPreset(p[0]);
          FSTATO.preset = p[0]; FSTATO.da = i[0]; FSTATO.a = i[1];
          ridisegna('[data-preset="' + p[0] + '"]');
        });
        cp.appendChild(b);
      });
    [inDa, inA].forEach(function (inp) {
      inp.addEventListener('change', function () {
        FSTATO.da = inDa.value; FSTATO.a = inA.value;
        FSTATO.preset = (inDa.value || inA.value) ? 'personalizzato' : 'tutto';
        ridisegna('#' + inp.id);
      });
    });
    ['categoria', 'gruppo', 'regione'].forEach(function (k) {
      var cont = el.querySelector('[data-f="' + k + '"]'), set = FSTATO.sel[k], voci = aggrega(righeTutte, k, 'n');
      if (k === 'categoria') voci = CATEGORIE.map(function (c) { var t = voci.filter(function (d) { return d.chiave === c; })[0]; return { chiave: c, n: t ? t.n : 0 }; });
      if (k === 'gruppo') MACRO_UFFICI.forEach(function (m) {
        var pres = m.voci.filter(function (c) { return voci.some(function (v) { return v.chiave === c; }); });
        var b = chip(m.nome, voci.reduce(function (t, v) { return pres.indexOf(v.chiave) >= 0 ? t + v.n : t; }, 0));
        b.classList.add('macro'); b.dataset.membri = JSON.stringify(pres);
        b.dataset.tip = 'Comprende: ' + m.voci.join(', ');
        b.setAttribute('aria-label', m.nome + '. Comprende: ' + m.voci.join(', '));
        b.setAttribute('aria-pressed', String(pres.length > 0 && pres.every(function (v) { return set.has(v); })));
        b.addEventListener('click', function () {
          var tutti = pres.length > 0 && pres.every(function (v) { return set.has(v); });
          pres.forEach(function (v) { if (tutti) set.delete(v); else set.add(v); });
          ridisegna('[data-f="gruppo"] .chip.macro');
        });
        cont.appendChild(b);
      });
      var aperta = false;
      voci.forEach(function (v, i) {
        var b = chip(v.chiave, v.n);
        b.dataset.valore = v.chiave; b.setAttribute('aria-pressed', String(set.has(v.chiave)));
        if (i >= CHIP_VISIBILI) { b.classList.add('extra'); if (set.has(v.chiave)) aperta = true; }
        b.addEventListener('click', function () {
          if (set.has(v.chiave)) set.delete(v.chiave); else set.add(v.chiave);
          ridisegna('[data-f="' + k + '"] .chip[data-valore="' + v.chiave.replace(/["\\]/g, '\\$&') + '"]');
        });
        cont.appendChild(b);
      });
      if (voci.length > CHIP_VISIBILI) {
        var piu = chip('Mostra tutti (' + voci.length + ')');
        piu.classList.add('altro'); piu.removeAttribute('aria-pressed');
        piu.setAttribute('aria-expanded', String(aperta));
        if (aperta) { cont.classList.add('aperta'); piu.firstChild.nodeValue = 'Mostra meno'; }
        piu.addEventListener('click', function () {
          var a = cont.classList.toggle('aperta');
          piu.setAttribute('aria-expanded', String(a));
          piu.firstChild.nodeValue = a ? 'Mostra meno' : 'Mostra tutti (' + voci.length + ')';
        });
        cont.appendChild(piu);
      }
    });
  }
  function creaConsolidati(righeTutte, pag) {
    // Filtro Venditore (colonna consulente del foglio VENDITE): a ogni clic la pagina si ridisegna sui soli contratti dei venditori scelti.
    var el = $('pag-consolidati'), NESSUNO = 'Non indicato';
    function nomeVend(r) { return r.consulente || NESSUNO; }
    if (CONS.sel.size && !righeTutte.some(function (r) { return CONS.sel.has(nomeVend(r)); })) CONS.sel.clear(); // venditore non piu' presente nei dati
    // Filtri condivisi (periodo = data di firma, prodotto, ufficio, regione) e poi il venditore: si combinano.
    var per = sintPeriodo(), mia = firmaFiltri();
    var righeF = sintSel(righeTutte, per.da, per.a, false);
    var righe = CONS.sel.size ? righeF.filter(function (r) { return CONS.sel.has(nomeVend(r)); }) : righeF;
    var attivi = CONS.sel.size || mia !== firmaFiltri.vuota;
    var tot = righe.length, totEur = som(righe, 'importo');
    var h = '<h1>Contratti consolidati</h1><search class="filtri" aria-label="Filtri">' +
      '<div class="filtro-riga"><span class="filtro-nome">Periodo</span><div class="chips" data-r="periodo" role="group" aria-label="Periodo"></div>' +
      '<div class="date"><label for="consolidati-da">Dal</label><input type="date" id="consolidati-da">' +
      '<label for="consolidati-a">Al</label><input type="date" id="consolidati-a"></div></div>' +
      ['categoria', 'gruppo', 'regione'].map(function (k) {
        return '<div class="filtro-riga"><span class="filtro-nome">' + FILTRI_NOMI[k] + '</span><div class="chips" data-f="' + k + '" role="group" aria-label="' + FILTRI_NOMI[k] + '"></div></div>';
      }).join('') +
      '<div class="filtro-riga"><span class="filtro-nome">Venditore</span><div class="chips" data-f="consulente" role="group" aria-label="Venditore"></div></div>' +
      '<div class="filtro-riga filtro-azioni"><span class="filtro-nome"></span><button type="button" class="azzera" data-r="cons-azzera"' + (attivi ? '' : ' disabled') + '>Azzera filtri</button>' +
      '<span class="nota">Più pulsanti attivi nella stessa riga = somma delle voci. Nessun pulsante attivo = tutte. I filtri valgono su tutte le schede.</span></div></search>' +
      '<section class="totale"><div class="totale-num"><h2>Contratti firmati</h2>' +
      '<p class="numero-grande">' + fmt(tot) + '</p><p class="importo-totale">contratti firmati · ' + euro(totEur) + ' IVA inclusa</p>' +
      '<p class="selezione" data-r="cons-sel" aria-live="polite"></p></div><dl class="kpi macro">';
    STATI_CONS.forEach(function (s) {
      var g = righe.filter(function (r) { return r.stato === s[0]; }), eur = som(g, 'importo');
      h += '<div class="stato-' + s[0] + '"><dt>' + s[1] + '</dt><dd>' + fmt(g.length) + (g.length === 1 ? ' contratto' : ' contratti') + '</dd><dd>' + euro(eur) + '</dd>' +
        '<dd class="sotto">' + perc(eur, totEur) + ' del venduto · ' + perc(g.length, tot) + ' dei contratti</dd></div>';
    });
    h += '</dl></section>';
    // Seconda riga: importi provvigionali per S.E. srl delle quattro famiglie (stima).
    // Gettone = venduto x quota media del gettone sul venduto (tutti gli ordini del file provvigioni).
    // Costi = gettone x quota media delle uscite sul gettone, calcolata sui soli ordini conclusi (margine definito).
    var notaProv = '', previsione = null;
    if (pag && pag.length) {
      var concl = pag.filter(function (r) { return !r.daDefinire; });
      var qGett = som(pag, 'venduto') ? som(pag, 'gettone') / som(pag, 'venduto') : 0;
      var qCosti = som(concl, 'gettone') ? som(concl, 'uscita') / som(concl, 'gettone') : 0;
      // Gettone atteso: KO esclusi. Incassati e da incassare contano per intero, la lavorazione per la quota dello scenario scelto (5%, 8%, 10%).
      var nKo = righe.filter(function (r) { return r.stato === 'ko'; }).length;
      h += '<section class="totale"><div class="totale-num"><h2>Gettone atteso, KO esclusi</h2>' +
        '<p class="numero-grande" data-r="prev-tot"></p><p class="importo-totale" data-r="prev-sotto"></p>' +
        '<p class="importo-totale" style="color:#8a8a8a">' + fmt(nKo) + ' KO, esclusi dal calcolo</p>' +
        '<div class="filtro-riga scenario"><span class="filtro-nome">Lavorazione pagata al</span><div class="chips" data-r="prev-scen" role="group" aria-label="Scenario sulla lavorazione">' +
        SCENARI_CONS.map(function (p) { return '<button type="button" class="chip" data-scenario="' + p + '">' + p + '%</button>'; }).join('') +
        '</div></div></div><dl class="kpi macro" data-r="prev-kpi"></dl></section>';
      previsione = function () {
        var imp = function (st) { return som(righe.filter(function (r) { return r.stato === st; }), 'importo') * qGett; };
        var q = CONS.scenario / 100, voci = [
          ['pagato', 'Certi in OK e incassati', imp('pagato')],
          ['daIncassare', 'Certi in OK da incassare', imp('daIncassare')],
          ['lavorazione', 'In lavorazione · pagata al ' + CONS.scenario + '%', imp('lavorazione') * q]
        ];
        var g = voci.reduce(function (a, v) { return a + v[2]; }, 0);
        el.querySelector('[data-r="prev-tot"]').textContent = euro(g);
        el.querySelector('[data-r="prev-sotto"]').textContent = 'gettone IVA esclusa · costi ' + euro(g * qCosti) + ' · margine ' + euro(g * (1 - qCosti));
        el.querySelector('[data-r="prev-kpi"]').innerHTML = voci.map(function (v) {
          return '<div class="stato-' + v[0] + '"><dt>' + v[1] + '</dt><dd class="voce"><span>Gettone</span>' + euro(v[2]) + '</dd>' +
            '<dd class="voce"><span>Costi provvigioni</span>' + euro(v[2] * qCosti) + '</dd><dd class="voce"><span>Margine</span>' + euro(v[2] * (1 - qCosti)) + '</dd></div>';
        }).join('');
        Array.prototype.forEach.call(el.querySelectorAll('[data-scenario]'), function (b) { b.setAttribute('aria-pressed', String(+b.dataset.scenario === CONS.scenario)); });
      };
      notaProv = 'Gettone atteso: incassati e da incassare contati per intero, KO esclusi (solo conteggio), lavorazione contata per la quota dello scenario scelto (5% predefinito, 8% o 10% del suo gettone). ' +
        'Provvigioni S.E. srl: importi stimati, non letti contratto per contratto. Gettone = ' + perc(qGett, 1) + ' del venduto IVA inclusa ' +
        '(quota media del file provvigioni, ' + fmt(pag.length) + ' ordini). Costi provvigioni = ' + perc(qCosti, 1) + ' del gettone: media delle uscite ' +
        '(segnalatori + venditori) sui ' + fmt(concl.length) + ' ordini conclusi, cioè con margine definito. Margine = gettone meno costi. ' +
        'Gli importi reali degli ordini già incassati sono nella pagina «Incassi e pagamenti». ';
    }
    h += '<p class="piede">Dati letti dal foglio «VENDITE» (sola lettura), su tutti i contratti firmati, importi IVA inclusa. ' +
      'Filtro Venditore = colonna del consulente nel foglio «VENDITE»; le quote medie di gettone e costi restano quelle di tutti gli ordini, non del singolo venditore. ' +
      'Certi in KO = esito installazione in KO (KO installazione o KO ripensamento). ' +
      'Certi in OK e incassati = colonna «Da considerare consolidato» uguale a INCASSATO. ' +
      'Certi in OK da incassare = DA PAGARE DA PROCESSO oppure CONSOLIDATO (certo anche se non ancora installato). ' +
      'In lavorazione = tutti gli altri: NON CONSOLIDATO o cella vuota senza KO. Le quattro voci sommate danno il totale dei contratti firmati. ' + notaProv + '</p>';
    el.innerHTML = h; barraFiltri(el);
    // Pulsanti dei venditori, dal più presente al meno presente, con il numero di contratti firmati.
    var box = el.querySelector('[data-f="consulente"]'), conteggi = {};
    righeTutte.forEach(function (r) { var k = nomeVend(r); conteggi[k] = (conteggi[k] || 0) + 1; });
    Object.keys(conteggi).sort(function (a, b) { return conteggi[b] - conteggi[a] || a.localeCompare(b); }).forEach(function (k) {
      var b = chip(k, conteggi[k]);
      b.dataset.valore = k; b.setAttribute('aria-pressed', String(CONS.sel.has(k)));
      box.appendChild(b);
    });
    el.querySelector('[data-r="cons-sel"]').textContent = attivi
      ? (CONS.sel.size ? 'Venditore: ' + Array.from(CONS.sel).join(', ') + ' · ' : '') + fmt(tot) + ' contratti su ' + fmt(righeTutte.length) + ' (filtri attivi)'
      : 'tutti i venditori, nessun filtro attivo';
    function ridisegna(foco) { // la pagina si ricostruisce sullo stato condiviso; il fuoco torna sul comando appena usato
      PAGINE.consolidati = creaConsolidati(righeTutte, pag);
      var c = foco && el.querySelector(foco);
      if (c) c.focus();
    }
    box.addEventListener('click', function (e) {
      var b = e.target.closest('[data-valore]');
      if (!b) return;
      if (CONS.sel.has(b.dataset.valore)) CONS.sel.delete(b.dataset.valore); else CONS.sel.add(b.dataset.valore);
      ridisegna('[data-f="consulente"] .chip:nth-child(' + (Array.prototype.indexOf.call(box.children, b) + 1) + ')');
    });
    el.querySelector('[data-r="cons-azzera"]').addEventListener('click', function () { CONS.sel.clear(); azzeraFiltri(); ridisegna(); });
    collegaFiltriCondivisi(el, righeTutte, ridisegna, 'consolidati');
    contatore(el.querySelector('.totale'));
    if (previsione) {
      previsione();
      el.querySelector('[data-r="prev-scen"]').addEventListener('click', function (e) {
        var b = e.target.closest('[data-scenario]');
        if (b) { CONS.scenario = +b.dataset.scenario; previsione(); }
      });
    }
    mostraNonApplicati('consolidati');
    return { righe: righeTutte, mostrata: function () {
      if (mia !== firmaFiltri()) { PAGINE.consolidati = creaConsolidati(righeTutte, pag); PAGINE.consolidati.mostrata(); return; } // filtri cambiati in un'altra scheda
      mostraNonApplicati('consolidati');
    } };
  }
  function collegaConsolidati(dati) {
    // Dati estratti prima dell'arrivo della colonna: la pagina resta in attesa.
    if (dati) CONS.vendite = dati; else dati = CONS.vendite;
    if (!dati || !dati.righe.length || dati.righe[0].stato === undefined) return;
    AGGIORNAMENTI.consolidati = dati.ultimoAggiornamento;
    PAGINE.consolidati = creaConsolidati(dati.righe, CONS.pagamenti);
    if (paginaAttiva === 'consolidati') mostraAggiornamento();
  }

  /* ---------- Pagina KPI SALES e MKT: indicatori su contratti firmati e lead ---------- */
  // Stime dichiarate in pagina: la quota di successo dei «da incassare» e la quota di lavorazione (scenari 5/8/10) sono ipotesi, non dati del file.
  var PESO_DA_INCASSARE = 90;  // % del gettone stimata incassata sui contratti «certi in OK da incassare»
  var GIORNI_FERMA = 90;       // una lavorazione piu' vecchia di cosi' e' considerata ferma
  var MIN_LEAD_FONTE = 30;     // sotto questa soglia di lead la conversione di una fonte non e' confrontabile
  var KPI = { lead: null, vendite: null, scenario: 5 };
  var ALIAS_FONTE = { "SCEGLI PIU'": 'SCEGLI PIU', 'OUT CIVITANOVA': 'CIVITANOVA OUT' };
  var COLORE_DA_INCASSARE = '#38bdf8';

  function fonte(g) { var s = String(g || '').replace(/\s+/g, ' ').trim().toUpperCase(); return ALIAS_FONTE[s] || s || NON_IND; }
  function giorniTra(da, a) { return Math.round((new Date(a + 'T00:00:00Z') - new Date(da + 'T00:00:00Z')) / 86400000); }
  function conStato(righe, s) { return righe.filter(function (r) { return r.stato === s; }); }
  function nChiusi(righe) { return righe.filter(function (r) { return r.stato !== 'lavorazione'; }).length; }
  function quotaKo(righe) { var c = nChiusi(righe); return c ? conStato(righe, 'ko').length / c : null; }
  function pc(x) { return x == null ? '–' : fmt(x * 100, 1) + '%'; }
  var MIN_CHIUSI = 10; // sotto questa soglia il tasso KO di un gruppo e' poco affidabile
  function koTxt(righe) {
    var x = quotaKo(righe), poco = nChiusi(righe) < MIN_CHIUSI;
    return x == null ? ['–', 'num zero'] : [pc(x) + (poco ? '*' : ''), 'num' + (poco ? ' zero' : '')];
  }
  function raggruppa(righe, fn) {
    var m = new Map();
    righe.forEach(function (r) { var k = fn(r); if (k == null) return; if (!m.has(k)) m.set(k, []); m.get(k).push(r); });
    return m;
  }
  function gettoneAtteso(righe, qGett, scen) {
    var s = 0;
    righe.forEach(function (r) {
      var p = r.stato === 'pagato' ? 1 : r.stato === 'daIncassare' ? PESO_DA_INCASSARE / 100 : r.stato === 'lavorazione' ? scen / 100 : 0;
      s += (r.importo || 0) * p;
    });
    return s * qGett;
  }

  function creaKpi(leadTutte, vendTutte) {
    var el = $('pag-kpi'), oggi = isoLocale(new Date()), charts = {};
    // Filtri condivisi: lead per data del lead, contratti per data di firma; poi tutti gli indicatori calcolati sulle righe filtrate.
    var per = sintPeriodo(), mia = firmaFiltri(), attivi = mia !== firmaFiltri.vuota;
    var lead = sintSel(leadTutte, per.da, per.a, false), vend = sintSel(vendTutte, per.da, per.a, false);
    var pag = CONS.pagamenti;
    var qGett = pag && pag.length && som(pag, 'venduto') ? som(pag, 'gettone') / som(pag, 'venduto') : null;
    function q(s) { return el.querySelector(s); }
    function tabella(nome, colonne) {
      return '<div class="scorri"><table data-t="' + nome + '"><thead><tr>' + colonne.map(function (c) {
        return '<th scope="col"' + (c[1] ? ' class="' + c[1] + '"' : '') + '>' + c[0] + '</th>';
      }).join('') + '</tr></thead><tbody></tbody></table></div>';
    }
    function riempi(nome, righe) {
      var tb = q('[data-t="' + nome + '"] tbody');
      tb.textContent = '';
      righe.forEach(function (r) { var tr = tb.insertRow(); r.forEach(function (c) { cella(tr, c[0], c[1]); }); });
    }
    function scheda(dt, valore, sotto, delta) {
      return '<div><dt>' + dt + '</dt><dd>' + valore + '</dd>' + (sotto ? '<dd class="sotto' + (delta ? ' delta ' + delta : '') + '">' + sotto + '</dd>' : '') + '</div>';
    }
    function ultime4(righe, campo) {
      var a = addGiorni(oggi, -28), b = addGiorni(oggi, -56);
      var cur = righe.filter(function (r) { return r[campo] && r[campo] > a && r[campo] <= oggi; }).length;
      var prev = righe.filter(function (r) { return r[campo] && r[campo] > b && r[campo] <= a; }).length;
      return { cur: cur, prev: prev, v: variazione(cur, prev, 'rel') };
    }
    function trend(x) { return x.v ? x.v.testo + ' sulle 4 settimane prima (' + fmt(x.prev) + ')' : 'prima: ' + fmt(x.prev); }
    var vive = vend.filter(function (r) { return r.stato !== 'ko'; });
    var leadF = raggruppa(lead, function (r) { return fonte(r.gruppo); });
    var vendF = raggruppa(vend, function (r) { return fonte(r.gruppo); });
    var catL = raggruppa(lead, function (r) { return r.categoria || categoriaProdotto(r.prodotto); });
    var catV = raggruppa(vend, function (r) { return r.categoria || categoriaProdotto(r.prodotto); });
    var mesiV = raggruppa(vend, function (r) { return r.dataFirma ? r.dataFirma.slice(0, 7) : null; });
    var mesiL = raggruppa(lead, function (r) { return r.data ? r.data.slice(0, 7) : null; });
    function get(m, k) { return m.get(k) || []; }

    var h = '<h1>KPI Sales e MKT</h1><search class="filtri" aria-label="Filtri">' + htmlFiltriCondivisi('kpi') +
      '<div class="filtro-riga filtro-azioni"><span class="filtro-nome"></span><button type="button" class="azzera" data-r="kpi-azzera"' + (attivi ? '' : ' disabled') + '>Azzera filtri</button>' +
      '<span class="nota">' + (attivi ? fmt(lead.length) + ' lead su ' + fmt(leadTutte.length) + ' e ' + fmt(vend.length) + ' contratti firmati su ' + fmt(vendTutte.length) + ' (filtri attivi). ' : 'Nessun filtro attivo: tutti i lead e tutti i contratti. ') +
      'Il periodo vale sulla data del lead e sulla data di firma. La quota media del gettone sul venduto resta calcolata su tutti gli ordini. I filtri valgono su tutte le schede.</span></div></search>' +
      '<div class="filtro-riga"><span class="filtro-nome">Area</span><div class="chips" role="group" aria-label="Area degli indicatori">' +
      '<button type="button" class="chip" data-sez="sales" aria-pressed="true">KPI Sales</button>' +
      '<button type="button" class="chip" data-sez="mkt" aria-pressed="false">KPI MKT</button></div></div>' +

      /* ----- SALES ----- */
      '<div class="sez-kpi sala sala-piana" data-area="sales">' +
      '<section class="totale"><div class="totale-num"><h2>Tasso KO sui contratti chiusi</h2>' +
      '<p class="numero-grande" data-r="s-tot"></p><p class="importo-totale" data-r="s-sotto"></p>' +
      '<div class="filtro-riga scenario"><span class="filtro-nome">Lavorazione pagata al</span><div class="chips" data-r="s-scen" role="group" aria-label="Scenario sulla lavorazione">' +
      SCENARI_CONS.map(function (p) { return '<button type="button" class="chip" data-scenario="' + p + '">' + p + '%</button>'; }).join('') +
      '</div></div></div><dl class="kpi macro" data-r="s-kpi"></dl></section>' +
      '<section class="blocco"><h2>Firme per mese e tasso KO sui chiusi</h2>' +
      '<div class="grafico alto"><canvas data-r="graf-sales" role="img" aria-label="Grafico: contratti firmati per mese divisi per stato, con il tasso KO sui chiusi"></canvas></div>' +
      '<p class="nota">I mesi recenti hanno pochi KO perché molti contratti sono ancora in lavorazione: per questo il tasso è calcolato sui soli contratti chiusi (KO, incassati, da incassare).</p>' +
      tabella('s-mese', [['Mese di firma', ''], ['Firmati', 'num'], ['Incassati', 'num'], ['Da incassare', 'num'], ['In lavorazione', 'num'], ['KO', 'num'], ['KO su chiusi', 'num'], ['Importo firmato', 'num eur'], ['Gettone atteso', 'num eur']]) + '</section>' +
      '<h2 class="titolo-gruppo">Dove si perde e dove si guadagna</h2>' +
      '<section class="blocco largo"><h2>Per consulente</h2>' +
      tabella('s-cons', [['Consulente', ''], ['Firmati', 'num'], ['Incassati', 'num'], ['Da incassare', 'num'], ['In lavorazione', 'num'], ['KO', 'num'], ['KO su chiusi', 'num'], ['Importo medio', 'num eur'], ['Gettone atteso', 'num eur']]) + '</section>' +
      '<div class="tre"><section class="blocco largo"><h2>Per fascia di importo</h2>' +
      tabella('s-fascia', [['Importo del contratto', ''], ['Firmati', 'num'], ['KO', 'num'], ['KO su chiusi', 'num'], ['In lavorazione', 'num'], ['Importo firmato', 'num eur']]) + '</section>' +
      '<section class="blocco largo"><h2>Lavorazione per anzianità dalla firma</h2>' +
      tabella('s-anz', [['Giorni dalla firma', ''], ['Contratti', 'num'], ['% lavorazione', 'num'], ['Importo', 'num eur'], ['Gettone atteso', 'num eur']]) + '</section></div>' +
      '</div>' +

      /* ----- MKT ----- */
      '<div class="sez-kpi sala sala-piana" data-area="mkt" hidden>' +
      '<section class="totale"><div class="totale-num"><h2>Contratti firmati ogni 100 lead</h2>' +
      '<p class="numero-grande" data-r="m-tot"></p><p class="importo-totale" data-r="m-sotto"></p></div><dl class="kpi macro" data-r="m-kpi"></dl></section>' +
      '<section class="blocco"><h2>Lead e firme per mese</h2>' +
      '<div class="grafico alto"><canvas data-r="graf-mkt" role="img" aria-label="Grafico: lead ricevuti e contratti firmati per mese"></canvas></div>' +
      tabella('m-mese', [['Mese', ''], ['Lead', 'num'], ['Firme nel mese', 'num'], ['Firme ogni 100 lead', 'num'], ['KO su chiusi', 'num']]) + '</section>' +
      '<h2 class="titolo-gruppo">Quali fonti rendono</h2>' +
      '<section class="blocco largo"><h2>Per fonte dei lead</h2>' +
      tabella('m-fonte', [['Fonte', ''], ['Lead', 'num'], ['Firmati', 'num'], ['Firmati ogni 100 lead', 'num'], ['KO su chiusi', 'num'], ['Contratti non KO', 'num'], ['Lead per contratto non KO', 'num'], ['Importo non KO', 'num eur']]) + '</section>' +
      '<div class="tre"><section class="blocco largo"><h2>Per prodotto</h2>' +
      tabella('m-prod', [['Prodotto', ''], ['Lead', 'num'], ['Firmati', 'num'], ['Firmati ogni 100 lead', 'num'], ['KO su chiusi', 'num'], ['Importo medio', 'num eur']]) + '</section>' +
      '<section class="blocco largo"><h2>Velocità: giorni dal lead alla firma</h2>' +
      tabella('m-vel', [['Giorni', ''], ['Contratti', 'num'], ['%', 'num'], ['KO su chiusi', 'num'], ['Importo medio', 'num eur']]) + '</section></div>' +
      '</div>' +
      '<p class="piede">Dati letti dai fogli «LEAD» e «VENDITE» (sola lettura). Chiusi = contratti in KO, incassati o certi da incassare: le lavorazioni non contano ancora come esito. ' +
      'Un asterisco (*) segna un tasso KO calcolato su meno di ' + MIN_CHIUSI + ' contratti chiusi: poco affidabile, e nel grafico non viene disegnato. ' +
      'Gettone atteso realistico = importo × quota media del gettone sul venduto (file provvigioni) × quota di successo per stato: incassati 100%, da incassare ' + PESO_DA_INCASSARE + '%, KO 0%, lavorazione secondo lo scenario scelto. ' +
      'Le quote 90% e 5/8/10% sono ipotesi, non dati del file. Lavorazione ferma = ancora in lavorazione oltre ' + GIORNI_FERMA + ' giorni dopo la firma. ' +
      'Firmati ogni 100 lead mette a confronto due elenchi, non segue ogni singolo lead: non è un tasso di coorte. Per una fonte con meno di ' + MIN_LEAD_FONTE + ' lead, o con più firmati che lead, resta «n.d.». ' +
      'Il tempo dal lead alla firma si conosce solo per i contratti con la data del lead scritta nel foglio. Manca la data di incasso nel file: il tempo dalla firma all\'incasso non si può ancora calcolare.</p>';
    el.innerHTML = h;
    function ridisegna(foco) { // la scheda si ricostruisce sullo stato condiviso; il fuoco torna sul comando appena usato
      collegaKpi();
      var c = foco && $('pag-kpi').querySelector(foco);
      if (c) c.focus();
    }
    collegaFiltriCondivisi(el, leadTutte.concat(vendTutte), ridisegna, 'kpi');
    q('[data-r="kpi-azzera"]').addEventListener('click', function () { azzeraFiltri(); ridisegna(); });
    var conta = { sales: contatore(q('[data-area="sales"] .totale')), mkt: contatore(q('[data-area="mkt"] .totale')) };

    /* ----- Parti che non dipendono dallo scenario ----- */
    function graficoSales(mesi) {
      if (charts.sales) charts.sales.destroy();
      function barra(nome, st, colore) { return { type: 'bar', label: nome, data: mesi.map(function (k) { return conStato(get(mesiV, k), st).length; }), backgroundColor: sfum(colore, false), borderColor: 'rgba(255, 255, 255, .18)', borderWidth: 1, borderRadius: 4, stack: 'stati', order: 2 }; }
      charts.sales = new Chart(q('[data-r="graf-sales"]'), {
        type: 'bar',
        data: {
          labels: mesi.map(meseTxt),
          datasets: [barra('Incassati', 'pagato', COLORE), barra('Da incassare', 'daIncassare', COLORE_DA_INCASSARE), barra('In lavorazione', 'lavorazione', COLORE_ND), barra('KO', 'ko', '#fb923c'),
            { type: 'line', label: 'KO su chiusi (%)', yAxisID: 'y1', order: 1, borderColor: '#f4f4f5', backgroundColor: '#f4f4f5', borderWidth: 2, pointRadius: 3, tension: .25,
              spanGaps: true,
              data: mesi.map(function (k) { var f = get(mesiV, k), x = quotaKo(f); return x == null || nChiusi(f) < MIN_CHIUSI ? null : Math.round(x * 1000) / 10; }) }]
        },
        options: Object.assign({}, baseOpt, {
          interaction: { mode: 'index', intersect: false },
          plugins: { legend: { position: 'bottom' }, tooltip: { callbacks: { label: function (c) { return c.dataset.label + ': ' + (c.dataset.yAxisID === 'y1' ? fmt(c.parsed.y, 1) + '%' : fmt(c.parsed.y)); } } } },
          scales: { x: { stacked: true, grid: { display: false } }, y: { stacked: true, beginAtZero: true, ticks: { callback: function (v) { return fmt(v); } } },
            y1: { position: 'right', min: 0, max: 100, grid: { drawOnChartArea: false }, ticks: { callback: function (v) { return v + '%'; } } } }
        })
      });
    }
    function graficoMkt(mesi) {
      if (charts.mkt) charts.mkt.destroy();
      charts.mkt = new Chart(q('[data-r="graf-mkt"]'), {
        type: 'bar',
        data: {
          labels: mesi.map(meseTxt),
          datasets: [
            { label: 'Lead', data: mesi.map(function (k) { return get(mesiL, k).length; }), backgroundColor: sfum(COLORE_ND, false), borderColor: 'rgba(255, 255, 255, .18)', borderWidth: 1, borderRadius: 4 },
            { label: 'Contratti firmati', data: mesi.map(function (k) { return get(mesiV, k).length; }), backgroundColor: sfum(COLORE, false), borderColor: 'rgba(255, 255, 255, .18)', borderWidth: 1, borderRadius: 4 }
          ]
        },
        options: Object.assign({}, baseOpt, {
          plugins: { legend: { position: 'bottom' }, tooltip: { callbacks: { label: function (c) { return c.dataset.label + ': ' + fmt(c.parsed.y); } } } },
          scales: { x: { grid: { display: false } }, y: { beginAtZero: true, ticks: { callback: function (v) { return fmt(v); } } } }
        })
      });
    }
    var mesiSales = Array.from(mesiV.keys()).sort();
    var mesiMkt = Array.from(new Set(Array.from(mesiV.keys()).concat(Array.from(mesiL.keys())))).sort();
    graficoSales(mesiSales); graficoMkt(mesiMkt);

    function perCento(a, b) { return b && a <= b ? fmt(a * 100 / b, 1) : 'n.d.'; }

    // Tabelle MKT (non dipendono dallo scenario)
    riempi('m-mese', mesiMkt.map(function (k) {
      var l = get(mesiL, k).length, f = get(mesiV, k);
      return [[meseTxt(k), ''], [fmt(l), 'num'], [fmt(f.length), 'num'], [l ? fmt(f.length * 100 / l, 1) : 'n.d.', 'num'], koTxt(f)];
    }));
    var fonti = Array.from(new Set(Array.from(leadF.keys()).concat(Array.from(vendF.keys()))));
    fonti.sort(function (a, b) { return get(leadF, b).length - get(leadF, a).length || get(vendF, b).length - get(vendF, a).length; });
    riempi('m-fonte', fonti.map(function (k) {
      var l = get(leadF, k).length, f = get(vendF, k), vive_ = f.filter(function (r) { return r.stato !== 'ko'; }), ok = l >= MIN_LEAD_FONTE && f.length <= l;
      return [[k, ''], [fmt(l), 'num'], [fmt(f.length), 'num'], [ok ? fmt(f.length * 100 / l, 1) : 'n.d.', 'num' + (ok ? '' : ' zero')], koTxt(f),
        [fmt(vive_.length), 'num'], [ok && vive_.length ? fmt(l / vive_.length, 1) : 'n.d.', 'num' + (ok && vive_.length ? '' : ' zero')], [euro(som(vive_, 'importo')), 'num eur']];
    }));
    var cats = CATEGORIE.filter(function (c) { return catL.has(c) || catV.has(c); });
    riempi('m-prod', cats.map(function (c) {
      var l = get(catL, c).length, f = get(catV, c);
      return [[c, ''], [fmt(l), 'num'], [fmt(f.length), 'num'], [perCento(f.length, l), 'num'], koTxt(f), [f.length ? euro(som(f, 'importo') / f.length) : '–', 'num eur']];
    }));
    var conGiorni = vend.filter(function (r) { return r.giorni != null; });
    var FASCE_GG = [['Stesso giorno', 0, 0], ['1 – 7 giorni', 1, 7], ['8 – 30 giorni', 8, 30], ['31 – 90 giorni', 31, 90], ['Oltre 90 giorni', 91, Infinity]];
    riempi('m-vel', FASCE_GG.map(function (f) {
      var g = conGiorni.filter(function (r) { return r.giorni >= f[1] && r.giorni <= f[2]; });
      return [[f[0], ''], [fmt(g.length), 'num'], [perc(g.length, conGiorni.length), 'num'], koTxt(g), [g.length ? euro(som(g, 'importo') / g.length) : '–', 'num eur']];
    }));
    var gg = conGiorni.map(function (r) { return r.giorni; });
    var mediaGg = gg.length ? gg.reduce(function (s, x) { return s + x; }, 0) / gg.length : null, medianaGg = mediana(gg);
    var fontiOk = fonti.filter(function (k) { return get(leadF, k).length >= MIN_LEAD_FONTE && get(vendF, k).length <= get(leadF, k).length; });
    function viveSuLead(k) { return get(vendF, k).filter(function (r) { return r.stato !== 'ko'; }).length / get(leadF, k).length; }
    var migliore = fontiOk.slice().sort(function (a, b) { return viveSuLead(b) - viveSuLead(a); })[0];
    var fontiKo = fonti.filter(function (k) { return nChiusi(get(vendF, k)) >= 20; });
    var peggiore = fontiKo.slice().sort(function (a, b) { return quotaKo(get(vendF, b)) - quotaKo(get(vendF, a)); })[0];
    var tLead = ultime4(lead, 'data');
    q('[data-r="m-tot"]').textContent = lead.length ? fmt(vend.length * 100 / lead.length, 1) : '–';
    q('[data-r="m-sotto"]').textContent = fmt(vend.length) + ' contratti firmati su ' + fmt(lead.length) + ' lead ricevuti';
    q('[data-r="m-kpi"]').innerHTML =
      scheda('Contratti non KO ogni 100 lead', lead.length ? fmt(vive.length * 100 / lead.length, 1) : '–', fmt(vive.length) + ' contratti non KO (incassati, da incassare, in lavorazione)') +
      scheda('Lead per ogni contratto non KO', vive.length ? fmt(lead.length / vive.length, 1) : '–', 'quanti lead servono per un contratto vivo') +
      scheda('Tempo dal lead alla firma', medianaGg == null ? '–' : fmt(medianaGg, 0) + (medianaGg === 1 ? ' giorno' : ' giorni'), medianaGg == null ? '' : 'mediana · media ' + fmt(mediaGg, 1) + ' giorni su ' + fmt(gg.length) + ' contratti con data del lead') +
      scheda('Fonte che rende di più', migliore || '–', migliore ? fmt(viveSuLead(migliore) * 100, 1) + ' contratti non KO ogni 100 lead (fonti da ' + MIN_LEAD_FONTE + ' lead in su)' : 'dati insufficienti') +
      scheda('Fonte con più KO', peggiore || '–', peggiore ? pc(quotaKo(get(vendF, peggiore))) + ' dei contratti chiusi in KO (fonti con almeno 20 chiusi)' : 'dati insufficienti') +
      scheda('Lead delle ultime 4 settimane', fmt(tLead.cur), trend(tLead), tLead.v ? tLead.v.classe : '');
    conta.mkt.ferma();

    /* ----- Parti che dipendono dallo scenario (lavorazione al 5%, 8%, 10%) ----- */
    function sales() {
      var scen = KPI.scenario, nKo = conStato(vend, 'ko').length, lav = conStato(vend, 'lavorazione');
      var gett = function (righe) { return qGett == null ? null : gettoneAtteso(righe, qGett, scen); };
      var eg = function (righe) { var g = gett(righe); return g == null ? 'n.d.' : euro(g); };
      var ferme = lav.filter(function (r) { return r.dataFirma && giorniTra(r.dataFirma, oggi) > GIORNI_FERMA; });
      var ordinati = vend.map(function (r) { return r.importo || 0; }).sort(function (a, b) { return b - a; });
      var top10 = ordinati.slice(0, 10).reduce(function (s, x) { return s + x; }, 0), totEur = som(vend, 'importo');
      var imp = vend.filter(function (r) { return r.importo != null; }).map(function (r) { return r.importo; });
      var tFirme = ultime4(vend, 'dataFirma'), g = gett(vend);
      q('[data-r="s-tot"]').textContent = pc(quotaKo(vend));
      q('[data-r="s-sotto"]').textContent = fmt(nKo) + ' KO su ' + fmt(nChiusi(vend)) + ' contratti chiusi · ' + fmt(lav.length) + ' ancora in lavorazione, non contati';
      q('[data-r="s-kpi"]').innerHTML =
        scheda('KO sul totale dei firmati', pc(nKo / (vend.length || 1)), fmt(nKo) + ' su ' + fmt(vend.length) + ' contratti firmati') +
        scheda('Gettone atteso realistico', g == null ? 'n.d.' : euro(g), 'incassati 100% · da incassare ' + PESO_DA_INCASSARE + '% · lavorazione ' + scen + '% · KO 0%') +
        scheda('Importo medio contratto', imp.length ? euro(imp.reduce(function (s, x) { return s + x; }, 0) / imp.length) : '–', 'mediana ' + (imp.length ? euro(mediana(imp)) : '–')) +
        scheda('Lavorazione ferma oltre ' + GIORNI_FERMA + ' giorni', fmt(ferme.length) + (ferme.length === 1 ? ' contratto' : ' contratti'), euro(som(ferme, 'importo')) + ' · ' + perc(ferme.length, lav.length) + ' della lavorazione') +
        scheda('Peso dei 10 contratti maggiori', pc(totEur ? top10 / totEur : null), euro(top10) + ' su ' + euro(totEur)) +
        scheda('Firme delle ultime 4 settimane', fmt(tFirme.cur), trend(tFirme), tFirme.v ? tFirme.v.classe : '');
      riempi('s-mese', mesiSales.map(function (k) {
        var f = get(mesiV, k);
        return [[meseTxt(k), ''], [fmt(f.length), 'num'], [fmt(conStato(f, 'pagato').length), 'num'], [fmt(conStato(f, 'daIncassare').length), 'num'], [fmt(conStato(f, 'lavorazione').length), 'num'],
          [fmt(conStato(f, 'ko').length), 'num'], koTxt(f), [euro(som(f, 'importo')), 'num eur'], [eg(f), 'num eur']];
      }));
      var cons = raggruppa(vend, function (r) { return r.consulente || NON_IND; });
      riempi('s-cons', Array.from(cons.keys()).sort(function (a, b) { return cons.get(b).length - cons.get(a).length; }).map(function (k) {
        var f = cons.get(k);
        return [[k, ''], [fmt(f.length), 'num'], [fmt(conStato(f, 'pagato').length), 'num'], [fmt(conStato(f, 'daIncassare').length), 'num'], [fmt(conStato(f, 'lavorazione').length), 'num'],
          [fmt(conStato(f, 'ko').length), 'num'], koTxt(f), [euro(som(f, 'importo') / f.length), 'num eur'], [eg(f), 'num eur']];
      }));
      var FASCE = [['Fino a 999 €', 0, 1000], ['1.000 – 4.999 €', 1000, 5000], ['5.000 – 9.999 €', 5000, 10000], ['10.000 € e oltre', 10000, Infinity]];
      riempi('s-fascia', FASCE.map(function (b) {
        var f = vend.filter(function (r) { return r.importo != null && r.importo >= b[1] && r.importo < b[2]; });
        return [[b[0], ''], [fmt(f.length), 'num'], [fmt(conStato(f, 'ko').length), 'num'], koTxt(f), [fmt(conStato(f, 'lavorazione').length), 'num'], [euro(som(f, 'importo')), 'num eur']];
      }));
      var ANZ = [['0 – 30 giorni', 0, 30], ['31 – 60 giorni', 31, 60], ['61 – 90 giorni', 61, 90], ['91 – 180 giorni (ferme)', 91, 180], ['Oltre 180 giorni (ferme)', 181, Infinity]];
      riempi('s-anz', ANZ.map(function (b) {
        var f = lav.filter(function (r) { var d = r.dataFirma ? giorniTra(r.dataFirma, oggi) : -1; return d >= b[1] && d <= b[2]; });
        return [[b[0], ''], [fmt(f.length), 'num'], [perc(f.length, lav.length), 'num'], [euro(som(f, 'importo')), 'num eur'], [eg(f), 'num eur']];
      }));
      Array.prototype.forEach.call(el.querySelectorAll('[data-scenario]'), function (b) { b.setAttribute('aria-pressed', String(+b.dataset.scenario === scen)); });
      conta.sales.ferma();
    }
    sales();
    q('[data-r="s-scen"]').addEventListener('click', function (e) {
      var b = e.target.closest('[data-scenario]');
      if (b) { KPI.scenario = +b.dataset.scenario; sales(); }
    });
    // Cambio area: Sales / MKT (i grafici nascosti si ridisegnano alla misura giusta).
    var area = KPI.area || 'sales';
    function mostraArea(a) {
      area = a; KPI.area = a;
      Array.prototype.forEach.call(el.querySelectorAll('[data-area]'), function (s) { s.hidden = s.dataset.area !== a; });
      Array.prototype.forEach.call(el.querySelectorAll('[data-sez]'), function (b) { b.setAttribute('aria-pressed', String(b.dataset.sez === a)); });
      Object.keys(charts).forEach(function (k) { charts[k].resize(); });
    }
    Array.prototype.forEach.call(el.querySelectorAll('[data-sez]'), function (b) { b.addEventListener('click', function () { mostraArea(b.dataset.sez); }); });
    mostraNonApplicati('kpi');
    return {
      mostrata: function () {
        if (mia !== firmaFiltri()) { collegaKpi(); return; } // filtri cambiati in un'altra scheda
        mostraArea(area); mostraNonApplicati('kpi');
      },
      distruggi: function () { Object.keys(charts).forEach(function (k) { charts[k].destroy(); }); }
    };
  }
  function collegaKpi() {
    if (!KPI.lead || !KPI.vendite || !KPI.vendite.righe.length || KPI.vendite.righe[0].stato === undefined) return;
    if (PAGINE.kpi && PAGINE.kpi.distruggi) PAGINE.kpi.distruggi(); // si ridisegna quando arriva uno dei tre file
    AGGIORNAMENTI.kpi = KPI.vendite.ultimoAggiornamento;
    PAGINE.kpi = creaKpi(KPI.lead.righe, KPI.vendite.righe);
    if (paginaAttiva === 'kpi') { mostraAggiornamento(); PAGINE.kpi.mostrata(); }
  }

  // Letture programmate dei file: dal lunedì al sabato alle 13:00 e alle 18:00 (stessi orari della routine).
  var ORE_LETTURA = [13, 18];
  var GIORNI = ['dom', 'lun', 'mar', 'mer', 'gio', 'ven', 'sab'];
  function prossimaLettura(ora) {
    for (var i = 0; i < 8; i++) {
      var g = new Date(ora.getFullYear(), ora.getMonth(), ora.getDate() + i);
      if (g.getDay() === 0) continue; // domenica: nessuna lettura
      for (var j = 0; j < ORE_LETTURA.length; j++) {
        var t = new Date(g.getFullYear(), g.getMonth(), g.getDate(), ORE_LETTURA[j], 0, 0);
        if (t > ora) return t;
      }
    }
    return null;
  }
  function giornoOra(d) { return GIORNI[d.getDay()] + ' ' + due(d.getDate()) + '/' + due(d.getMonth() + 1) + ' alle ' + due(d.getHours()) + ':' + due(d.getMinutes()); }
  function mancano(ms) {
    var min = Math.max(1, Math.ceil(ms / 60000)), g = Math.floor(min / 1440), h = Math.floor(min % 1440 / 60), m = min % 60;
    if (g) return g + ' g' + (h ? ' ' + h + ' h' : '');
    if (h) return h + ' h' + (m ? ' ' + m + ' min' : '');
    return m + ' min';
  }
  // Avviso «Dati non aggiornati»: l'ultima lettura (la più vecchia tra i file) è precedente all'ultimo aggiornamento previsto.
  // Tolleranza di 30 minuti: la lettura delle 13:00 o delle 18:00 ha il tempo di finire prima che scatti l'avviso.
  var TOLLERANZA_MIN = 30;
  function ultimoPrevisto(ora, tollMin) {
    var lim = ora.getTime() - (tollMin || 0) * 60000;
    for (var i = 0; i < 9; i++) {
      var g = new Date(ora.getFullYear(), ora.getMonth(), ora.getDate() - i);
      if (g.getDay() === 0) continue; // domenica: nessuna lettura
      for (var j = ORE_LETTURA.length - 1; j >= 0; j--) {
        var t = new Date(g.getFullYear(), g.getMonth(), g.getDate(), ORE_LETTURA[j], 0, 0);
        if (t.getTime() <= lim) return t;
      }
    }
    return null;
  }
  // Restituisce l'aggiornamento saltato (Date) se la lettura è vecchia, altrimenti null.
  function aggiornamentoSaltato(lettura, ora) {
    var p = ultimoPrevisto(ora, TOLLERANZA_MIN);
    return p && lettura.getTime() < p.getTime() ? p : null;
  }
  window.EC_DATI_VECCHI = { ultimoPrevisto: ultimoPrevisto, aggiornamentoSaltato: aggiornamentoSaltato };
  function mostraAvvisoVecchi() {
    var el = $('dati-vecchi');
    if (!el) return;
    var piu = null;
    Object.keys(AGGIORNAMENTI).forEach(function (k) {
      var d = AGGIORNAMENTI[k] ? new Date(AGGIORNAMENTI[k]) : null;
      if (d && !isNaN(d) && (!piu || d < piu)) piu = d;
    });
    var saltato = piu ? aggiornamentoSaltato(piu, new Date()) : null;
    if (!saltato) { el.hidden = true; el.textContent = ''; return; }
    el.innerHTML = '<b>Dati non aggiornati</b> <span>Ultima lettura ' + giornoOra(piu) + '; l\u2019aggiornamento previsto ' + giornoOra(saltato) + ' non è andato a buon fine.</span>';
    el.hidden = false;
  }
  function mostraAggiornamento() {
    mostraAvvisoVecchi();
    var el = $('aggiornamento'), s = AGGIORNAMENTI[paginaAttiva], d = s ? new Date(s) : null;
    if (!el) return;
    if (!d || isNaN(d)) { el.textContent = 'Nessun dato collegato'; return; }
    var ora = new Date(), p = prossimaLettura(ora);
    el.innerHTML = '<span>Ultima lettura <time datetime="' + s + '">' + giornoOra(d) + '</time></span>' +
      (p ? '<span>Prossima ' + giornoOra(p) + ' <b>(tra ' + mancano(p - ora) + ')</b></span>' : '');
  }
  setInterval(mostraAggiornamento, 60000);

  /* ---------- Scheda SINTESI: la filiera lead → firmati → consolidati → incassato → margine ----------
     Nessun calcolo nuovo: le righe sono quelle già lette dalle altre schede, filtrate con lo stato condiviso (FSTATO);
     incassato e margine passano da riepilogo() di Incassi e pagamenti. */
  var SINT_TAPPE = [
    { id: 'lead', n: '1', nome: 'Lead', vai: 'lead', apri: 'Lead generate' },
    { id: 'firmati', n: '2', nome: 'Contratti firmati', vai: 'firmati', apri: 'Contratti firmati' },
    { id: 'consolidati', n: '3', nome: 'Contratti consolidati', vai: 'consolidati', apri: 'Contratti consolidati' },
    { id: 'incassato', n: '4', nome: 'Incassato da S.E. srl', vai: 'pagamenti', apri: 'Incassi e pagamenti' },
    { id: 'margine', n: '5', nome: 'Margine S.E. srl', vai: 'pagamenti', apri: 'Incassi e pagamenti' }
  ];
  // Periodo in uso: date esplicite, oppure quelle del pulsante scelto (un link può portare solo il nome del periodo).
  function sintPeriodo() {
    var p = FSTATO.preset, da = FSTATO.da, a = FSTATO.a;
    if (!da && !a && p !== 'tutto' && p !== 'personalizzato') { var i = intervalloPreset(p); da = i[0]; a = i[1]; }
    return { da: da, a: a, preset: p };
  }
  // Righe nel periodo e con i filtri condivisi. perMese: file degli incassi, che ha solo il mese di fattura (e non ufficio né regione).
  function sintSel(righe, da, a, perMese) {
    var s = FSTATO.sel;
    return righe.filter(function (r) {
      if (da || a) {
        if (perMese) {
          if (!/^\d{4}-\d{2}$/.test(r.mese || '')) return false;
          if (da && r.mese < da.slice(0, 7)) return false;
          if (a && r.mese > a.slice(0, 7)) return false;
        } else {
          if (!r.data) return false;
          if (da && r.data < da) return false;
          if (a && r.data > a) return false;
        }
      }
      if (s.categoria.size && !s.categoria.has(r.categoria)) return false;
      if (!perMese) {
        if (s.gruppo.size && !s.gruppo.has(r.gruppo)) return false;
        if (s.regione.size && !s.regione.has(r.regione)) return false;
      }
      return true;
    });
  }
  // Periodo con cui confrontare. Senza periodo scelto («Tutto») si confronta il mese scorso con quello prima, e la scheda lo dichiara.
  function sintConfronto(per) {
    var pp;
    if (per.da && per.a) {
      pp = periodoPrecedente(per.da, per.a, per.preset);
      return pp ? { cur: { da: per.da, a: per.a }, prev: pp, nome: pp.nome, esplicito: true } : null;
    }
    if (!per.da && !per.a && per.preset === 'tutto') {
      var i = intervalloPreset('mesescorso');
      pp = periodoPrecedente(i[0], i[1], 'mesescorso');
      return { cur: { da: i[0], a: i[1] }, prev: pp, nome: pp.nome, esplicito: false, titolo: 'Mese scorso (' + meseTxt(i[0].slice(0, 7)) + ')' };
    }
    return null; // solo l'inizio o solo la fine: nessun periodo precedente definibile
  }
  function sintMisure(t, righe) {
    var x, ok;
    if (t === 'lead') return { testo: fmt(righe.length), conf: righe.length, sub: righe.length === 1 ? 'lead generata' : 'lead generate' };
    if (t === 'firmati') {
      return { testo: fmt(righe.length), conf: righe.length, sub: (righe.length === 1 ? 'contratto firmato' : 'contratti firmati') + ' · ' + euro(som(righe, 'importo')) + ' IVA inclusa' };
    }
    if (t === 'consolidati') {
      ok = righe.filter(function (r) { return r.stato === 'pagato' || r.stato === 'daIncassare'; });
      var np = conStato(ok, 'pagato').length, nd = ok.length - np;
      return { testo: fmt(ok.length), conf: ok.length,
        sub: (ok.length === 1 ? 'contratto certo in OK' : 'contratti certi in OK') + ' · ' + euro(som(ok, 'importo')) + ' IVA inclusa · ' + fmt(np) + ' incassati, ' + fmt(nd) + ' da incassare' };
    }
    x = PAGINE.pagamenti.riepilogo(righe);
    if (t === 'incassato') return { testo: euro(x.gettone), conf: x.gettone, sub: ordini(x.n) + ' · gettone IVA esclusa · ' + perc(x.gettone, x.venduto) + ' del venduto' };
    return x.nDef
      ? { testo: euro(x.margine), conf: x.margine, sub: perc(x.margine, x.gettDef) + ' del gettone, su ' + ordini(x.nDef) + ' con margine definito' + (x.nAtt ? ' · ' + ordini(x.nAtt) + ' da definire, fuori dal margine' : '') }
      : { testo: 'da definire', conf: null, sub: x.nAtt ? ordini(x.nAtt) + ' incassati, margine ancora da definire' : 'nessun ordine con questi filtri' };
  }
  function sintDelta(t, fonte, conf) {
    var perMese = t === 'incassato' || t === 'margine';
    if (!conf) return { testo: 'Confronto non disponibile: serve un periodo con data di inizio e di fine.', classe: 'pari' };
    if (perMese && !(conf.prev.a.slice(0, 7) < conf.cur.da.slice(0, 7))) {
      return { testo: 'Confronto non disponibile: gli incassi sono per mese di fattura e i due periodi cadono nello stesso mese.', classe: 'pari' };
    }
    var cur = sintMisure(t, sintSel(fonte, conf.cur.da, conf.cur.a, perMese)), prev = sintMisure(t, sintSel(fonte, conf.prev.da, conf.prev.a, perMese));
    var forma = function (m) { return perMese ? (m.conf == null ? 'da definire' : euro(m.conf)) : fmt(m.conf); };
    var v = variazione(cur.conf, prev.conf, 'rel');
    if (!v) return { testo: (conf.esplicito ? '' : conf.titolo + ': ' + forma(cur) + ' · ') + 'confronto non disponibile: nel periodo precedente il valore è zero o mancante.', classe: 'pari' };
    return { testo: conf.esplicito ? v.testo + ' ' + conf.nome + ' (' + forma(prev) + ')' : conf.titolo + ': ' + forma(cur) + ' · ' + v.testo + ' ' + conf.nome + ' (' + forma(prev) + ')', classe: v.classe };
  }
  function aggiornaSintesi() {
    var date = ['lead', 'firmati', 'pagamenti'].map(function (k) { return AGGIORNAMENTI[k]; }).filter(Boolean).sort();
    if (date.length) AGGIORNAMENTI.sintesi = date[0]; // la lettura più vecchia tra i tre file: è quella che limita la fiducia nella pagina
    if (paginaAttiva === 'sintesi') { mostraAggiornamento(); disegnaSintesi(); }
  }
  function disegnaSintesi() {
    var el = $('pag-sintesi');
    if (!el) return;
    function nodo(tag, cls, testo) { var n = document.createElement(tag); if (cls) n.className = cls; if (testo != null) n.textContent = testo; return n; }
    el.textContent = '';
    el.appendChild(nodo('h1', null, 'Sintesi'));
    var per = sintPeriodo(), conf = sintConfronto(per);
    // Filtri in uso: si cambiano nelle altre schede e qui restano uguali (stato condiviso, anche nel link).
    var fil = nodo('div', 'sint-filtri'), attivi = 0;
    Object.keys(FILTRI_NOMI).forEach(function (k) {
      var t = testoFiltro(k);
      if (!t) return;
      attivi++;
      var s = nodo('span', 'filtri-tag'); s.appendChild(nodo('b', null, FILTRI_NOMI[k])); s.appendChild(document.createTextNode(' ' + t)); fil.appendChild(s);
    });
    if (!attivi) fil.appendChild(nodo('span', 'filtri-nessuno', 'Nessun filtro attivo: valori su tutti i dati.'));
    else {
      var az = nodo('button', 'azzera', 'Azzera filtri'); az.type = 'button';
      az.addEventListener('click', function () { azzeraFiltri(); disegnaSintesi(); });
      fil.appendChild(az);
    }
    el.appendChild(fil);
    el.appendChild(nodo('p', 'nota', 'I filtri di periodo, prodotto, ufficio e regione si impostano nelle schede Lead generate e Contratti firmati e valgono su tutta la filiera. Il confronto è con il periodo precedente.'));
    var lead = KPI.lead ? KPI.lead.righe : null, vend = KPI.vendite ? KPI.vendite.righe : null, pag = PAGINE.pagamenti ? PAGINE.pagamenti.righe : null;
    var consOk = vend && vend.length && vend[0].stato !== undefined;
    var griglia = nodo('div', 'tappe'), cifre = [];
    SINT_TAPPE.forEach(function (T) {
      var fonte = T.id === 'lead' ? lead : (T.id === 'firmati' || T.id === 'consolidati') ? (T.id === 'consolidati' && !consOk ? null : vend) : pag;
      var perMese = T.id === 'incassato' || T.id === 'margine';
      var p = nodo('section', 'blocco tappa tappa-' + T.id);
      var testa = nodo('h2', null); testa.appendChild(nodo('span', 'tappa-n', T.n)); testa.appendChild(document.createTextNode(T.nome)); p.appendChild(testa);
      if (!fonte || !fonte.length) {
        p.appendChild(nodo('p', 'attesa', 'In attesa dei dati'));
      } else {
        var m = sintMisure(T.id, sintSel(fonte, per.da, per.a, perMese));
        var num = nodo('p', 'numero-grande tappa-valore', m.testo);
        if (m.conf != null) cifre.push({ el: num, testo: m.testo });
        p.appendChild(num);
        p.appendChild(nodo('p', 'tappa-sub', m.sub));
        var d = sintDelta(T.id, fonte, conf);
        p.appendChild(nodo('p', 'delta ' + d.classe, d.testo));
        var note = [];
        if (perMese) {
          if (testoFiltro('periodo')) note.push('Periodo: vale il mese di fattura (mesi interi).');
          if (FSTATO.sel.gruppo.size) note.push('Non filtrato per Ufficio (' + testoFiltro('gruppo') + '): il file degli incassi non indica l\'ufficio.');
          if (FSTATO.sel.regione.size) note.push('Non filtrato per Regione (' + testoFiltro('regione') + '): il file degli incassi non indica la regione.');
        }
        note.forEach(function (n) { p.appendChild(nodo('p', 'tappa-nota', n)); });
      }
      var vai = nodo('button', 'chip tappa-apri', 'Apri «' + T.apri + '»'); vai.type = 'button';
      vai.addEventListener('click', function () { mostraPagina(T.vai); });
      p.appendChild(vai);
      griglia.appendChild(p);
    });
    el.appendChild(griglia);
    el.appendChild(fasciaVendibilita());
    el.appendChild(nodo('p', 'piede', 'Lead = righe del foglio LEAD. Firmati = contratti del foglio VENDITE per data di firma, IVA inclusa. Consolidati = certi in OK (incassati più da incassare), esclusi KO e lavorazione. ' +
      'Incassato = gettone IVA esclusa incassato da S.E. srl; margine = gettone meno uscite, solo sugli ordini con margine definito. Regole e calcoli sono quelli delle singole schede. Nessun nome di cliente.'));
    cifre.forEach(function (c) { cifreScrivi(c.el, c.testo); cifreDaZero(c.el); });
  }

  /* ---------- Fascia «Vendibilità oggi» (Sintesi) ----------
     Fotografia di oggi dal file dati-dashboard/vendibilita-data.js: non usa filtri né periodo, non conta lead o contratti.
     Non entra in AGGIORNAMENTI: l'avviso dati vecchi resta quello dei tre file di lavoro. */
  var VEND = { stato: 'attesa', dati: null };
  var VEND_CLASSI = [
    { id: 'tutto', nome: 'Fotovoltaico e clima/caldaie', vende: 'fotovoltaico e clima/caldaie' },
    { id: 'fv', nome: 'Solo fotovoltaico', vende: 'solo fotovoltaico' },
    { id: 'clima', nome: 'Solo clima/caldaie', vende: 'solo clima/caldaie', facoltativa: true },
    { id: 'no', nome: 'Non vendibile', vende: 'non vendibile' }
  ];
  function vendValido(d) {
    if (!d || !Array.isArray(d.righe) || !d.righe.length || !/^\d{4}-\d{2}-\d{2}/.test(d.ultimoAggiornamento || '')) return false;
    if (d.totaleRighe != null && d.totaleRighe !== d.righe.length) return false;
    var visti = {};
    return d.righe.every(function (r) {
      var k = r && typeof r.regione === 'string' ? normReg(r.regione) : '';
      if (!k || visti[k] || typeof r.fotovoltaico !== 'boolean' || typeof r.climaCaldaie !== 'boolean') return false;
      visti[k] = true; return true;
    });
  }
  function vendLeggi(d) {
    var ok = false;
    try { ok = vendValido(d); } catch (e) { ok = false; }
    VEND.stato = ok ? 'ok' : 'no'; VEND.dati = ok ? d : null;
    if (paginaAttiva === 'sintesi') disegnaSintesi();
  }
  function vendCarica() {
    if (window.VENDIBILITA_DATA) { vendLeggi(window.VENDIBILITA_DATA); return; }
    if (location.protocol.indexOf('http') === 0) {
      fetch('dati-dashboard/vendibilita.json').then(function (r) { if (!r.ok) throw new Error('assente'); return r.json(); })
        .then(vendLeggi).catch(function () { vendLeggi(null); });
    } else vendLeggi(null);
  }
  function fasciaVendibilita() {
    var NS = 'http://www.w3.org/2000/svg';
    function nodo(tag, cls, testo) { var n = document.createElement(tag); if (cls) n.className = cls; if (testo != null) n.textContent = testo; return n; }
    var sec = nodo('section', 'blocco vend'); sec.setAttribute('aria-labelledby', 'vend-titolo');
    var h = nodo('h2', null, 'Vendibilità oggi'); h.id = 'vend-titolo'; sec.appendChild(h);
    if (VEND.stato === 'attesa') { sec.appendChild(nodo('p', 'attesa', 'Lettura della vendibilità in corso…')); return sec; }
    if (VEND.stato !== 'ok') { sec.appendChild(nodo('p', 'attesa vend-nd', 'Vendibilità non disponibile')); return sec; }
    var righe = VEND.dati.righe, per = {}, conta = {};
    righe.forEach(function (r) {
      var c = r.fotovoltaico && r.climaCaldaie ? 'tutto' : r.fotovoltaico ? 'fv' : r.climaCaldaie ? 'clima' : 'no';
      per[normReg(r.regione)] = { classe: c, nome: r.regione };
      (conta[c] = conta[c] || []).push(r.regione);
    });
    sec.appendChild(nodo('p', 'vend-sotto', 'Situazione al ' + formatData(VEND.dati.ultimoAggiornamento.slice(0, 10)) + ' · non dipende dal periodo scelto'));
    var corpo = nodo('div', 'vend-corpo'), box = nodo('div', 'vend-mappa');
    if (window.ITALIA) {
      var svg = document.createElementNS(NS, 'svg');
      svg.setAttribute('viewBox', window.ITALIA.vb); svg.setAttribute('role', 'group'); svg.setAttribute('aria-label', 'Cartina della vendibilità per regione');
      var defs = document.createElementNS(NS, 'defs'), pat = document.createElementNS(NS, 'pattern');
      pat.setAttribute('id', 'vend-tratti'); pat.setAttribute('width', 5); pat.setAttribute('height', 5); pat.setAttribute('patternUnits', 'userSpaceOnUse'); pat.setAttribute('patternTransform', 'rotate(45)');
      var fondo = document.createElementNS(NS, 'rect'); fondo.setAttribute('width', 5); fondo.setAttribute('height', 5); fondo.setAttribute('class', 'vend-tratti-fondo');
      var lin = document.createElementNS(NS, 'line'); lin.setAttribute('x1', 0); lin.setAttribute('y1', 0); lin.setAttribute('x2', 0); lin.setAttribute('y2', 5); lin.setAttribute('class', 'vend-tratti-linea');
      pat.appendChild(fondo); pat.appendChild(lin); defs.appendChild(pat); svg.appendChild(defs);
      // Riquadro con nome e cosa si vende: al passaggio, al tocco e al fuoco da tastiera (la legenda dà lo stesso dato senza mouse)
      var tip = nodo('div', 'vend-tip'), tTipo = nodo('span', 'vend-tip-tipo', 'Regione'), tNome = nodo('b', 'vend-tip-nome'), tVende = nodo('span', 'vend-tip-vende');
      tip.setAttribute('aria-hidden', 'true'); tip.hidden = true;
      tip.appendChild(tTipo); tip.appendChild(tNome); tip.appendChild(tVende);
      var corrente = null;
      function chiudiTip() { tip.hidden = true; if (corrente) { corrente.classList.remove('attiva'); corrente = null; } }
      function apriTip(p, nome, cl) {
        if (corrente && corrente !== p) corrente.classList.remove('attiva');
        corrente = p; p.classList.add('attiva');
        tNome.textContent = nome;
        tVende.textContent = !cl ? 'Dato non presente' : cl.id === 'no' ? 'Non vendibile' : 'Si vende: ' + cl.vende.replace('solo ', '');
        tVende.className = 'vend-tip-vende vc-' + (cl ? cl.id : 'nd');
        tip.hidden = false;
        var b = box.getBoundingClientRect(), rr = p.getBoundingClientRect(), w = tip.offsetWidth, hh = tip.offsetHeight;
        var x = Math.max(0, Math.min(rr.left - b.left + rr.width / 2 - w / 2, b.width - w));
        var y = rr.top - b.top - hh - 8; if (y < 0) y = rr.bottom - b.top + 8;
        tip.style.left = x + 'px'; tip.style.top = y + 'px';
      }
      VEND.chiudi = chiudiTip;
      if (!VEND.doc) {
        VEND.doc = true;
        document.addEventListener('click', function (e) { if (VEND.chiudi && !(e.target.closest && e.target.closest('.vend-mappa'))) VEND.chiudi(); });
        document.addEventListener('keydown', function (e) { if (e.key === 'Escape' && VEND.chiudi) VEND.chiudi(); });
      }
      window.ITALIA.regioni.forEach(function (r) {
        var d = per[normReg(r.n)], p = document.createElementNS(NS, 'path'), cl = null;
        p.setAttribute('d', r.d); p.setAttribute('data-regione', r.n);
        if (d) {
          cl = VEND_CLASSI.filter(function (x) { return x.id === d.classe; })[0];
          p.setAttribute('class', 'vc-' + d.classe); p.setAttribute('data-classe', d.classe);
          p.setAttribute('role', 'img'); p.setAttribute('aria-label', r.n + ': ' + cl.vende);
        } else { p.setAttribute('class', 'vc-nd'); p.setAttribute('role', 'img'); p.setAttribute('aria-label', r.n + ': dato non presente'); }
        p.setAttribute('tabindex', '0');
        p.addEventListener('mouseenter', function () { apriTip(p, r.n, cl); });
        p.addEventListener('mouseleave', function () { if (document.activeElement !== p) chiudiTip(); });
        p.addEventListener('focus', function () { apriTip(p, r.n, cl); });
        p.addEventListener('blur', chiudiTip);
        p.addEventListener('click', function () { apriTip(p, r.n, cl); });
        svg.appendChild(p);
      });
      box.appendChild(svg); box.appendChild(tip);
    }
    corpo.appendChild(box);
    var leg = nodo('ul', 'vend-legenda');
    VEND_CLASSI.forEach(function (c) {
      var nomi = (conta[c.id] || []).slice().sort(function (a, b) { return a.localeCompare(b, 'it'); });
      if (c.facoltativa && !nomi.length) return;
      var li = nodo('li', 'vend-classe'); li.setAttribute('data-classe', c.id);
      var t = nodo('p', 'vend-classe-testa');
      t.appendChild(nodo('i', 'vend-campione vc-' + c.id));
      t.appendChild(nodo('span', 'vend-classe-nome', c.nome));
      t.appendChild(nodo('b', 'vend-classe-n', fmt(nomi.length) + (nomi.length === 1 ? ' regione' : ' regioni')));
      li.appendChild(t);
      li.appendChild(nodo('p', 'vend-classe-elenco', nomi.length ? nomi.join(', ') : '–'));
      leg.appendChild(li);
    });
    corpo.appendChild(leg);
    sec.appendChild(corpo);
    return sec;
  }

  function mostraPagina(id) {
    if (id === 'incassi') id = 'pagamenti'; // vecchio indirizzo della scheda INCASSI, ora unita a «Incassi e pagamenti»
    if (!$('pag-' + id)) id = 'sintesi';
    paginaAttiva = id;
    Array.prototype.forEach.call(document.querySelectorAll('.pagina'), function (el) { el.hidden = el.id !== 'pag-' + id; });
    bloccaSfondo(); // un foglio filtri rimasto aperto su un'altra pagina non deve bloccare lo scorrimento di questa
    Array.prototype.forEach.call(document.querySelectorAll('.scheda'), function (b) {
      b.setAttribute('aria-pressed', String(b.dataset.pagina === id));
      // la riga delle schede scorre di lato sugli schermi stretti: la scheda aperta resta sempre in vista
      if (b.dataset.pagina === id && b.scrollIntoView) b.scrollIntoView({ block: 'nearest', inline: 'center' });
    });
    scriviLink();
    mostraAggiornamento();
    if (PAGINE[id]) PAGINE[id].mostrata();
  }

  function iniziaPagine() {
    Object.keys(PAGINE_VUOTE).forEach(function (id) { paginaVuota(id, PAGINE_VUOTE[id]); });
    PAGINE.sintesi = { mostrata: disegnaSintesi };
    $('pag-kpi').innerHTML = '<h1>KPI Sales e MKT</h1><p class="attesa">In attesa dei dati di lead e contratti firmati.</p>';
    Array.prototype.forEach.call(document.querySelectorAll('.scheda'), function (b) {
      b.addEventListener('click', function () { mostraPagina(b.dataset.pagina); });
    });
    window.addEventListener('hashchange', function () { var l = leggiLink(); applicaLink(l.p); mostraPagina(l.scheda); });
    var l = leggiLink(); applicaLink(l.p);
    mostraPagina(l.scheda || 'sintesi');
  }

  /* ---------- Avvio ---------- */
  function errore(msg) { var a = $('avviso'); a.hidden = false; a.textContent = (a.textContent ? a.textContent + ' ' : '') + msg; }

  function collega(id, dati, campoData) {
    dati.righe.forEach(function (r) {
      r.categoria = categoriaProdotto(r.prodotto);
      if (campoData !== 'data') r.data = r[campoData];
    });
    AGGIORNAMENTI[id] = dati.ultimoAggiornamento;
    PAGINE[id] = creaPagina(CFG[id], dati.righe);
    if (dati.righe.length !== dati.totaleRighe) {
      errore('Attenzione (' + CFG[id].titolo + '): le righe lette (' + fmt(dati.righe.length) + ') non coincidono con il totale dichiarato (' + fmt(dati.totaleRighe) + ').');
    }
    if (paginaAttiva === id) { mostraAggiornamento(); PAGINE[id].mostrata(); }
  }

  function carica(id, globale, file, campoData, obbligatorio) {
    // campoData: nome del campo data della pagina, oppure una funzione che collega i dati da sé.
    var fn = typeof campoData === 'function' ? campoData : function (d) { collega(id, d, campoData); };
    if (window[globale]) { fn(window[globale]); datoPronto(); return; }
    if (location.protocol.indexOf('http') === 0) {
      fetch('dati-dashboard/' + file).then(function (r) { return r.json(); })
        .then(fn)
        .catch(function () { if (obbligatorio) errore('Impossibile leggere i dati (' + file + ').'); })
        .then(datoPronto);
    } else {
      if (obbligatorio) errore('File dei dati non trovato: esegui prima lo script di estrazione.');
      datoPronto();
    }
  }
  var IN_ATTESA = 3; // lead, vendite, pagamenti: a tutti e tre arrivati (o mancanti) si controllano i valori del link
  function datoPronto() { if (--IN_ATTESA === 0) validaLink(); }

  iniziaPagine();
  carica('lead', 'LEAD_DATA', 'lead.json', function (d) { collega('lead', d, 'data'); KPI.lead = d; collegaKpi(); aggiornaSintesi(); }, true);
  carica('firmati', 'VENDITE_DATA', 'vendite.json', function (d) { collega('firmati', d, 'dataFirma'); collegaConsolidati(d); KPI.vendite = d; collegaKpi(); aggiornaSintesi(); }, false);
  carica('pagamenti', 'PAGAMENTI_DATA', 'pagamenti.json', collegaPagamenti, false);
  vendCarica();
  window.Dash = { pagine: PAGINE, categoriaProdotto: categoriaProdotto };
  window.LeadDash = { dati: window.LEAD_DATA, categoriaProdotto: categoriaProdotto };
})();
