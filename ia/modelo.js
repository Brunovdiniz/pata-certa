/* PataCerta — Módulo de IA
   Dois modelos treinados do zero no navegador, sem pesos pré-treinados, sobre o banco de raças do AKC:

   A) Rede neural (MLP) de compatibilidade: (perfil do tutor, traços da raça) -> compatibilidade 0..1.
      A rede recebe as NOTAS BRUTAS do AKC (14 traços de 1 a 5 + peso) e precisa descobrir sozinha
      quais traços importam para cada pergunta do perfil.
   B) k-means (não supervisionado) sobre os traços de todas as raças do banco: descobre grupos de raças
      parecidas sem nenhum rótulo nosso. O número de grupos é escolhido pelo coeficiente de silhueta.

   Pipeline da rede:
     1. gerarPerfis()      perfis sintéticos de tutores (semente fixa = reprodutível)
     2. rotular()          "professor": regras de especialista aplicadas aos dados do AKC (+ ruído)
     3. montarAmostras()   cada perfil x uma amostra de raças do banco; treino/validação separados POR PERFIL
     4. Rede.treinar()     backpropagation + Adam, minibatches
     5. avaliar()          erro médio e acerto top-1 / top-3 contra o professor, em perfis nunca vistos, + baselines
     6. recomendar()       inferência usada pela interface (+ explicação com os dados do AKC + grupo do k-means)

   Depende de window.RACAS (dados/racas.js). Expõe window.PataIA. */
