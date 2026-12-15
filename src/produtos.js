// Validação e correção automática da planilha de importação de PRODUTOS.
// Limites e tipos vêm do DDL da tabela PRODUTO (só os campos que a planilha importa).
import { abreviarDetalhado } from './regras.js';
import { cortarNoLimite, manteveNumeros } from './automatico.js';

// Coluna da planilha -> regra (campo do DDL entre parênteses no comentário)
export const CAMPOS_PRODUTO = {
  'Código interno': { campo: 'CODIGO', tipo: 'codigo', max: 20, obrigatorio: true }, // CHAR(20)
  'Nome': { campo: 'NOME', tipo: 'texto', max: 60, obrigatorio: true }, // CHAR(60)
  'Código de barras': { campo: 'CODBARRA', tipo: 'barras', max: 20 }, // CHAR(20)
  'Código auxiliar': { campo: 'CODAUX', tipo: 'inteiro', digitos: 16 }, // NUMERIC(16,0)
  'Descrição complementar': { campo: 'DESC1', tipo: 'texto', max: 60 }, // CHAR(60)
  'Unidade de medida': { campo: 'MEDIDA', tipo: 'medida', max: 5 }, // CHAR(5)
  'Preço de custo': { campo: 'CUSTO', tipo: 'decimal', p: 16, s: 4, preco: true }, // NUMERIC(16,4)
  'Estoque atual': { campo: 'QUANTIDADE', tipo: 'decimal', p: 12, s: 3 }, // NUMERIC(12,3)
  'Preço de venda': { campo: 'VENDA', tipo: 'decimal', p: 17, s: 6, preco: true }, // NUMERIC(17,6)
  'Preço atacado': { campo: 'VENDATACADO', tipo: 'decimal', p: 17, s: 6, preco: true }, // NUMERIC(17,6)
  'Grupo': { campo: 'GRUPO', tipo: 'inteiro', digitos: 6 }, // NUMERIC(6,0)
  'Subgrupo': { campo: 'SUBGRUPO', tipo: 'inteiro', digitos: 6 }, // NUMERIC(6,0)
  'Setor': { campo: 'SETOR', tipo: 'inteiro', digitos: 6 }, // NUMERIC(6,0)
  'NCM': { campo: 'NCM', tipo: 'ncm' }, // CHAR(8)
  'CEST': { campo: 'CEST', tipo: 'cest' }, // INTEGER (7 dígitos)
  'Localização': { campo: 'LOCALIZA', tipo: 'texto', max: 40 }, // CHAR(40)
  'Código de unidade': { campo: 'UNIDADE', tipo: 'inteiro', digitos: 6 }, // NUMERIC(6,0)
  'Quantidade mínima': { campo: 'MINIMA', tipo: 'decimal', p: 12, s: 3 }, // NUMERIC(12,3)
  'Grupo de tributação': { campo: 'GRUPOTRIBUTACAO', tipo: 'inteiro', maxValor: 2147483647 }, // INTEGER
  'Observação': { campo: 'OBSERVACAO', tipo: 'texto' }, // BLOB (sem limite)
};
export const COLUNAS_PRODUTO = Object.keys(CAMPOS_PRODUTO);
export const LIMITES_PRODUTO = Object.fromEntries(Object.entries(CAMPOS_PRODUTO).filter(([, r]) => r.tipo === 'texto' && r.max).map(([c, r]) => [c, r.max]));

// Unidades longas demais para o campo (CHAR 5) ou escritas por extenso.
const UNIDADES = {
  UNIDADE: 'UN', UNIDADES: 'UN', UNID: 'UN', UND: 'UN', UNI: 'UN', 'UN.': 'UN',
  PECA: 'PC', PECAS: 'PC', 'PÇ': 'PC', PCA: 'PC', QUILO: 'KG', QUILOS: 'KG', KILO: 'KG', KILOS: 'KG', KGS: 'KG',
  QUILOGRAMA: 'KG', GRAMA: 'G', GRAMAS: 'G', GRS: 'G', CAIXA: 'CX', CAIXAS: 'CX', PACOTE: 'PCT', PACOTES: 'PCT',
  METRO: 'M', METROS: 'M', MTS: 'M', LITROS: 'L', LITRO: 'L', LTS: 'L', DUZIA: 'DZ', PAR: 'PAR', FARDO: 'FD',
  ROLO: 'RL', GALAO: 'GL', SACO: 'SC', LATA: 'LT', FRASCO: 'FR', CONJUNTO: 'CJ', KIT: 'KIT', JOGO: 'JG',
  M2: 'M2', 'M²': 'M2', M3: 'M3', 'M³': 'M3',
};

