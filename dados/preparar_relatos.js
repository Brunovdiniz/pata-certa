/* Lê dados/relatos/relatos.csv (anotado pela equipe) e gera dados/relatos.js para a página.
   Uso (Node 14+):  node dados/preparar_relatos.js

   - Aceita CSV separado por ";" (padrão do Excel em português) ou por ",".
   - Valida cada linha: raça precisa existir em dados/racas.js; respostas fora da escala viram erro.
   - "NI" (ou N/A, NA, -) = não informado, mantido como null; a validação decide como tratar.
   - Linhas com o mesmo id e anotadores diferentes medem a concordância entre anotadores;
     para a validação fica só a primeira anotação de cada id. */
const fs = require('fs');
const path = require('path');
const dir = __dirname;

global.window = global;
require(path.join(dir, 'racas.js'));

function csv(t, sep) {
  const rows = []; let r = [], c = '', q = false;
  for (let i = 0; i < t.length; i++) {
    const ch = t[i];
    if (q) { if (ch === '"') { if (t[i + 1] === '"') { c += '"'; i++; } else q = false; } else c += ch; }
    else if (ch === '"') q = true;
    else if (ch === sep) { r.push(c); c = ''; }
    else if (ch === '\n' || ch === '\r') { if (ch === '\r' && t[i + 1] === '\n') i++; r.push(c); c = ''; if (r.join('').trim()) rows.push(r); r = []; }
    else c += ch;
  }
  if (c || r.length) { r.push(c); if (r.join('').trim()) rows.push(r); }
  return rows;
}

const ESCALAS = { atividade: 3, moradia: 4, tempo: 3, experiencia: 4, social: 3, pelo: 3, latido: 3, satisfacao: 5 };
const CAMPOS_PERFIL = ['atividade', 'moradia', 'tempo', 'experiencia', 'social', 'criancas', 'pelo', 'latido'];
const sem = s => s.normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase().trim();
const VAZIO = ['', 'ni', 'n/a', 'na', '-'];   // formas aceitas de "não informado"

let texto = fs.readFileSync(path.join(dir, 'relatos', 'relatos.csv'), 'utf8').replace(/^﻿/, '');
const sep = texto.split(/\r?\n/)[0].includes(';') ? ';' : ',';
const [cab, ...linhas] = csv(texto, sep);
const col = cab.map(c => sem(c));

const erros = [], todas = [];
linhas.forEach((l, n) => {
  const o = {}; col.forEach((c, i) => o[c] = (l[i] || '').trim());
  const linha = n + 2, r = { id: o.id, anotador: o.anotador.toUpperCase(), fonte: o.fonte_url, observacao: o.observacao || '' };
  const nomeRaca = sem(o.raca || '');
  const raca = RACAS.find(b => sem(b.name) === nomeRaca || (b.nomeOriginal && sem(b.nomeOriginal) === nomeRaca));
  if (!raca) erros.push('linha ' + linha + ': raça "' + o.raca + '" não encontrada no banco');
  r.raca = raca ? raca.name : o.raca;
  Object.keys(ESCALAS).forEach(k => {
    const v = (o[k] || '').toUpperCase();
    if (VAZIO.includes(v.toLowerCase())) { r[k] = null; return; }
    const num = Number(v);
    if (!(num >= 1 && num <= ESCALAS[k]) || num % 1) { erros.push('linha ' + linha + ': ' + k + ' = "' + o[k] + '" (use 1 a ' + ESCALAS[k] + ' ou NI)'); r[k] = null; }
    else r[k] = num;
  });
  ['criancas', 'manteria'].forEach(k => {
    const v = sem(o[k] || '');
    r[k] = v === 'sim' ? 'sim' : v === 'nao' ? 'nao' : null;
    if (!VAZIO.includes(v) && r[k] === null) erros.push('linha ' + linha + ': ' + k + ' = "' + o[k] + '" (use sim, nao ou NI)');
  });
  if (r.satisfacao === null) erros.push('linha ' + linha + ': satisfacao é obrigatória');
  r.camposInformados = CAMPOS_PERFIL.filter(k => r[k] !== null).length;
  if (raca && r.satisfacao !== null) todas.push(r);
});

// Concordância entre anotadores: ids anotados por duas pessoas
const porId = {};
todas.forEach(r => { (porId[r.id] = porId[r.id] || []).push(r); });
let pares = 0, iguais = 0, comparados = 0;
Object.values(porId).forEach(grupo => {
  if (grupo.length < 2 || grupo[0].anotador === grupo[1].anotador) return;
  pares++;
  CAMPOS_PERFIL.concat(['satisfacao']).forEach(k => {
    if (grupo[0][k] === null && grupo[1][k] === null) return;
    comparados++; if (grupo[0][k] === grupo[1][k]) iguais++;
  });
});
const relatos = Object.values(porId).map(g => g[0]);
const concordancia = pares ? { pares, camposComparados: comparados, concordancia: iguais / comparados } : null;

const cabecalho = '/* ARQUIVO GERADO por dados/preparar_relatos.js a partir de dados/relatos/relatos.csv — não edite à mão. */\n';
fs.writeFileSync(path.join(dir, 'relatos.js'), cabecalho +
  'window.RELATOS = ' + JSON.stringify(relatos, null, 1) + ';\n' +
  'window.RELATOS_CONCORDANCIA = ' + JSON.stringify(concordancia) + ';\n');

console.log('relatos.js gerado: ' + relatos.length + ' relatos válidos (' + linhas.length + ' linhas na planilha)');
if (concordancia) console.log('Concordância entre anotadores: ' + Math.round(concordancia.concordancia * 100) + '% em ' + pares + ' relatos duplos');
if (erros.length) { console.log('\nCorrija na planilha:'); erros.forEach(e => console.log('  - ' + e)); }
