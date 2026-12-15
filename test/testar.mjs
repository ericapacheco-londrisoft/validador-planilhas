import * as XLSX from 'xlsx';
import { readFileSync } from 'node:fs';
import { processar, lerRelatorio, conferirRelatorio, prepararRelatorio } from '../src/regras.js';
const [,, planilha, relatorio] = process.argv;
const wb = XLSX.read(readFileSync(planilha));
const ws = wb.Sheets[wb.SheetNames[0]];
const cab = XLSX.utils.sheet_to_json(ws, { header: 1 })[0];
const linhas = XLSX.utils.sheet_to_json(ws, { defval: null });
const r = processar(linhas, cab);
const porRegra = {};
for (const a of r.alteracoes) porRegra[a.regra] = (porRegra[a.regra] || 0) + 1;
console.log('ALTERACOES', r.alteracoes.length, porRegra);
for (const p of r.pendencias) console.log('PEND', p.linha, p.campo, p.tipo, p.msg, p.sugestao ? `=> ${p.sugestao} (${p.sugestao.length})` : '', p.manterSugerido ?? '');
if (relatorio) {
  const b = readFileSync(relatorio); const x = prepararRelatorio(b); const wr = x ? XLSX.read(x, { type: 'string' }) : XLSX.read(b);
  const m = XLSX.utils.sheet_to_json(wr.Sheets[wr.SheetNames[0]], { header: 1, raw: false, defval: '' });
  const c = conferirRelatorio(linhas, lerRelatorio(m));
  console.log(JSON.stringify(c, null, 1));
}