const vazio = (v) => v === null || v === undefined || String(v).trim() === '';
const txt = (v) => (vazio(v) ? '' : String(v).replace(/\s+/g, ' ').trim());
const semAcento = (s) => String(s).normalize('NFD').replace(/[̀-ͯ]/g, '');
const digitos = (v) => String(v ?? '').replace(/\D/g, '');

// ---------- Números ----------
// Aceita 10 | 10,5 | 10.5 | 1.234,56 | 1,234.56 | R$ 19,90 | número do Excel.
// Devolve { valor, ambiguo } ou null se não for número.
export function lerNumero(v) {
  if (typeof v === 'number') return Number.isFinite(v) ? { valor: v, ambiguo: false } : null;
  let s = txt(v).replace(/^R\$\s*/i, '').replace(/\s/g, '');
  if (!s) return null;
  if (/e[+-]?\d+$/i.test(s)) return null; // notação científica: valor já foi perdido
  if (!/^-?[\d.,]+$/.test(s)) return null;
  let ambiguo = false;
  const ultPonto = s.lastIndexOf('.'); const ultVirg = s.lastIndexOf(',');
  if (ultPonto >= 0 && ultVirg >= 0) {
    const dec = ultPonto > ultVirg ? '.' : ',';
    const mil = dec === '.' ? ',' : '.';
    s = s.split(mil).join('').replace(dec, '.');
  } else if (ultVirg >= 0) {
    if ((s.match(/,/g) || []).length > 1) s = s.replace(/,/g, ''); // 1,234,567
    else s = s.replace(',', '.');
  } else if (ultPonto >= 0) {
    if ((s.match(/\./g) || []).length > 1) s = s.replace(/\./g, ''); // 1.234.567
    else if (/^-?\d{1,3}\.\d{3}$/.test(s)) ambiguo = true; // "1.234": mil ou 1,234?
  }
  const n = Number(s);
  return Number.isFinite(n) ? { valor: n, ambiguo } : null;
}

// 19.9 -> "19,90" (preço: mínimo 2 casas); 1.5 -> "1,5"; 100 -> "100"
export function formatarNumero(n, { minCasas = 0, maxCasas = 6 } = {}) {
  const [int, dec = ''] = n.toFixed(maxCasas).split('.');
  const casas = dec.replace(/0+$/, '').padEnd(minCasas, '0');
  return casas ? `${int},${casas}` : int;
}

// ---------- GTIN / EAN ----------
export function gtinValido(cod) {
  const d = digitos(cod);
  if (![8, 12, 13, 14].includes(d.length) || d !== String(cod)) return false;
  const corpo = d.slice(0, -1).split('').reverse();
  const soma = corpo.reduce((acc, x, i) => acc + Number(x) * (i % 2 === 0 ? 3 : 1), 0);
  return (10 - (soma % 10)) % 10 === Number(d.at(-1));
}

/**
 * Regras fixas.
 * @returns {{linhas, alteracoes, pendencias}} pendencias: { linha, campo, tipo, nivel, msg, valor }
 */
