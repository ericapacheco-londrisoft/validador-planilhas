// Leitura e escrita de planilhas (SheetJS).
import * as XLSX from 'xlsx';
import { CONFIG, prepararRelatorio } from './regras.js';

export function lerPlanilha(bytes) {
  const wb = XLSX.read(bytes, { cellDates: true });
  const nomeAba = wb.SheetNames[0];
  const ws = wb.Sheets[nomeAba];
  const cabecalhos = (XLSX.utils.sheet_to_json(ws, { header: 1, blankrows: false })[0] || []).map((c) => String(c ?? '').trim());
  if (!cabecalhos.length) throw new Error('a primeira aba está vazia.');
  const linhas = XLSX.utils.sheet_to_json(ws, { header: cabecalhos, range: 1, defval: null, blankrows: false });
  return { cabecalhos, linhas, nomeAba };
}

export function lerMatrizRelatorio(bytes) {
  const xml = prepararRelatorio(bytes);
  const wb = xml ? XLSX.read(xml, { type: 'string', raw: false }) : XLSX.read(bytes, { raw: false });
  return XLSX.utils.sheet_to_json(wb.Sheets[wb.SheetNames[0]], { header: 1, raw: false, defval: '' });
}

// Planilha de importação: mesma ordem de colunas; campos de CONFIG.camposTexto sempre como texto.
export function gerarPlanilha(cabecalhos, linhas, nomeAba, camposTexto = CONFIG.camposTexto) {
  const aoa = [cabecalhos, ...linhas.map((l) => cabecalhos.map((c) => {
    const v = l[c];
    if (v === null || v === undefined || v === '') return null;
    return camposTexto.includes(c) ? String(v) : v;
  }))];
  const ws = XLSX.utils.aoa_to_sheet(aoa, { cellDates: true });
  cabecalhos.forEach((c, j) => {
    if (!camposTexto.includes(c)) return;
    for (let i = 1; i < aoa.length; i++) {
      const ref = XLSX.utils.encode_cell({ r: i, c: j });
      if (ws[ref]) { ws[ref].t = 's'; ws[ref].z = '@'; }
    }
  });
  ws['!cols'] = cabecalhos.map((c) => ({ wch: Math.min(45, Math.max(12, c.length + 2)) }));
  const wb = XLSX.utils.book_new();
  XLSX.utils.book_append_sheet(wb, ws, nomeAba || 'Clientes');
  return XLSX.write(wb, { type: 'array', bookType: 'xlsx' });
}

// Relatório separado (não vai junto na planilha de importação, para não atrapalhar o sistema).
export function gerarRelatorio(alteracoes, atencao, rotulo = 'Cliente') {
  const wb = XLSX.utils.book_new();
  const conf = XLSX.utils.json_to_sheet(atencao.length ? atencao.map((a) => ({ Linha: a.linha, [rotulo]: a.cliente, Campo: a.campo, 'O que conferir': a.msg }))
    : [{ Linha: '', [rotulo]: 'Nada para conferir.', Campo: '', 'O que conferir': '' }]);
  conf['!cols'] = [{ wch: 7 }, { wch: 45 }, { wch: 22 }, { wch: 100 }];
  const alt = XLSX.utils.json_to_sheet(alteracoes.map((a) => ({ Linha: a.linha, Campo: a.campo, Antes: String(a.de ?? ''), Depois: String(a.para ?? ''), Motivo: a.regra })));
  alt['!cols'] = [{ wch: 7 }, { wch: 22 }, { wch: 45 }, { wch: 45 }, { wch: 55 }];
  XLSX.utils.book_append_sheet(wb, conf, 'Conferir');
  XLSX.utils.book_append_sheet(wb, alt, 'Alterações');
  return XLSX.write(wb, { type: 'array', bookType: 'xlsx' });
}
