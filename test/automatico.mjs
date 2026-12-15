// Testa a correção automática com o módulo real do Groq e respostas simuladas (fetch falso).
// Uso: node test/automatico.mjs planilha.xlsx [referencia.xlsx]
import { readFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { lerPlanilha, gerarPlanilha } from '../src/planilha.js';
import { corrigirTudo } from '../src/automatico.js';
import * as XLSX from 'xlsx';
const require = createRequire(import.meta.url);
const groq = require('../electron/groq.cjs');

const { cabecalhos, linhas, nomeAba } = lerPlanilha(readFileSync(process.argv[2]));

// Revisão geral: igual ao que a IA real fez (só erros de digitação) + DUX, guiada pelo alerta.
const REVISAO = {
  6: [{ campo: 'Endereço', valor: 'Av. Joaquim Teotonio Segurado', motivo: "erro de digitação em 'Teotoneo'", confianca: 'alta' }],
  21: [{ campo: 'Nome / Razão social', valor: 'NEO TAXI AEREO LTDA', motivo: "erro de digitação em 'AREO'", confianca: 'alta' }],
  143: [{ campo: 'Endereço', valor: 'AV. EMILIO ANTONON', motivo: 'número separado do endereço', confianca: 'alta' },
        { campo: 'Número', valor: '855', motivo: 'número do imóvel estava no endereço', confianca: 'alta' },
        { campo: 'Complemento', valor: 'HANGAR DUX', motivo: 'complemento estava no endereço', confianca: 'alta' }],
};
// Resumo focado: 1ª rodada devolve um grande demais (23) e um que perde números (94); 2ª rodada corrige o 23.
const RESUMO = {
  '94|Complemento': ['COND NASA BUSINESS STYLE PAV 10 E 20'],
  '23|Complemento': ['QUADRA B26 LOTE 16/17 LOJA 4 COND METROPOLITAN', 'QD B26 LT 16/17 LJ 4 COND METROPOLITAN'],
  '48|Complemento': ['HANGAR AMERICA DO SUL AEROP MAL RONDON'],
  '101|Complemento': ['KM 66, AEROPORTO INTERNAC VIRACOPOS'],
  '30|Nome / Razão social': ['JC DISTRIBUICAO LOGISTICA IMP EXP PROD INDUSTRIALIZADOS LTDA'],
};
const rodada = {}; let alertasVistos = [];
globalThis.fetch = async (url, op) => {
  const hdr = { get: () => '0' };
  const corpo = JSON.parse(op.body);
  const sistema = corpo.messages[0].content;
  const conteudo = corpo.messages[1].content;
  if (/CPF|CNPJ|E-mail|Telefone|Inscrição/.test(conteudo.replace(/"campo": "[^"]*"/g, ''))) throw new Error('VAZOU DADO SENSÍVEL');
  let resp;
  if (sistema.startsWith('Você encurta')) {
    const itens = JSON.parse(conteudo);
    resp = { resumos: itens.filter((i) => RESUMO[i.id]).map((i) => { const k = rodada[i.id] = (rodada[i.id] ?? -1) + 1; return { id: i.id, resumo: RESUMO[i.id][Math.min(k, RESUMO[i.id].length - 1)] }; }) };
  } else {
    const lote = JSON.parse(conteudo.split(':\n')[1]);
    alertasVistos.push(...lote.filter((l) => l._alertas).map((l) => `${l.linha}: ${l._alertas.join(' ')}`));
    resp = { correcoes: lote.flatMap((l) => (REVISAO[l.linha] || []).map((c) => ({ linha: l.linha, ...c }))) };
  }
  return { ok: true, status: 200, headers: hdr, json: async () => ({ choices: [{ message: { content: JSON.stringify(resp) } }] }) };
};

const r = await corrigirTudo(linhas, cabecalhos, {
  analisarIA: async (lote) => (await groq.analisar(lote, 'gsk_x')).correcoes,
  resumirIA: async (itens) => (await groq.resumir(itens, 'gsk_x')).resumos,
});
console.log('ALERTAS enviados à IA:', alertasVistos);
console.log('IA:', r.ia, '| linhas', r.total);
for (const a of r.alteracoes.filter((a) => /IA|padrão|cortado/.test(a.regra))) console.log('  ALT', a.linha, a.campo, '→', JSON.stringify(a.para), '|', a.regra);
for (const x of r.atencao) console.log('  CONFERIR', x.linha, x.campo, '-', x.msg.slice(0, 160));

const ws = XLSX.read(gerarPlanilha(cabecalhos, r.linhas, nomeAba)).Sheets[nomeAba];
const out = XLSX.utils.sheet_to_json(ws, { defval: null });
const ruim = out.filter((l) => (l['Nome / Razão social'] || '').length > 60 || (l.Complemento || '').length > 40 || (l['Número'] != null && !/^\d+$/.test(l['Número'])) || (l.UF && l.UF.length !== 2));
console.log('FINAL:', out.length, 'linhas | violações', ruim.length);

// Sem IA nenhuma
const sem = await corrigirTudo(linhas, cabecalhos);
console.log('SEM IA:'); for (const a of sem.alteracoes.filter((a) => /padrão|cortado/.test(a.regra))) console.log('  ', a.linha, a.campo, '→', a.para);
console.log('  conferir:', sem.atencao.map((x) => `${x.linha} ${x.campo}`).join(' | '));
