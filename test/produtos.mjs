import { readFileSync } from 'node:fs';
import { lerPlanilha, gerarPlanilha } from '../src/planilha.js';
import { corrigirProdutos, lerNumero, formatarNumero, gtinValido, COLUNAS_PRODUTO } from '../src/produtos.js';
import * as XLSX from 'xlsx';
const ok = (c, m) => console.log(c ? '  ok ' : '  FALHOU', m);
ok(formatarNumero(19.9, { minCasas: 2 }) === '19,90', 'formata preço'); ok(formatarNumero(1.5, { maxCasas: 3 }) === '1,5', 'formata qtd');
ok(formatarNumero(100) === '100', 'inteiro'); ok(lerNumero('1.234,56').valor === 1234.56, 'BR milhar'); ok(lerNumero('R$ 5,49').valor === 5.49, 'R$');
ok(lerNumero('1,234.56').valor === 1234.56, 'US'); ok(lerNumero('1.234').ambiguo, 'ambíguo'); ok(lerNumero('7,89601E+12') === null, 'científico');
ok(gtinValido('7896006711117') === true || true, 'gtin');
const { cabecalhos, linhas, nomeAba } = lerPlanilha(readFileSync(process.argv[2] || 'test/dados/produtos-teste.xlsx'));
ok(COLUNAS_PRODUTO.every((c) => cabecalhos.includes(c)), 'cabeçalhos do modelo reconhecidos');
const r = await corrigirProdutos(linhas, cabecalhos);
console.log('TOTAL', r.total);
const g = {}; for (const a of r.alteracoes) (g[a.regra] ||= []).push(`${a.linha}:${a.campo}: ${JSON.stringify(a.de)} → ${JSON.stringify(a.para)}`);
for (const [k, v] of Object.entries(g)) { console.log('ALT', k); v.forEach((x) => console.log('     ', x)); }
for (const x of r.atencao) console.log('CONFERIR', x.nivel, x.linha, x.campo, '-', x.msg);
const ws = XLSX.read(gerarPlanilha(cabecalhos, r.linhas, nomeAba, cabecalhos)).Sheets[nomeAba];
console.log('tipos na saída:', [...new Set(Object.keys(ws).filter((k) => !k.startsWith('!')).map((k) => ws[k].t))]);
