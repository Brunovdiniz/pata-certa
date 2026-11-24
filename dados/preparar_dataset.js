/* Gera dados/racas.js a partir dos bancos públicos do AKC.
   Uso (Node 14+):  node dados/preparar_dataset.js

   Fontes (em dados/fontes/):
   - akcdata_tmfilho.csv      https://github.com/tmfilho/akcdata (MIT) — 277 raças: peso, altura, grupo, popularidade
   - breed_traits_kkakey.csv  https://github.com/kkakey/dog_traits_AKC — 195 raças: 14 traços de comportamento (notas 1-5)
   - catalogo.json            curadoria nossa: as 45 raças comuns no Brasil (nome em português, ilustração, texto)

   O script cruza as duas tabelas pelo nome da raça (com normalização automática) e mantém as notas
   ORIGINAIS de 1 a 5 do AKC — nenhuma conversão para faixas. Todas as raças com dados completos entram
   na base; as do catálogo ficam marcadas com brasil: true (são as recomendadas por padrão na interface).
   Exceção: o Vira-lata Caramelo não existe no AKC e usa notas estimadas por nós ("tracosManuais"). */
const fs = require('fs');
const path = require('path');
const dir = __dirname;

function csv(t) {
  const rows = []; let r = [], c = '', q = false;
  for (let i = 0; i < t.length; i++) {
    const ch = t[i];
    if (q) { if (ch === '"') { if (t[i + 1] === '"') { c += '"'; i++; } else q = false; } else c += ch; }
    else if (ch === '"') q = true;
    else if (ch === ',') { r.push(c); c = ''; }
    else if (ch === '\n' || ch === '\r') { if (ch === '\r' && t[i + 1] === '\n') i++; r.push(c); c = ''; if (r.length > 1 || r[0] !== '') rows.push(r); r = []; }
    else c += ch;
  }
  if (c || r.length) { r.push(c); rows.push(r); }
  return rows;
}
function tabela(arquivo, chave) {
  const [h, ...linhas] = csv(fs.readFileSync(path.join(dir, 'fontes', arquivo), 'utf8'));
  const idx = h.indexOf(chave), out = {};
  // alguns nomes vêm com espaço não separável (NBSP); normaliza para o cruzamento funcionar
  linhas.forEach(l => { const o = {}; h.forEach((k, i) => o[k] = l[i]); out[l[idx].replace(/ /g, ' ').trim()] = o; });
  return out;
}

// Chave de cruzamento: "Retrievers (Labrador)" -> "labrador retriever"; plural e acentos removidos dos dois lados.
function chave(nome) {
  let n = nome.replace(/ /g, ' ').normalize('NFD').replace(/[̀-ͯ]/g, '');
  const m = n.match(/^(.*)\s*\((.*)\)\s*$/);
  if (m) n = m[2] + ' ' + m[1];
  return n.toLowerCase().replace(/^st\.? /, 'saint ').replace(/[^a-z ]/g, ' ').split(/\s+/).filter(Boolean)
    .map(w => w.replace(/s$/, '').replace(/ie$/, 'y')).join(' ');
}

const akc = tabela('akcdata_tmfilho.csv', '');          // 1ª coluna (sem nome) = raça
const kk = tabela('breed_traits_kkakey.csv', 'Breed');
const catalogo = JSON.parse(fs.readFileSync(path.join(dir, 'fontes', 'catalogo.json'), 'utf8'));

// Traços comportamentais do kkakey (notas 1-5) -> nome do campo na nossa base
const TRACOS = {
  energia: 'Energy Level', brincadeira: 'Playfulness Level', estimulo: 'Mental Stimulation Needs',
  adaptabilidade: 'Adaptability Level', criancas: 'Good With Young Children', outrosCaes: 'Good With Other Dogs',
  estranhos: 'Openness To Strangers', guarda: 'Watchdog/Protective Nature', treinabilidade: 'Trainability Level',
  latido: 'Barking Level', pelo: 'Shedding Level', escovacao: 'Coat Grooming Frequency',
  baba: 'Drooling Level', afeto: 'Affectionate With Family'
};

function montar(nomeAkc, linhaKk, pesoManual) {
  const a = akc[nomeAkc];
  if (!a || !linhaKk) return null;
  const peso = pesoManual || (Number(a.min_weight) + Number(a.max_weight)) / 2;
  const alt = (Number(a.min_height) + Number(a.max_height)) / 2;
  if (!(peso > 0) || !(alt > 0)) return null;
  const tracos = {};
  for (const [campo, coluna] of Object.entries(TRACOS)) {
    const v = Number(linhaKk[coluna]);
    if (!(v >= 1 && v <= 5)) return null;   // raça com dado faltando fica de fora
    tracos[campo] = v;
  }
  return {
    tracos, pesoKg: Math.round(peso * 10) / 10, alturaCm: Math.round(alt),
    grupo: (a.group || '').replace(' Group', ''), popularidadeAkc: Number(a.popularity) || null
  };
}

const kkPorChave = {};
Object.keys(kk).forEach(n => { kkPorChave[chave(n)] = kk[n]; });

const racas = [], usadosAkc = new Set();

// 1) Raças do catálogo brasileiro (mapeamento explícito de nomes)
catalogo.forEach(c => {
  let base;
  if (c.tracosManuais) {
    base = { tracos: c.tracosManuais, pesoKg: c.pesoKg, alturaCm: c.alturaCm, grupo: 'Sem raça definida', popularidadeAkc: null,
             fonte: 'estimativa (não existe no AKC)' };
  } else {
    base = montar(c.akc, kk[c.kkakey], c.pesoKgManual);
    if (!base) throw new Error('Raça do catálogo sem dados completos: ' + c.nome + ' (' + c.akc + ' / ' + c.kkakey + ')');
    base.fonte = 'AKC (tmfilho/akcdata + kkakey/dog_traits_AKC)' + (c.pesoKgManual ? ' — ' + c.notaPeso : '');
    usadosAkc.add(c.akc);
  }
  racas.push(Object.assign({ name: c.nome, nomeOriginal: c.akc || null, brasil: true }, base,
    { ear: c.ear, fur: c.fur, dark: c.dark, light: c.light, bg: c.bg, why: c.why }));
});

// 2) Demais raças do banco: cruzamento automático pelo nome
let semPar = 0, incompletas = 0;
Object.keys(akc).forEach(nome => {
  if (!nome || usadosAkc.has(nome)) return;
  const linhaKk = kkPorChave[chave(nome)];
  if (!linhaKk) { semPar++; return; }
  const base = montar(nome, linhaKk);
  if (!base) { incompletas++; return; }
  base.fonte = 'AKC (tmfilho/akcdata + kkakey/dog_traits_AKC)';
  racas.push(Object.assign({ name: nome, nomeOriginal: nome, brasil: false }, base));
});

const cab = '/* ARQUIVO GERADO por dados/preparar_dataset.js — não edite à mão.\n' +
  '   Fontes: AKC via github.com/tmfilho/akcdata (MIT) e github.com/kkakey/dog_traits_AKC.\n' +
  '   tracos: notas originais do AKC (1-5). brasil: raça comum no Brasil (recomendada por padrão). */\n';
fs.writeFileSync(path.join(dir, 'racas.js'), cab + 'window.RACAS = ' + JSON.stringify(racas, null, 1) + ';\n');

console.log('racas.js gerado: ' + racas.length + ' raças (' + racas.filter(r => r.brasil).length + ' comuns no Brasil)');
console.log('Raças do akcdata sem par no kkakey: ' + semPar + ' | com dado faltando: ' + incompletas);
