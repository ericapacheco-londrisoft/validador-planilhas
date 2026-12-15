// Pedidos de alteração em texto livre ("o código de barras do OLEO é 789...") e instruções fixas.
// A IA propõe alterações; o programa confere cada uma com as mesmas travas das regras antes de aplicar.
import { processar, CONFIG, cpfValido, cnpjValido, somenteDigitos, normalizarUF } from './regras.js';
import { validarCorrecao } from './automatico.js';
import { processarProdutos, LIMITES_PRODUTO, avisosRepetidos, CAMPOS_REPETIDOS } from './produtos.js';

const vazio = (v) => v === null || v === undefined || String(v).trim() === '';
const txt = (v) => (vazio(v) ? '' : String(v).replace(/\s+/g, ' ').trim());
const LOTE = 30;
const REMOVER = '(linha inteira)';
const DOC_REPETIDO = 'Documento repetido';

export const nomeDaLinha = (tipo, l) => txt(tipo === 'produtos' ? l?.Nome : l?.['Nome / Razão social']);

/**
 * Estado de uma planilha já corrigida, para receber pedidos.
 * linhas: linhas finais; numeros[i]: número da linha na planilha original (o mesmo do relatório).
 */
export function criarEstado(tipo, cabecalhos, r) {
  return { tipo, cabecalhos, linhas: r.linhas.map((l) => ({ ...l })), numeros: [...r.numeros],
    alteracoes: [...r.alteracoes], atencao: [...r.atencao], ia: r.ia, total: { ...r.total } };
}

const indiceDe = (estado, n) => estado.numeros.indexOf(n);

// Índice curto (linha + nome + código) para a IA escolher as linhas a que o pedido se aplica.
export function indiceResumido(estado) {
  return estado.linhas.map((l, i) => ({ linha: estado.numeros[i], nome: nomeDaLinha(estado.tipo, l),
    ...(estado.tipo === 'produtos' && !vazio(l['Código interno']) ? { codigo: txt(l['Código interno']) } : {}) }));
}

// Lotes com as linhas inteiras (campos vazios omitidos) e os itens de "Confira" de cada linha.
export function lotesDoPedido(estado, linhasAlvo = null) {
  const alvo = linhasAlvo ? new Set(linhasAlvo) : null;
  const itens = [];
  estado.linhas.forEach((l, i) => {
    const n = estado.numeros[i];
    if (alvo && !alvo.has(n)) return;
    const dados = Object.fromEntries(estado.cabecalhos.filter((c) => !vazio(l[c])).map((c) => [c, txt(l[c])]));
    const conferir = estado.atencao.filter((a) => a.linha === n).map((a) => `${a.campo}: ${a.msg}`);
    itens.push({ linha: n, ...dados, ...(conferir.length ? { _conferir: conferir } : {}) });
  });
  const lotes = [];
  for (let i = 0; i < itens.length; i += LOTE) lotes.push(itens.slice(i, i + LOTE));
  return lotes;
}

// Confere uma alteração proposta. Devolve { novo } ou { motivo } (recusa).
function conferirValor(estado, linha, campo, valor) {
  const { tipo, cabecalhos } = estado;
  if (!cabecalhos.includes(campo)) return { motivo: `a coluna "${campo}" não existe na planilha` };
  let novo = txt(valor);
  if (tipo === 'clientes') {
    if (CONFIG.limites[campo] && novo.length > CONFIG.limites[campo]) return { motivo: `ficaria com ${novo.length} caracteres (limite ${CONFIG.limites[campo]})` };
    if (campo === 'UF' && novo) {
      const uf = normalizarUF(novo);
      if (!uf) return { motivo: `UF inválida: ${novo}` };
      novo = uf;
    }
    if (['Número', 'CEP', 'Nome / Razão social'].includes(campo) && (novo || campo === 'Nome / Razão social')) {
      try { validarCorrecao({ campo, valor: novo }, {}, cabecalhos, CONFIG); } catch (e) { return { motivo: e.message }; }
    }
    const doc = somenteDigitos(novo);
    if (['CPF', 'CNPJ'].includes(campo) && novo) {
      const ok = doc.length === 11 ? cpfValido(doc) : doc.length === 14 ? cnpjValido(doc) : false;
      if (!ok) return { motivo: `${doc.length === 11 ? 'CPF' : doc.length === 14 ? 'CNPJ' : 'Documento'} inválido (${[11, 14].includes(doc.length) ? 'dígito verificador não confere' : `${doc.length} dígitos`})` };
    }
  } else {
    if (LIMITES_PRODUTO[campo] && novo.length > LIMITES_PRODUTO[campo]) return { motivo: `ficaria com ${novo.length} caracteres (limite ${LIMITES_PRODUTO[campo]})` };
    // Passa a linha alterada pelas regras de produtos: normaliza o valor e recusa o que viraria erro.
    const teste = { ...linha, [campo]: novo };
    const r = processarProdutos([teste], cabecalhos);
    const erro = r.pendencias.find((p) => p.campo === campo && p.nivel === 'erro');
    if (erro) return { motivo: erro.msg };
    novo = txt(r.linhas[0][campo]);
  }
  return { novo };
}