(function (global) {
  'use strict';

  var CFG = {
    semente: 42,
    perfisTreino: 500,
    racasPorPerfil: 40,   // amostra de raças por perfil no treino (mantém o treino leve com o banco inteiro)
    perfisValidacao: 150,
    ruido: 0.03,          // desvio do ruído gaussiano nos rótulos (3 pontos de %)
    camadas: [23, 24, 12, 1],
    epocas: 25,
    lote: 64,
    lr: 0.01,
    decaimento: 0.92,     // a taxa de aprendizado é multiplicada por este fator a cada época
    kMin: 4, kMax: 8      // faixa de k testada no k-means (mínimo 4 grupos para ser útil ao usuário)
  };

  /* ---------- Utilidades ---------- */
  function rng(seed) { // mulberry32
    var a = seed >>> 0;
    return function () {
      a = (a + 0x6D2B79F5) | 0;
      var t = Math.imul(a ^ (a >>> 15), 1 | a);
      t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
      return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
    };
  }
  function gauss(rand) {
    var u = 1 - rand(), v = rand();
    return Math.sqrt(-2 * Math.log(u)) * Math.cos(2 * Math.PI * v);
  }
  function clamp(x, lo, hi) { return Math.max(lo, Math.min(hi, x)); }
  function pos(x) { return x > 0 ? x : 0; }
  function yieldUI() { return new Promise(function (r) { setTimeout(r, 0); }); }
  function n5(v) { return (v - 1) / 4; }                       // nota 1-5 do AKC -> 0..1
  function pesoN(kg) { return clamp(Math.log(kg / 2) / Math.log(45), 0, 1); } // 2 kg -> 0, 90 kg -> 1 (escala log)
  function amostra(n, k, rand) {                                 // k índices distintos de 0..n-1
    var idx = []; for (var i = 0; i < n; i++) idx.push(i);
    for (var j = 0; j < k; j++) { var r = j + Math.floor(rand() * (n - j)), t = idx[j]; idx[j] = idx[r]; idx[r] = t; }
    return idx.slice(0, k);
  }

  var HOUSING_LABEL = { 1: 'apartamento pequeno', 2: 'apartamento grande', 3: 'casa sem quintal', 4: 'casa com quintal grande' };
  var ACTIVITY_LABEL = { 1: 'sedentário', 2: 'moderado', 3: 'muito ativo' };
  var TIME_LABEL = { 1: 'menos de 1h por dia', 2: '1 a 3h por dia', 3: 'mais de 3h por dia' };
  var EXP_LABEL = { 1: 'nenhuma experiência', 2: 'experiência da infância', 3: 'experiência recente', 4: 'perfil de especialista' };
  var GRUPO_AKC = { 'Sporting': 'Esportivo', 'Hound': 'Sabujos (caça)', 'Working': 'Trabalho', 'Terrier': 'Terrier', 'Toy': 'Companhia (toy)',
    'Non-Sporting': 'Não esportivo', 'Herding': 'Pastoreio', 'Miscellaneous Class': 'Diversos', 'Foundation Stock Service': 'Em reconhecimento',
    'Sem raça definida': 'Sem raça definida' };

  /* ---------- Traços do AKC usados pela IA ---------- */
  var TRACOS = ['energia', 'brincadeira', 'estimulo', 'adaptabilidade', 'criancas', 'outrosCaes', 'estranhos',
                'guarda', 'treinabilidade', 'latido', 'pelo', 'escovacao', 'baba', 'afeto'];

  // Vetor da raça: 14 notas normalizadas + peso. Usado pela rede e pelo k-means.
  function vetorRaca(b) {
    var v = TRACOS.map(function (k) { return n5(b.tracos[k]); });
    v.push(pesoN(b.pesoKg));
    return v;
  }

  // "Necessidades" da raça derivadas do AKC — usadas pelo professor e pela explicação (NÃO entram na rede).
  function necessidades(b) {
    var t = b.tracos, energia = 0.7 * n5(t.energia) + 0.3 * n5(t.brincadeira);
    return {
      energia: energia,
      espaco: clamp(0.55 * pesoN(b.pesoKg) + 0.30 * energia + 0.15 * (1 - n5(t.adaptabilidade)), 0, 1),
      tempo: 0.45 * energia + 0.35 * n5(t.estimulo) + 0.20 * n5(t.escovacao),
      experiencia: 0.6 * (1 - n5(t.treinabilidade)) + 0.4 * n5(t.guarda),
      social: (n5(t.estranhos) + n5(t.outrosCaes)) / 2,
      criancas: n5(t.criancas),
      latido: n5(t.latido),
      pelo: n5(t.pelo)
    };
  }

  // Perfil do usuário em 0..1
  function perfilN(p) {
    return {
      atividade: (p.activity - 1) / 2, moradia: (p.housing - 1) / 3, tempo: (p.time - 1) / 2,
      experiencia: (p.experience - 1) / 3, social: (p.social - 1) / 2, criancas: p.kids === 'sim' ? 1 : 0,
      pelo: (p.pelo - 1) / 2, latido: (p.latido - 1) / 2
    };
  }

  /* ---------- 1. Perfis sintéticos ---------- */
  function gerarPerfis(n, rand) {
    var out = [];
    for (var i = 0; i < n; i++) {
      out.push({
        activity: 1 + Math.floor(rand() * 3),
        housing: 1 + Math.floor(rand() * 4),
        time: 1 + Math.floor(rand() * 3),
        experience: 1 + Math.floor(rand() * 4),
        social: 1 + Math.floor(rand() * 3),
        pelo: 1 + Math.floor(rand() * 3),
        latido: 1 + Math.floor(rand() * 3),
        kids: rand() < 0.5 ? 'sim' : 'nao'
      });
    }
    return out;
  }

  /* ---------- 2. Professor (rótulo de compatibilidade) ----------
     Regras de especialista aplicadas às notas do AKC: cada descompasso entre o que a raça exige e o que
     o tutor oferece gera uma penalidade (com uma pequena tolerância antes de penalizar).
     A rede NÃO recebe estas regras nem as "necessidades" — só as notas brutas e o rótulo. */
  // O que cada resposta "oferece" na mesma escala das necessidades das raças. Calibrado pelos quantis do banco:
  // ex.: energia das raças vai de 0,25 (mín.) a 1 (máx.), mediana 0,67 -> sedentário 0,45 | moderado 0,68 | muito ativo 1.
  var OFERTA = {
    atividade: [0.45, 0.68, 1.0], moradia: [0.40, 0.53, 0.67, 0.80], tempo: [0.50, 0.70, 0.95],
    experiencia: [0.30, 0.45, 0.60, 0.85], social: [0, 0.5, 0.85]
  };

  function lacunas(p, b) {
    var u = perfilN(p), r = necessidades(b);
    return {
      u: u, r: r,
      energia: r.energia - OFERTA.atividade[p.activity - 1],
      espaco: r.espaco - OFERTA.moradia[p.housing - 1],
      tempo: r.tempo - OFERTA.tempo[p.time - 1],
      experiencia: r.experiencia - OFERTA.experiencia[p.experience - 1],
      social: OFERTA.social[p.social - 1] - r.social
    };
  }

  function rotular(p, b) {
    var g = lacunas(p, b), u = g.u, r = g.r, pen = 0;
    pen += pos(g.energia - 0.1) * 45 + pos(-g.energia - 0.1) * 40;   // raça agitada demais, ou calma demais para um tutor ativo
    pen += Math.abs(g.energia) * 15;                                   // afinidade: quanto mais parecido o ritmo, melhor (desempata)
    pen += pos(g.espaco - 0.05) * 60;
    pen += pos(g.tempo - 0.05) * 50;
    pen += pos(g.experiencia - 0.05) * 45;
    pen += pos(g.social - 0.05) * 35;
    if (u.criancas) pen += r.criancas < 0.75 ? (0.75 - r.criancas) * 40 : -3;
    pen += u.latido * pos(r.latido - 0.25) * 30;
    pen += u.pelo * pos(r.pelo - 0.25) * 30;
    return clamp(1 - pen / 100, 0, 1);
  }

  /* ---------- 3. Vetorização para a rede ----------
     8 do perfil + 15 da raça (notas brutas do AKC normalizadas) = 23 entradas. */
  function vetorizar(p, b, vb) {
    var u = perfilN(p);
    return [u.atividade, u.moradia, u.tempo, u.experiencia, u.social, u.criancas, u.pelo, u.latido]
      .concat(vb || vetorRaca(b));
  }

  function montarAmostras(perfis, racas, vetores, rand) {
    var X = [], Y = [];
    perfis.forEach(function (p) {
      amostra(racas.length, Math.min(CFG.racasPorPerfil, racas.length), rand).forEach(function (i) {
        X.push(vetorizar(p, racas[i], vetores[i]));
        Y.push(clamp(rotular(p, racas[i]) + gauss(rand) * CFG.ruido, 0, 1));
      });
    });
    return { X: X, Y: Y };
  }

  /* ---------- 4. Rede neural ---------- */
  function Rede(camadas, rand) {
    this.n = camadas;
    this.W = []; this.b = [];
    this.mW = []; this.vW = []; this.mb = []; this.vb = [];
    this.passo = 0;
    for (var l = 0; l < camadas.length - 1; l++) {
      var nin = camadas[l], nout = camadas[l + 1], lim = Math.sqrt(6 / (nin + nout));
      var w = new Float64Array(nin * nout);
      for (var i = 0; i < w.length; i++) w[i] = (rand() * 2 - 1) * lim;
      this.W.push(w);
      this.b.push(new Float64Array(nout));
      this.mW.push(new Float64Array(w.length)); this.vW.push(new Float64Array(w.length));
      this.mb.push(new Float64Array(nout)); this.vb.push(new Float64Array(nout));
    }
  }

  // tanh nas camadas ocultas, sigmoide na saída. cache guarda as ativações para o backprop.
  Rede.prototype.prever = function (x, cache) {
    var a = x, L = this.n.length - 1;
    if (cache) cache[0] = a;
    for (var l = 0; l < L; l++) {
      var nin = this.n[l], nout = this.n[l + 1], W = this.W[l], z = new Float64Array(nout);
      for (var j = 0; j < nout; j++) {
        var s = this.b[l][j], off = j * nin;
        for (var i = 0; i < nin; i++) s += W[off + i] * a[i];
        z[j] = l === L - 1 ? 1 / (1 + Math.exp(-s)) : Math.tanh(s);
      }
      a = z;
      if (cache) cache[l + 1] = a;
    }
    return a[0];
  };

  // Um passo de Adam sobre um minibatch (perda = erro quadrático médio). Retorna a perda do lote.
  Rede.prototype.passoLote = function (X, Y, idx, lr) {
    var L = this.n.length - 1, gW = [], gb = [], l, perda = 0;
    for (l = 0; l < L; l++) { gW.push(new Float64Array(this.W[l].length)); gb.push(new Float64Array(this.b[l].length)); }

    for (var s = 0; s < idx.length; s++) {
      var cache = [], y = this.prever(X[idx[s]], cache), erro = y - Y[idx[s]];
      perda += erro * erro;
      var delta = new Float64Array([2 * erro * y * (1 - y)]);
      for (l = L - 1; l >= 0; l--) {
        var nin = this.n[l], nout = this.n[l + 1], aprev = cache[l], W = this.W[l];
        for (var j = 0; j < nout; j++) {
          gb[l][j] += delta[j];
          var off = j * nin;
          for (var i = 0; i < nin; i++) gW[l][off + i] += delta[j] * aprev[i];
        }
        if (l > 0) {
          var nd = new Float64Array(nin);
          for (var i2 = 0; i2 < nin; i2++) {
            var acc = 0;
            for (var j2 = 0; j2 < nout; j2++) acc += W[j2 * nin + i2] * delta[j2];
            nd[i2] = acc * (1 - aprev[i2] * aprev[i2]);
          }
          delta = nd;
        }
      }
    }

    var B1 = 0.9, B2 = 0.999, EPS = 1e-8, n = idx.length;
    this.passo++;
    var c1 = 1 - Math.pow(B1, this.passo), c2 = 1 - Math.pow(B2, this.passo);
    for (l = 0; l < L; l++) {
      this._adam(this.W[l], gW[l], this.mW[l], this.vW[l], n, lr, B1, B2, EPS, c1, c2);
      this._adam(this.b[l], gb[l], this.mb[l], this.vb[l], n, lr, B1, B2, EPS, c1, c2);
    }
    return perda / n;
  };

  Rede.prototype._adam = function (p, g, m, v, n, lr, B1, B2, EPS, c1, c2) {
    for (var i = 0; i < p.length; i++) {
      var gi = g[i] / n;
      m[i] = B1 * m[i] + (1 - B1) * gi;
      v[i] = B2 * v[i] + (1 - B2) * gi * gi;
      p[i] -= lr * (m[i] / c1) / (Math.sqrt(v[i] / c2) + EPS);
    }
  };

  /* ---------- 5. Avaliação ---------- */
  function mse(rede, ds) {
    var s = 0;
    for (var i = 0; i < ds.X.length; i++) { var e = rede.prever(ds.X[i]) - ds.Y[i]; s += e * e; }
    return s / ds.X.length;
  }

  // `prever(p, i)` devolve a nota prevista (0-1) do perfil p para a raça de índice i.
  // Ranking avaliado sobre `candidatos` (índices de raças), em perfis de validação nunca vistos.
  function avaliar(prever, perfis, racas, candidatos) {
    var erro = 0, cont = 0, top1 = 0, top3 = 0;
    perfis.forEach(function (p) {
      var prev = [], ref = [];
      candidatos.forEach(function (i) {
        var yp = prever(p, i), yr = rotular(p, racas[i]);
        erro += Math.abs(yp - yr); cont++;
        prev.push({ i: i, v: yp }); ref.push({ i: i, v: yr });
      });
      prev.sort(function (a, b) { return b.v - a.v; });
      ref.sort(function (a, b) { return b.v - a.v; });
      if (prev[0].i === ref[0].i) top1++;
      // top-3: a raça nº1 do modelo está entre as 3 melhores do professor? (empates por 0,02 não penalizam)
      var best3 = ref.slice(0, 3).map(function (r) { return r.i; });
      var notaRef = ref.filter(function (r) { return r.i === prev[0].i; })[0].v;
      if (best3.indexOf(prev[0].i) >= 0 || ref[0].v - notaRef < 0.02) top3++;
    });
    return { maePontos: (erro / cont) * 100, top1: top1 / perfis.length, top3: top3 / perfis.length };
  }

  /* ---------- k-means (aprendizado não supervisionado sobre o banco) ---------- */
  function dist2(a, b) { var s = 0; for (var i = 0; i < a.length; i++) { var d = a[i] - b[i]; s += d * d; } return s; }

  function kmeans(X, k, rand) {
    // inicialização k-means++: centros espalhados, sorteados com probabilidade proporcional à distância
    var C = [X[Math.floor(rand() * X.length)].slice()];
    while (C.length < k) {
      var d = X.map(function (x) { return Math.min.apply(null, C.map(function (c) { return dist2(x, c); })); });
      var tot = d.reduce(function (s, v) { return s + v; }, 0), r = rand() * tot, i = 0;
      while (r > d[i] && i < X.length - 1) { r -= d[i]; i++; }
      C.push(X[i].slice());
    }
    var rot = new Array(X.length).fill(-1);
    for (var it = 0; it < 100; it++) {
      var mudou = false;
      X.forEach(function (x, i) {
        var melhor = 0, dm = Infinity;
        C.forEach(function (c, j) { var dd = dist2(x, c); if (dd < dm) { dm = dd; melhor = j; } });
        if (rot[i] !== melhor) { rot[i] = melhor; mudou = true; }
      });
      if (!mudou) break;
      C = C.map(function (c, j) {
        var membros = X.filter(function (_, i) { return rot[i] === j; });
        if (!membros.length) return c;
        return c.map(function (_, f) { return membros.reduce(function (s, m) { return s + m[f]; }, 0) / membros.length; });
      });
    }
    var inercia = X.reduce(function (s, x, i) { return s + dist2(x, C[rot[i]]); }, 0);
    return { centros: C, rotulos: rot, inercia: inercia };
  }

  // Coeficiente de silhueta médio: quão bem cada raça está no próprio grupo vs. no grupo vizinho (-1 a 1).
  function silhueta(X, rot, k) {
    var soma = 0;
    X.forEach(function (x, i) {
      var somaG = new Array(k).fill(0), cont = new Array(k).fill(0);
      X.forEach(function (y, j) { if (i !== j) { somaG[rot[j]] += Math.sqrt(dist2(x, y)); cont[rot[j]]++; } });
      var a = cont[rot[i]] ? somaG[rot[i]] / cont[rot[i]] : 0, b = Infinity;
      for (var g = 0; g < k; g++) if (g !== rot[i] && cont[g]) b = Math.min(b, somaG[g] / cont[g]);
      soma += cont[rot[i]] ? (b - a) / Math.max(a, b) : 0;
    });
    return soma / X.length;
  }

  var ADJETIVOS = {
    energia: ['enérgicos', 'calmos'], brincadeira: ['brincalhões', 'sérios'], estimulo: ['mentalmente exigentes', 'de pouca demanda mental'],
    adaptabilidade: ['adaptáveis', 'pouco adaptáveis'], criancas: ['ótimos com crianças', 'pouco indicados para crianças'],
    outrosCaes: ['sociáveis com outros cães', 'seletivos com outros cães'], estranhos: ['abertos a estranhos', 'reservados'],
    guarda: ['protetores', 'pouco vigilantes'], treinabilidade: ['fáceis de treinar', 'independentes'], latido: ['latidores', 'silenciosos'],
    pelo: ['que soltam muito pelo', 'que soltam pouco pelo'], escovacao: ['de pelagem trabalhosa', 'de pelagem fácil'],
    baba: ['babões', 'que babam pouco'], afeto: ['muito afetuosos', 'mais independentes'], peso: ['grandes', 'pequenos']
  };
  var NOMES_VETOR = TRACOS.concat(['peso']);

  // Nome do grupo = os 2 traços em que o centro mais se afasta da média do banco (em desvios-padrão).
  function nomearGrupos(X, centros) {
    var F = X[0].length, media = [], dp = [];
    for (var f = 0; f < F; f++) {
      media[f] = X.reduce(function (s, x) { return s + x[f]; }, 0) / X.length;
      dp[f] = Math.sqrt(X.reduce(function (s, x) { return s + Math.pow(x[f] - media[f], 2); }, 0) / X.length) || 1;
    }
    return centros.map(function (c) {
      var z = c.map(function (v, f) { return { f: f, z: (v - media[f]) / dp[f] }; })
        .sort(function (a, b) { return Math.abs(b.z) - Math.abs(a.z); }).slice(0, 2);
      var partes = z.map(function (o) { return ADJETIVOS[NOMES_VETOR[DIMS_KMEANS[o.f]]][o.z > 0 ? 0 : 1]; });
      var nome = partes.join(' e ');
      return nome.charAt(0).toUpperCase() + nome.slice(1);
    });
  }

  // Vetores para o k-means: 13 dimensões padronizadas (z-score), para nenhum traço dominar a distância.
  // "baba" e "afeto" ficam de fora: quase todas as raças têm a mesma nota, então só acrescentariam ruído.
  var DIMS_KMEANS = NOMES_VETOR.map(function (n, i) { return n === 'baba' || n === 'afeto' ? -1 : i; }).filter(function (i) { return i >= 0; });
  function padronizar(vetores) {
    var V = vetores.map(function (v) { return DIMS_KMEANS.map(function (i) { return v[i]; }); }), F = V[0].length, media = [], dp = [];
    for (var f = 0; f < F; f++) {
      media[f] = V.reduce(function (s, x) { return s + x[f]; }, 0) / V.length;
      dp[f] = Math.sqrt(V.reduce(function (s, x) { return s + Math.pow(x[f] - media[f], 2); }, 0) / V.length) || 1;
    }
    return V.map(function (x) { return x.map(function (v, f) { return (v - media[f]) / dp[f]; }); });
  }

  function agrupar(racas, vetoresBrutos) {
    var vetores = padronizar(vetoresBrutos), melhor = null, testes = [];
    for (var k = CFG.kMin; k <= CFG.kMax; k++) {
      var rand = rng(CFG.semente + 100 + k), best = null;
      for (var rep = 0; rep < 8; rep++) {           // várias inicializações; fica a de menor inércia
        var r = kmeans(vetores, k, rand);
        if (!best || r.inercia < best.inercia) best = r;
      }
      var s = silhueta(vetores, best.rotulos, k);
      testes.push({ k: k, silhueta: s, inercia: best.inercia });
      if (!melhor || s > melhor.silhueta) melhor = { k: k, silhueta: s, res: best };
    }
    var nomes = nomearGrupos(vetores, melhor.res.centros);
    var grupos = nomes.map(function (nome, j) {
      var membros = [];
      melhor.res.rotulos.forEach(function (g, i) { if (g === j) membros.push(i); });
      return { id: j, nome: nome, membros: membros };
    });
    return { k: melhor.k, silhueta: melhor.silhueta, testes: testes, grupos: grupos, rotulos: melhor.res.rotulos };
  }

  /* ---------- Treino (em fatias, para não travar a interface) ---------- */
  var estado = { rede: null, metricas: null, curva: [], racas: null, vetores: null, grupos: null };

  // Treina uma rede com minibatches. Usado para o MLP e para o baseline linear (rede sem camadas ocultas).
  async function ajustar(camadas, tr, va, rand, onPonto) {
    var rede = new Rede(camadas, rand), curva = [];
    var ordem = tr.X.map(function (_, i) { return i; });
    for (var ep = 1; ep <= CFG.epocas; ep++) {
      for (var i = ordem.length - 1; i > 0; i--) { // embaralha (Fisher-Yates)
        var j = Math.floor(rand() * (i + 1)), t = ordem[i]; ordem[i] = ordem[j]; ordem[j] = t;
      }
      var soma = 0, lotes = 0;
      for (var k = 0; k < ordem.length; k += CFG.lote) {
        soma += rede.passoLote(tr.X, tr.Y, ordem.slice(k, k + CFG.lote), CFG.lr * Math.pow(CFG.decaimento, ep - 1));
        lotes++;
        if (lotes % 40 === 0) await yieldUI();
      }
      var ponto = { epoca: ep, treino: soma / lotes, validacao: mse(rede, va) };
      curva.push(ponto);
      if (onPonto) onPonto(ponto);
      await yieldUI();
    }
    return { rede: rede, curva: curva };
  }

  async function treinar(onProgresso) {
    var racas = global.RACAS, rand = rng(CFG.semente);
    var vetores = racas.map(vetorRaca);
    var t0 = Date.now();

    // k-means sobre o banco inteiro (rápido: ~190 raças)
    var grupos = agrupar(racas, vetores);
    await yieldUI();

    var perfisTr = gerarPerfis(CFG.perfisTreino, rand);
    var perfisVa = gerarPerfis(CFG.perfisValidacao, rand);
    var tr = montarAmostras(perfisTr, racas, vetores, rand);
    var va = montarAmostras(perfisVa, racas, vetores, rand);

    var mlp = await ajustar(CFG.camadas, tr, va, rand, function (pt) { if (onProgresso) onProgresso(pt, CFG.epocas); });
    var rede = mlp.rede;

    // Ranking avaliado nas raças comuns no Brasil (o que o usuário vê por padrão) e no banco inteiro.
    var brasil = [], todas = [];
    racas.forEach(function (b, i) { todas.push(i); if (b.brasil) brasil.push(i); });
    var prevMlp = function (p, i) { return rede.prever(vetorizar(p, racas[i], vetores[i])); };

    // Baselines, nos mesmos perfis de validação, para mostrar que o MLP aprendeu algo além do trivial.
    var linear = await ajustar([CFG.camadas[0], 1], tr, va, rng(CFG.semente + 1), null);
    var mediaPorRaca = racas.map(function (b) {
      return perfisTr.reduce(function (s, p) { return s + rotular(p, b); }, 0) / perfisTr.length;
    });
    var sorteio = rng(CFG.semente + 2);
    var baselines = [
      Object.assign({ nome: 'Ranking aleatório' }, avaliar(function () { return sorteio(); }, perfisVa, racas, brasil)),
      Object.assign({ nome: 'Sempre as mesmas raças (média geral)' }, avaliar(function (p, i) { return mediaPorRaca[i]; }, perfisVa, racas, brasil)),
      Object.assign({ nome: 'Modelo linear (sem camadas ocultas)' }, avaliar(function (p, i) { return linear.rede.prever(vetorizar(p, racas[i], vetores[i])); }, perfisVa, racas, brasil))
    ];

    estado.rede = rede; estado.racas = racas; estado.vetores = vetores; estado.grupos = grupos; estado.curva = mlp.curva;
    var todasMetr = avaliar(prevMlp, perfisVa, racas, todas);
    estado.metricas = Object.assign(avaliar(prevMlp, perfisVa, racas, brasil), {
      bancoInteiro: todasMetr,
      baselines: baselines,
      kmeans: { k: grupos.k, silhueta: grupos.silhueta, testes: grupos.testes,
                grupos: grupos.grupos.map(function (g) { return { nome: g.nome, tamanho: g.membros.length }; }) },
      racasTotal: racas.length, racasBrasil: brasil.length,
      amostrasTreino: tr.X.length, amostrasValidacao: va.X.length,
      parametros: CFG.camadas.slice(0, -1).reduce(function (s, n, l) { return s + n * CFG.camadas[l + 1] + CFG.camadas[l + 1]; }, 0),
      segundos: (Date.now() - t0) / 1000,
      curva: estado.curva
    });
    estado.metricas.validacaoReal = validarRelatos(global.RELATOS || [], global.RELATOS_CONCORDANCIA);
    return estado.metricas;
  }

  /* ---------- 7. Validação com relatos reais de tutores ----------
     Para cada relato público anotado pela equipe (dados/relatos/relatos.csv): completa as respostas não
     informadas com valores neutros, pede à rede a compatibilidade com a raça que o tutor TEM e compara com a
     satisfação relatada. Se o modelo for útil, tutores satisfeitos (4-5) devem receber notas maiores que os
     arrependidos (1-2). Nada disso entra no treino: é só avaliação. */
  var NEUTRO = { atividade: 2, moradia: 2, tempo: 2, experiencia: 2, social: 2, criancas: 'nao', pelo: 1, latido: 1 };

  // AUC: chance de um relato satisfeito receber nota maior que um arrependido (0,5 = acaso; 1 = perfeito)
  function auc(positivos, negativos) {
    if (!positivos.length || !negativos.length) return null;
    var s = 0;
    positivos.forEach(function (a) { negativos.forEach(function (b) { s += a > b ? 1 : a === b ? 0.5 : 0; }); });
    return s / (positivos.length * negativos.length);
  }

  function validarRelatos(relatos, concordancia) {
    var minimo = 4, linhas = [];
    relatos.forEach(function (r) {
      if (r.camposInformados < minimo) return;
      var i = -1;
      estado.racas.forEach(function (b, j) { if (b.name === r.raca) i = j; });
      if (i < 0) return;
      var v = function (k) { return r[k] === null || r[k] === undefined ? NEUTRO[k] : r[k]; };
      var p = { activity: v('atividade'), housing: v('moradia'), time: v('tempo'), experience: v('experiencia'),
                social: v('social'), kids: v('criancas'), pelo: v('pelo'), latido: v('latido') };
      var b = estado.racas[i], nota = estado.rede.prever(vetorizar(p, b, estado.vetores[i]));
      // posição da raça do tutor no ranking (entre as comuns no Brasil; entre todas, se for raça rara)
      var acima = 0, total = 0;
      estado.racas.forEach(function (c, j) {
        if (b.brasil && !c.brasil) return;
        total++;
        if (estado.rede.prever(vetorizar(p, c, estado.vetores[j])) > nota) acima++;
      });
      linhas.push({ id: r.id, raca: r.raca, satisfacao: r.satisfacao, fonte: r.fonte, campos: r.camposInformados,
                    nota: nota, notaProfessor: rotular(p, b), posicao: acima + 1, total: total });
    });
    var sat = linhas.filter(function (l) { return l.satisfacao >= 4; });
    var arr = linhas.filter(function (l) { return l.satisfacao <= 2; });
    var media = function (lista, k) { return lista.length ? lista.reduce(function (s, l) { return s + l[k]; }, 0) / lista.length : null; };
    var notas = function (lista, k) { return lista.map(function (l) { return l[k]; }); };
    return {
      n: linhas.length, descartados: relatos.length - linhas.length, minimoCampos: minimo,
      satisfeitos: sat.length, arrependidos: arr.length,
      notaSatisfeitos: media(sat, 'nota'), notaArrependidos: media(arr, 'nota'),
      posicaoSatisfeitos: media(sat, 'posicao'), posicaoArrependidos: media(arr, 'posicao'),
      auc: auc(notas(sat, 'nota'), notas(arr, 'nota')),
      aucProfessor: auc(notas(sat, 'notaProfessor'), notas(arr, 'notaProfessor')),
      concordancia: concordancia || null,
      linhas: linhas
    };
  }

  /* ---------- 6. Inferência + explicação ---------- */
  function nota(b, k) { return b.tracos[k] + '/5'; }

  function fatores(p, b) {
    var g = lacunas(p, b), u = g.u, f = [], t = b.tracos, kg = Math.round(b.pesoKg);
    if (g.energia > 0.1) f.push({ ok: false, text: 'Energia ' + nota(b, 'energia') + ' e brincadeira ' + nota(b, 'brincadeira') + ' no AKC: mais agitado que o seu ritmo ' + ACTIVITY_LABEL[p.activity] + ' — reserve passeios e brincadeiras diários.' });
    else if (g.energia < -0.1 && p.activity === 3) f.push({ ok: false, text: 'Energia ' + nota(b, 'energia') + ' no AKC: mais tranquilo que o seu ritmo ' + ACTIVITY_LABEL[p.activity] + ' — pode não acompanhar treinos longos.' });
    else f.push({ ok: true, text: 'Energia ' + nota(b, 'energia') + ' no AKC: combina com o seu ritmo ' + ACTIVITY_LABEL[p.activity] + '.' });

    if (g.espaco > 0.05) f.push({ ok: false, text: 'Porte (~' + kg + ' kg) e adaptabilidade ' + nota(b, 'adaptabilidade') + ': costuma precisar de mais espaço do que seu(sua) ' + HOUSING_LABEL[p.housing] + ' oferece.' });
    else f.push({ ok: true, text: 'Porte (~' + kg + ' kg) e adaptabilidade ' + nota(b, 'adaptabilidade') + ': cabe bem no(a) seu(sua) ' + HOUSING_LABEL[p.housing] + '.' });

    if (g.tempo > 0.05) f.push({ ok: false, text: 'Pede bastante dedicação (estímulo mental ' + nota(b, 'estimulo') + ', escovação ' + nota(b, 'escovacao') + ') — mais do que ' + TIME_LABEL[p.time] + '. Pense em passeador ou creche.' });
    else f.push({ ok: true, text: 'Seu tempo disponível (' + TIME_LABEL[p.time] + ') atende à demanda da raça (estímulo mental ' + nota(b, 'estimulo') + ').' });

    if (g.experiencia > 0.05) f.push({ ok: false, text: 'Treinabilidade ' + nota(b, 'treinabilidade') + ' e instinto de guarda ' + nota(b, 'guarda') + ': costuma exigir tutor experiente — conte com um adestrador positivo.' });
    else f.push({ ok: true, text: 'Treinabilidade ' + nota(b, 'treinabilidade') + ': compatível com ' + EXP_LABEL[p.experience] + '.' });

    if (g.social > 0.05) f.push({ ok: false, text: 'Abertura a estranhos ' + nota(b, 'estranhos') + ' e convívio com outros cães ' + nota(b, 'outrosCaes') + ': tende a ser mais reservado do que a sua rotina social pede — socialize desde cedo.' });
    else f.push({ ok: true, text: 'Abertura a estranhos ' + nota(b, 'estranhos') + ' e convívio com outros cães ' + nota(b, 'outrosCaes') + ': combina com a sua vida social.' });

    if (u.criancas) f.push(g.r.criancas >= 0.75
      ? { ok: true, text: 'Bom com crianças: ' + nota(b, 'criancas') + ' no AKC.' }
      : { ok: false, text: 'Bom com crianças: ' + nota(b, 'criancas') + ' no AKC — exige supervisão e socialização cuidadosa.' });

    if (u.latido > 0) f.push(t.latido >= 3
      ? { ok: false, text: 'Nível de latido ' + nota(b, 'latido') + ' no AKC — pode incomodar vizinhos.' }
      : { ok: true, text: 'Nível de latido ' + nota(b, 'latido') + ' no AKC — costuma ser silencioso.' });

    if (u.pelo > 0) f.push(t.pelo >= 3
      ? { ok: false, text: 'Queda de pelo ' + nota(b, 'pelo') + ' no AKC — atenção se houver alergia.' }
      : { ok: true, text: 'Queda de pelo ' + nota(b, 'pelo') + ' no AKC — solta pouco pelo.' });
    return f;
  }

  // Descrição automática para raças sem texto curado, a partir dos dados do banco.
  function descrever(b) {
    if (b.why) return b.why;
    var t = b.tracos, destaque = [];
    if (t.energia >= 4) destaque.push('bastante energia'); else if (t.energia <= 2) destaque.push('temperamento calmo');
    if (t.treinabilidade >= 4) destaque.push('facilidade de treino'); else if (t.treinabilidade <= 2) destaque.push('personalidade independente');
    if (t.guarda >= 4) destaque.push('instinto protetor');
    if (t.criancas >= 4) destaque.push('boa convivência com crianças');
    return 'Raça do grupo ' + (GRUPO_AKC[b.grupo] || b.grupo) + ' do AKC, com cerca de ' + Math.round(b.pesoKg) + ' kg' +
      (destaque.length ? ', conhecida por ' + destaque.join(', ') : '') + '.';
  }

  function grupoDe(i) {
    var g = estado.grupos, id = g.rotulos[i];
    return { nome: g.grupos[id].nome, membros: g.grupos[id].membros.map(function (j) { return estado.racas[j]; }) };
  }

  // opcoes.todas: incluir as raças pouco comuns no Brasil (padrão: só as comuns no Brasil)
  function recomendar(p, opcoes) {
    if (!estado.rede) throw new Error('Modelo ainda não treinado.');
    var todas = opcoes && opcoes.todas, out = [];
    estado.racas.forEach(function (b, i) {
      if (!todas && !b.brasil) return;
      var bruto = estado.rede.prever(vetorizar(p, b, estado.vetores[i]));
      out.push({ breed: b, indice: i, score: Math.round(clamp(bruto * 100, 45, 98)), bruto: bruto });
    });
    out.sort(function (a, b) { return b.bruto - a.bruto; });
    // explicação e grupo só para o topo (o resto da lista é só ranking)
    out.slice(0, 10).forEach(function (r) { r.factors = fatores(p, r.breed); r.grupo = grupoDe(r.indice); r.descricao = descrever(r.breed); });
    return out;
  }

  var pronto = null;
  global.PataIA = {
    config: CFG,
    treinar: treinar,
    iniciar: function (onProgresso) { return pronto || (pronto = treinar(onProgresso)); },
    recomendar: recomendar,
    rotular: rotular,
    get metricas() { return estado.metricas; }
  };
})(window);