export function processarProdutos(linhasEntrada, cabecalhos) {
  const tem = (c) => cabecalhos.includes(c);
  const linhas = linhasEntrada.map((l) => ({ ...l }));
  const alteracoes = [];
  const pendencias = [];
  const alterar = (i, campo, para, regra) => {
    const de = linhas[i][campo];
    if (String(de ?? '') === String(para ?? '')) return;
    alteracoes.push({ linha: i + 2, campo, de: de ?? '', para: para ?? '', regra });
    linhas[i][campo] = para;
  };
  const pend = (i, campo, nivel, msg, valor) => pendencias.push({ linha: i + 2, campo, nivel, msg, valor: valor ?? '' });

  // Tamanho dominante dos códigos internos com zeros à esquerda (ex.: "000123" -> 6)
  const codigos = linhas.map((l) => (typeof l['Código interno'] === 'string' ? l['Código interno'].trim() : '')).filter((c) => /^0\d+$/.test(c));
  const tamanhos = codigos.reduce((m, c) => m.set(c.length, (m.get(c.length) || 0) + 1), new Map());
  const tamanhoPadrao = [...tamanhos].sort((a, b) => b[1] - a[1])[0]?.[0];

  linhas.forEach((l, i) => {
    for (const [col, r] of Object.entries(CAMPOS_PRODUTO)) {
      if (!tem(col)) continue;
      const original = l[col];
      if (vazio(original)) {
        if (r.obrigatorio) pend(i, col, 'erro', `${col} é obrigatório e está vazio.`);
        if (!vazio(original) || (typeof original === 'string' && original !== '')) alterar(i, col, '', 'Espaços sobrando');
        continue;
      }
      let v = typeof original === 'number' ? String(original) : txt(original);
      if (typeof original === 'string' && v !== original) alterar(i, col, v, 'Espaços sobrando ou duplicados');

      switch (r.tipo) {
        case 'codigo': {
          if (typeof original === 'number' && tamanhoPadrao && v.length < tamanhoPadrao && /^\d+$/.test(v)) {
            alterar(i, col, v.padStart(tamanhoPadrao, '0'), `Zeros à esquerda recolocados (os códigos têm ${tamanhoPadrao} dígitos)`);
          } else if (typeof original === 'number') alterar(i, col, v, 'Gravado como texto');
          if (v.length > r.max) pend(i, col, 'erro', `${col} tem ${v.length} caracteres (limite ${r.max}).`, v);
          break;
        }
        case 'texto':
          if (typeof original === 'number') alterar(i, col, v, 'Gravado como texto');
          break; // limite é tratado depois (IA / abreviação)
        case 'medida': {
          const chave = semAcento(v).toUpperCase().replace(/\s+/g, '');
          const nova = UNIDADES[chave] || UNIDADES[chave.replace(/\.$/, '')] || chave.replace(/\.$/, '');
          if (nova !== v) alterar(i, col, nova, nova === v.toUpperCase() ? 'Unidade em maiúsculas' : 'Unidade padronizada');
          if (nova.length > r.max) pend(i, col, 'erro', `Unidade "${nova}" tem ${nova.length} caracteres (limite ${r.max}).`, nova);
          break;
        }
        case 'barras': {
          if (/e[+-]?\d+$/i.test(v)) { pend(i, col, 'erro', 'Código de barras em notação científica: os dígitos foram perdidos no Excel. Digite de novo.', v); break; }
          let cod = v.replace(/\s/g, '');
          if (/^\d+$/.test(cod) && !gtinValido(cod)) {
            // zero à esquerda perdido (Excel tratou como número)
            const alvo = [8, 12, 13, 14].find((t) => t > cod.length);
            if (alvo && gtinValido(cod.padStart(alvo, '0'))) cod = cod.padStart(alvo, '0');
          }
          if (cod !== v) alterar(i, col, cod, cod.length > v.replace(/\s/g, '').length ? 'Zero à esquerda do código de barras recolocado' : 'Código de barras sem espaços');
          else if (typeof original === 'number') alterar(i, col, cod, 'Gravado como texto');
          if (cod.length > r.max) pend(i, col, 'erro', `Código de barras com ${cod.length} caracteres (limite ${r.max}).`, cod);
          else if (/^\d+$/.test(cod) && [8, 12, 13, 14].includes(cod.length) && !gtinValido(cod)) pend(i, col, 'aviso', 'Dígito verificador do código de barras (EAN/GTIN) não confere.', cod);
          break;
        }
        case 'inteiro': {
          const n = lerNumero(original);
          if (!n || !Number.isInteger(n.valor) || n.valor < 0) { pend(i, col, 'erro', `${col} precisa ser um número inteiro.`, v); break; }
          const s = String(n.valor);
          if (r.digitos && s.length > r.digitos) pend(i, col, 'erro', `${col} tem ${s.length} dígitos (limite ${r.digitos}).`, s);
          if (r.maxValor && n.valor > r.maxValor) pend(i, col, 'erro', `${col} acima do máximo permitido.`, s);
          if (r.digitos > 15 && typeof original === 'number' && n.valor > Number.MAX_SAFE_INTEGER) pend(i, col, 'erro', 'Número grande demais para o Excel: os últimos dígitos podem ter sido perdidos.', s);
          if (s !== v) alterar(i, col, s, 'Número inteiro sem formatação');
          else if (typeof original === 'number') alterar(i, col, s, 'Gravado como texto');
          break;
        }
        case 'decimal': {
          const n = lerNumero(original);
          if (!n) { pend(i, col, 'erro', `${col} não é um número válido.`, v); break; }
          const arred = Number(n.valor.toFixed(r.s));
          const inteiros = String(Math.trunc(Math.abs(arred))).length;
          if (inteiros > r.p - r.s) { pend(i, col, 'erro', `${col} grande demais (máximo ${r.p - r.s} dígitos antes da vírgula).`, v); break; }
          if (r.preco && arred < 0) pend(i, col, 'erro', `${col} negativo.`, v);
          if (n.ambiguo) pend(i, col, 'aviso', `"${v}" foi lido como ${formatarNumero(n.valor, { maxCasas: r.s })}. Se era milhar (${formatarNumero(n.valor * 1000)}), corrija.`, v);
          const novo = formatarNumero(arred, { minCasas: r.preco ? 2 : 0, maxCasas: r.s });
          if (novo !== v) alterar(i, col, novo, arred !== n.valor ? `Arredondado para ${r.s} casas decimais` : 'Número no formato do sistema (vírgula decimal)');
          break;
        }
        case 'ncm': {
          let d = digitos(v);
          if (d.length === 7) d = `0${d}`; // zero à esquerda perdido (capítulos 01 a 09)
          if (d.length !== 8 || /[^\d.\s-]/.test(v)) { pend(i, col, 'erro', 'NCM precisa ter 8 dígitos.', v); break; }
          if (d !== v) alterar(i, col, d, d.length > digitos(v).length ? 'NCM com o zero à esquerda recolocado' : 'NCM só com números');
          break;
        }
        case 'cest': {
          let d = digitos(v);
          if (d.length === 6) d = `0${d}`;
          if (d.length !== 7 || /[^\d.\s-]/.test(v)) { pend(i, col, 'erro', 'CEST precisa ter 7 dígitos.', v); break; }
          if (d !== v) alterar(i, col, d, 'CEST só com números');
          break;
        }
        default:
      }
    }

    // Coerência de preços (só aviso)
    const custo = lerNumero(linhas[i]['Preço de custo'])?.valor;
    const venda = lerNumero(linhas[i]['Preço de venda'])?.valor;
    const atac = lerNumero(linhas[i]['Preço atacado'])?.valor;
    if (custo > 0 && venda > 0 && venda < custo) pend(i, 'Preço de venda', 'aviso', `Preço de venda (${formatarNumero(venda, { minCasas: 2 })}) menor que o custo (${formatarNumero(custo, { minCasas: 2 })}).`);
    if (venda > 0 && atac > venda) pend(i, 'Preço atacado', 'aviso', `Preço de atacado (${formatarNumero(atac, { minCasas: 2 })}) maior que o de venda (${formatarNumero(venda, { minCasas: 2 })}).`);
  });

  return { linhas, alteracoes, pendencias };
}