/**
 * Transforma a resposta da IA em propostas conferidas.
 * @returns {{ propostas: object[], recusadas: object[] }} proposta: { id, linha, nome, campo, de, para, motivo }
 */
export function conferirPropostas(estado, respostas) {
  const propostas = []; const recusadas = []; const vistos = new Set();
  for (const r of respostas) {
    for (const c of r?.alteracoes || []) {
      const n = Number(c?.linha); const i = indiceDe(estado, n); const campo = txt(c?.campo);
      if (i < 0) { recusadas.push({ linha: c?.linha, campo, para: txt(c?.valor), motivo: 'linha não encontrada' }); continue; }
      const l = estado.linhas[i];
      const chave = `${n}|${campo}`;
      if (vistos.has(chave)) continue;
      const v = conferirValor(estado, l, campo, c.valor);
      const base = { linha: n, nome: nomeDaLinha(estado.tipo, l), campo, de: txt(l[campo]), explicacao: txt(c.motivo) };
      if (v.motivo) { recusadas.push({ ...base, para: txt(c.valor), motivo: v.motivo }); continue; }
      if (v.novo === base.de) continue; // nada muda
      vistos.add(chave);
      propostas.push({ ...base, id: chave, para: v.novo });
    }
    for (const c of r?.remover || []) {
      const n = Number(c?.linha); const i = indiceDe(estado, n);
      if (i < 0 || vistos.has(`${n}|${REMOVER}`)) continue;
      vistos.add(`${n}|${REMOVER}`);
      propostas.push({ id: `${n}|${REMOVER}`, linha: n, nome: nomeDaLinha(estado.tipo, estado.linhas[i]), campo: REMOVER,
        de: nomeDaLinha(estado.tipo, estado.linhas[i]), para: '(remover a linha)', explicacao: txt(c.motivo), remover: true });
    }
  }
  propostas.sort((a, b) => a.linha - b.linha);
  return { propostas, recusadas };
}

/**
 * Aplica as propostas escolhidas: altera as linhas, passa as linhas mexidas de novo pelas regras
 * e atualiza "Confira" (o que foi resolvido sai; problema novo entra).
 */
