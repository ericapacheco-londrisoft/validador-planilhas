// Testes dos pedidos de alteração (IA simulada).
import * as XLSX from 'xlsx';
import { readFileSync } from 'node:fs';
import assert from 'node:assert/strict';
import { corrigirProdutos } from '../src/produtos.js';
import { corrigirTudo } from '../src/automatico.js';
import { criarEstado, executarPedido, aplicarPropostas, lotesDoPedido } from '../src/pedido.js';

const ler = (f) => {
  const ws = XLSX.read(readFileSync(f)).Sheets[XLSX.read(readFileSync(f)).SheetNames[0]];
  const cab = XLSX.utils.sheet_to_json(ws, { header: 1 })[0];
  return { cab, linhas: XLSX.utils.sheet_to_json(ws, { header: cab, range: 1, defval: null }) };
};
const fake = (resp) => { const enviados = []; return { enviados, pedirIA: async (d) => { enviados.push(d); return resp; } }; };

// ---------- Produtos ----------
{
  const { cab, linhas } = ler(new URL('./dados/produtos-teste.xlsx', import.meta.url));
  const r = await corrigirProdutos(linhas, cab);
  const est = criarEstado('produtos', cab, r);
  const lote = lotesDoPedido(est)[0];
  const oleo = lote.find((l) => l.Nome === 'OLEO DE SOJA 900ML');
  assert.ok(oleo['Preço de venda'] && oleo._conferir.some((x) => x.includes('notação científica')), 'linha inteira + conferir vão para a IA');

  const f = fake({ alteracoes: [
    { linha: 4, campo: 'Código de barras', valor: '7891234567895', motivo: 'informado' },
    { linha: 7, campo: 'Código interno', valor: '000017', motivo: 'informado' },
    { linha: 7, campo: 'CEST', valor: '123', motivo: 'x' },          // inválido -> recusado
    { linha: 2, campo: 'Preço de custo', valor: '19.9', motivo: 'y' }, // normaliza
    { linha: 99, campo: 'Nome', valor: 'X', motivo: 'z' },             // linha inexistente
  ], remover: [{ linha: 8, motivo: 'sem código' }], resposta: 'Feito.' });
  const p = await executarPedido(est, 'teste', { pedirIA: f.pedirIA });
  console.log('propostas:', p.propostas.map((x) => `${x.linha} ${x.campo}: ${x.de} -> ${x.para}`));
  console.log('recusadas:', p.recusadas.map((x) => `${x.linha} ${x.campo}: ${x.motivo}`));
  assert.equal(p.recusadas.length, 2);
  assert.equal(p.propostas.find((x) => x.campo === 'Preço de custo').para, '19,90');
  const antesErros = est.atencao.filter((a) => a.nivel === 'erro').length;
  aplicarPropostas(est, p.propostas, 'Pedido: teste');
  const erros = est.atencao.filter((a) => a.nivel === 'erro');
  console.log('erros antes', antesErros, 'depois', erros.length, erros.map((a) => `${a.linha} ${a.campo}`));
  assert.ok(!erros.some((a) => a.campo === 'Código interno repetido'), 'repetido resolvido');
  assert.ok(!erros.some((a) => a.linha === 4 && a.campo === 'Código de barras'), 'barras resolvido');
  assert.ok(!est.numeros.includes(8), 'linha 8 removida');
  assert.equal(est.linhas.length, r.linhas.length - 1);
  assert.ok(est.alteracoes.some((a) => a.regra === 'Pedido: teste' && a.campo === '(linha inteira)'));
}

// ---------- Clientes ----------
{
  const arq = process.argv[2];
  if (arq) {
    const { cab, linhas } = ler(arq);
    const r = await corrigirTudo(linhas, cab);
    const est = criarEstado('clientes', cab, r);
    const lote = lotesDoPedido(est).flat();
    assert.ok(lote.some((l) => l.CNPJ), 'CNPJ vai para a IA nos pedidos');
    const n1 = est.numeros[0]; const n2 = est.numeros[1];
    const cnpj2 = est.linhas[1].CNPJ;
    let alvoChamado = false;
    const f = fake({ alteracoes: [
      { linha: n1, campo: 'UF', valor: 'Paraná', motivo: 'a' },
      { linha: n1, campo: 'Complemento', valor: 'X'.repeat(45), motivo: 'b' },
      { linha: n1, campo: 'CNPJ', valor: '11.111.111/1111-11', motivo: 'c' },
      { linha: n1, campo: 'Número', valor: 'S/N', motivo: 'd' },
      ...(cnpj2 ? [{ linha: n1, campo: 'CNPJ', valor: cnpj2, motivo: 'dup' }] : []),
    ], resposta: 'ok' });
    const p = await executarPedido(est, 'teste', { pedirIA: f.pedirIA, alvoIA: async () => { alvoChamado = true; return { todas: false, linhas: [n1] }; } });
    console.log('clientes propostas:', p.propostas.map((x) => `${x.linha} ${x.campo}: ${x.de} -> ${x.para}`));
    console.log('clientes recusadas:', p.recusadas.map((x) => `${x.campo}: ${x.motivo}`));
    assert.ok(alvoChamado && f.enviados.length === 1 && f.enviados[0].linhas.length === 1, 'só a linha alvo foi enviada');
    assert.equal(p.recusadas.length, 3);
    aplicarPropostas(est, p.propostas, 'Pedido: teste');
    if (cnpj2) assert.ok(est.atencao.some((a) => a.campo === 'Documento repetido'), 'CNPJ repetido detectado');
    console.log('clientes atenção nova:', est.atencao.filter((a) => a.linha === n1).map((a) => `${a.campo}: ${a.msg}`));
  }
}
console.log('OK pedido.mjs');