/**
 * Correção 100% automática de produtos: regras -> revisão por IA (opcional) -> limites -> repetidos.
 */
export async function corrigirProdutos(linhas, cabecalhos, { analisarIA, resumirIA, progresso = () => {} } = {}) {
  progresso('Aplicando as regras do cadastro de produtos…');
  const r = processarProdutos(linhas, cabecalhos);
  const final = r.linhas;
  const alteracoes = [...r.alteracoes];
  const atencao = r.pendencias.map((p) => ({ linha: p.linha, cliente: txt(final[p.linha - 2]?.Nome), campo: p.campo,
    msg: `${p.msg}${p.valor && !p.msg.includes(p.valor) ? ` Valor: ${p.valor}` : ''}`, nivel: p.nivel, origem: 'regra' }));
  const nomeDa = (n) => txt(final[n - 2]?.Nome);
  const iaInfo = { usada: false, erro: null, aplicadas: 0, sugeridas: 0, recusadas: 0 };
  const EDITAVEIS_IA = ['Nome', 'Descrição complementar', 'Localização'];

  // ---------- Revisão pela IA (nome e descrição: digitação, palavras grudadas, espaços) ----------
  if (analisarIA) {
    const LOTE = 25;
    for (let ini = 0; ini < final.length; ini += LOTE) {
      const fim = Math.min(ini + LOTE, final.length);
      progresso(`A IA está revisando os produtos ${ini + 2} a ${fim + 1} de ${final.length + 1}…`);
      const lote = final.slice(ini, fim).map((l, k) => ({ linha: ini + k + 2,
        ...Object.fromEntries(['Nome', 'Descrição complementar', 'Unidade de medida', 'Localização'].filter((c) => cabecalhos.includes(c)).map((c) => [c, txt(l[c])])) }));
      let correcoes;
      try { correcoes = await analisarIA(lote); iaInfo.usada = true; } catch (e) { iaInfo.erro = e.message || String(e); break; }
      for (const c of correcoes || []) {
        const n = Number(c?.linha);
        if (!Number.isInteger(n) || n < ini + 2 || n > fim + 1) continue;
        const linha = final[n - 2];
        const novo = txt(c.valor);
        let motivoRecusa = null;
        if (!EDITAVEIS_IA.includes(c.campo) || !cabecalhos.includes(c.campo)) motivoRecusa = `a IA não pode alterar ${c.campo}`;
        else if (c.campo === 'Nome' && !novo) motivoRecusa = 'o nome não pode ficar vazio';
        else if (LIMITES_PRODUTO[c.campo] && novo.length > LIMITES_PRODUTO[c.campo]) motivoRecusa = `ficaria com ${novo.length} caracteres`;
        else if (!manteveNumeros(linha[c.campo], novo) && txt(linha[c.campo]).length <= (LIMITES_PRODUTO[c.campo] || Infinity)) motivoRecusa = 'mudaria números do texto';
        if (novo === txt(linha[c.campo])) continue;
        if (!motivoRecusa && String(c.confianca).toLowerCase() === 'alta') {
          alteracoes.push({ linha: n, campo: c.campo, de: linha[c.campo] ?? '', para: novo, regra: `IA: ${txt(c.motivo) || 'correção'}` });
          linha[c.campo] = novo; iaInfo.aplicadas++;
        } else {
          atencao.push({ linha: n, cliente: nomeDa(n), campo: 'Sugestão da IA (não aplicada)', nivel: 'aviso',
            msg: `${c.campo}: "${txt(linha[c.campo])}" → "${novo}" (${txt(c.motivo)})${motivoRecusa ? ` · Recusada: ${motivoRecusa}` : ' · A IA não tinha certeza.'}` });
          if (motivoRecusa) iaInfo.recusadas++; else iaInfo.sugeridas++;
        }
      }
    }
  }

  // ---------- Limites de caracteres (IA focada -> abreviação padrão -> corte) ----------
  const longos = [];
  for (const [campo, limite] of Object.entries(LIMITES_PRODUTO)) {
    if (!cabecalhos.includes(campo)) continue;
    final.forEach((l, i) => { if (txt(l[campo]).length > limite) longos.push({ id: `${i + 2}|${campo}`, linha: i + 2, campo, limite, texto: txt(l[campo]) }); });
  }
  let resumosIA = {};
  if (longos.length && resumirIA && !iaInfo.erro) {
    progresso(`A IA está resumindo ${longos.length} texto(s) acima do limite…`);
    try { resumosIA = (await resumirIA(longos.map(({ id, campo, limite, texto }) => ({ id, campo, limite, texto })))) || {}; iaInfo.usada = true; } catch (e) { iaInfo.erro = e.message || String(e); }
  }
  for (const it of longos) {
    const ia = txt(resumosIA[it.id]);
    let novo; let regra;
    if (ia && ia.length <= it.limite && manteveNumeros(it.texto, ia)) {
      novo = ia; regra = `${it.campo} resumido para até ${it.limite} caracteres (IA)`; iaInfo.aplicadas++;
    } else {
      if (ia) { atencao.push({ linha: it.linha, cliente: nomeDa(it.linha), campo: it.campo, nivel: 'aviso', msg: `Resumo da IA recusado ("${ia}"). Usada a abreviação padrão.` }); iaInfo.recusadas++; }
      const ab = abreviarDetalhado(it.texto, it.limite, { preservarPrimeira: true });
      novo = ab.texto; regra = `${it.campo} resumido para até ${it.limite} caracteres (abreviação padrão)`;
      if (novo.length > it.limite) {
        novo = cortarNoLimite(novo, it.limite); regra = `${it.campo} cortado no limite de ${it.limite} caracteres`;
        atencao.push({ linha: it.linha, cliente: nomeDa(it.linha), campo: it.campo, nivel: 'aviso', msg: `Não foi possível resumir sem cortar. Original: "${it.texto}". Ficou: "${novo}".` });
      } else if (ab.removidas.length) {
        atencao.push({ linha: it.linha, cliente: nomeDa(it.linha), campo: it.campo, nivel: 'aviso', msg: `Para caber, saíram as palavras: ${ab.removidas.join(', ')}. Ficou: "${novo}".` });
      }
    }
    alteracoes.push({ linha: it.linha, campo: it.campo, de: it.texto, para: novo, regra });
    final[it.linha - 2][it.campo] = novo;
  }

  // ---------- Repetidos ----------
  const remover = new Set();
  const chave = (l) => cabecalhos.map((c) => txt(l[c])).join('\u0001');
  const vistos = new Map(); // linha idêntica
  final.forEach((l, i) => {
    const k = chave(l);
    if (vistos.has(k)) {
      remover.add(i + 2);
      alteracoes.push({ linha: i + 2, campo: '(linha inteira)', de: nomeDa(i + 2), para: '(removida)', regra: `Linha removida: idêntica à linha ${vistos.get(k)}` });
    } else vistos.set(k, i + 2);
  });
  const numeros = final.map((_, i) => i + 2).filter((n) => !remover.has(n));
  atencao.push(...avisosRepetidos(numeros.map((n) => ({ n, l: final[n - 2] }))));

  alteracoes.sort((a, b) => a.linha - b.linha);
  atencao.sort((a, b) => a.linha - b.linha);
  const linhasFinais = final.filter((_, i) => !remover.has(i + 2));
  return { linhas: linhasFinais, numeros, alteracoes, atencao, ia: iaInfo, erroIA: iaInfo.erro, total: { antes: linhas.length, depois: linhasFinais.length } };
}