export function aplicarPropostas(estado, propostas, regra) {
  const { tipo, cabecalhos } = estado;
  const mexidas = new Map(); // linha -> campos alterados
  const remover = new Set();
  for (const p of propostas) {
    const i = indiceDe(estado, p.linha);
    if (i < 0) continue;
    if (p.remover) { remover.add(p.linha); continue; }
    const l = estado.linhas[i];
    estado.alteracoes.push({ linha: p.linha, campo: p.campo, de: l[p.campo] ?? '', para: p.para, regra });
    l[p.campo] = p.para;
    if (!mexidas.has(p.linha)) mexidas.set(p.linha, new Set());
    mexidas.get(p.linha).add(p.campo);
  }

  // Linhas alteradas passam de novo pelas regras fixas (formato, UF, CPF no CNPJ, números…).
  for (const [n, campos] of mexidas) {
    const i = indiceDe(estado, n);
    const r = tipo === 'produtos' ? processarProdutos([estado.linhas[i]], cabecalhos) : processar([estado.linhas[i]], cabecalhos);
    for (const a of r.alteracoes) estado.alteracoes.push({ ...a, linha: n });
    estado.linhas[i] = r.linhas[0];
    const nome = nomeDaLinha(tipo, estado.linhas[i]);
    // Sai de "Confira": avisos das regras desta linha (refeitos abaixo) e o que tratava dos campos alterados.
    estado.atencao = estado.atencao.filter((a) => a.linha !== n || (a.origem !== 'regra' && !campos.has(a.campo)));
    const novas = r.pendencias.filter((p) => !['limite', 'duplicado'].includes(p.tipo)).map((p) => ({
      linha: n, cliente: nome, campo: p.campo, nivel: p.nivel, origem: 'regra',
      msg: `${p.msg}${p.valor && !String(p.msg).includes(p.valor) ? ` Valor: ${p.valor}` : ''}` }));
    estado.atencao.push(...novas);
    estado.atencao.forEach((a) => { if (a.linha === n) a.cliente = nome; });
  }

  for (const n of remover) {
    const i = indiceDe(estado, n);
    estado.alteracoes.push({ linha: n, campo: REMOVER, de: nomeDaLinha(tipo, estado.linhas[i]), para: '(removida)', regra });
    estado.linhas.splice(i, 1); estado.numeros.splice(i, 1);
    estado.atencao = estado.atencao.filter((a) => a.linha !== n);
  }

  // Repetidos entre linhas, refeitos sobre a planilha atual.
  const itens = estado.linhas.map((l, i) => ({ n: estado.numeros[i], l }));
  if (tipo === 'produtos') {
    estado.atencao = estado.atencao.filter((a) => !CAMPOS_REPETIDOS.includes(a.campo)).concat(avisosRepetidos(itens));
  } else {
    estado.atencao = estado.atencao.filter((a) => a.campo !== DOC_REPETIDO);
    const porDoc = new Map();
    for (const { n, l } of itens) {
      const d = somenteDigitos(l.CNPJ) || somenteDigitos(l.CPF);
      if (d) porDoc.set(d, [...(porDoc.get(d) || []), n]);
    }
    for (const [d, ns] of porDoc) {
      if (ns.length > 1 && ns.some((n) => mexidas.has(n))) {
        estado.atencao.push({ linha: ns[0], cliente: nomeDaLinha(tipo, estado.linhas[indiceDe(estado, ns[0])]), campo: DOC_REPETIDO, nivel: 'erro',
          msg: `O documento ${d} aparece nas linhas ${ns.join(', ')}. O sistema recusa CPF/CNPJ repetido.` });
      }
    }
  }
  estado.alteracoes.sort((a, b) => a.linha - b.linha);
  estado.atencao.sort((a, b) => a.linha - b.linha);
  estado.total.depois = estado.linhas.length;
  return estado;
}

/**
 * Executa um pedido: escolhe as linhas (pela IA, com um índice curto), manda as linhas inteiras
 * em lotes e confere as propostas. Nada é aplicado aqui.
 * @param {(dados) => Promise<{alteracoes, remover, resposta}>} pedirIA
 * @param {(dados) => Promise<{todas: boolean, linhas: number[]}>} [alvoIA]
 */
export async function executarPedido(estado, pedido, { pedirIA, alvoIA, progresso = () => {} }) {
  let linhasAlvo = null;
  if (alvoIA && estado.linhas.length > LOTE) {
    progresso('A IA está localizando as linhas do pedido…');
    const conferir = estado.atencao.map((a) => ({ linha: a.linha, campo: a.campo, msg: a.msg }));
    const a = await alvoIA({ tipo: estado.tipo, pedido, indice: indiceResumido(estado), conferir });
    if (a && !a.todas && Array.isArray(a.linhas) && a.linhas.length) linhasAlvo = a.linhas.map(Number);
  }
  const lotes = lotesDoPedido(estado, linhasAlvo);
  const respostas = [];
  for (let k = 0; k < lotes.length; k++) {
    progresso(lotes.length > 1 ? `A IA está aplicando o pedido (parte ${k + 1} de ${lotes.length})…` : 'A IA está aplicando o pedido…');
    respostas.push(await pedirIA({ tipo: estado.tipo, pedido, linhas: lotes[k] }));
  }
  const textos = [...new Set(respostas.map((r) => txt(r?.resposta)).filter(Boolean))];
  return { ...conferirPropostas(estado, respostas), resposta: textos.join(' ') };
}

export { REMOVER };