// Código interno repetido (erro) e código de barras repetido (aviso). itens: [{ n: linha original, l: dados }]
export const CAMPOS_REPETIDOS = ['Código interno repetido', 'Código de barras repetido'];
export function avisosRepetidos(itens) {
  const porCodigo = new Map(); const porBarras = new Map();
  const nome = new Map(itens.map(({ n, l }) => [n, txt(l.Nome)]));
  for (const { n, l } of itens) {
    const cod = txt(l['Código interno']); const bar = txt(l['Código de barras']);
    if (cod) porCodigo.set(cod, [...(porCodigo.get(cod) || []), n]);
    if (bar) porBarras.set(bar, [...(porBarras.get(bar) || []), n]);
  }
  const avisos = [];
  for (const [cod, ns] of porCodigo) {
    if (ns.length > 1) avisos.push({ linha: ns[0], cliente: nome.get(ns[0]), campo: CAMPOS_REPETIDOS[0], nivel: 'erro',
      msg: `O código "${cod}" aparece nas linhas ${ns.join(', ')} com dados diferentes (${ns.map((n) => `"${nome.get(n)}"`).join(' / ')}). O sistema recusa código repetido: corrija na planilha original ou peça a alteração.` });
  }
  for (const [bar, ns] of porBarras) {
    if (ns.length > 1) avisos.push({ linha: ns[0], cliente: nome.get(ns[0]), campo: CAMPOS_REPETIDOS[1], nivel: 'aviso',
      msg: `O código de barras ${bar} aparece nas linhas ${ns.join(', ')}.` });
  }
  return avisos;
}
