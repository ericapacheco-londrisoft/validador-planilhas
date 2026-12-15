// Correção 100% automática:
//  1) regras fixas (Número, CPF/CNPJ, UF, campos como texto…);
//  2) revisão linha a linha pela IA (Groq), com travas: cada correção é validada antes de ser aplicada;
//  3) limite de caracteres que sobrar: abreviação padrão (e corte, em último caso);
//  4) CPF/CNPJ repetido.
import { processar, abreviarDetalhado, normalizarUF, somenteDigitos, CONFIG } from './regras.js';

const vazio = (v) => v === null || v === undefined || String(v).trim() === '';
const txt = (v) => (vazio(v) ? '' : String(v).trim());

// Campos que vão para a IA. Documentos, inscrição, e-mail, telefones e contato NÃO são enviados.
export const CAMPOS_IA = ['Nome / Razão social', 'Nome fantasia', 'Endereço', 'Número', 'Complemento', 'Bairro', 'Cidade', 'UF', 'CEP'];
// Campos que a IA pode alterar.
const EDITAVEIS = new Set(['Nome / Razão social', 'Nome fantasia', 'Endereço', 'Número', 'Complemento', 'Bairro', 'Cidade', 'UF', 'CEP']);
const TAMANHO_LOTE = 20;

// Números presentes no texto, sem zeros à esquerda ("Lote 07,09" -> ["7","9"]).
const numeros = (t) => (String(t ?? '').match(/\d+/g) || []).map((n) => String(Number(n)));
// O resumo manteve todos os números do original?
function manteveNumeros(original, resumo) {
  const resto = numeros(resumo);
  return numeros(original).every((n) => { const i = resto.indexOf(n); if (i < 0) return false; resto.splice(i, 1); return true; });
}

// Problemas que o programa já detecta e que a IA deve olhar com atenção.
function alertasDaLinha(l) {
  const a = [];
  const end = txt(l['Endereço']);
  if (vazio(l['Número']) && /,\s*\d+\b/.test(end) && !/\bKM\b/i.test(end)) a.push('O Número está vazio e o Endereço parece conter o número do imóvel.');
  for (const [c, v] of Object.entries(l)) {
    if (typeof v === 'string' && / {2,}/.test(v.trim())) a.push(`${c} tem espaços duplicados.`);
  }
  return a;
}

// Corta no último espaço que caiba no limite (último recurso, sempre sinalizado no relatório).
function cortarNoLimite(texto, limite) {
  const t = texto.trim();
  if (t.length <= limite) return t;
  const corte = t.slice(0, limite + 1).lastIndexOf(' ');
  return t.slice(0, corte > limite * 0.6 ? corte : limite).replace(/[\s,;-]+$/, '');
}

// Valida uma correção da IA. Devolve o valor normalizado ou lança o motivo da recusa.
function validarCorrecao(c, linhaAtual, cabecalhos, config) {
  if (!EDITAVEIS.has(c.campo)) throw new Error(`a IA não pode alterar o campo ${c.campo}`);
  if (!cabecalhos.includes(c.campo)) throw new Error(`a coluna ${c.campo} não existe na planilha`);
  const novo = txt(c.valor);
  const limite = config.limites[c.campo];
  if (limite && novo.length > limite) throw new Error(`ficaria com ${novo.length} caracteres (limite ${limite})`);
  if (c.campo === 'Número' && novo && !/^\d+$/.test(novo)) throw new Error('o Número só aceita dígitos');
  if (c.campo === 'UF') {
    const uf = normalizarUF(novo);
    if (!uf || uf !== novo) throw new Error('UF inválida');
  }
  if (c.campo === 'CEP' && somenteDigitos(novo).length !== 8) throw new Error('CEP precisa ter 8 dígitos');
  if (c.campo === 'Nome / Razão social' && !novo) throw new Error('o nome não pode ficar vazio');
  if (txt(linhaAtual[c.campo]) === novo) return null; // nada muda
  return novo;
}

/**
 * @param {object[]} linhas
 * @param {string[]} cabecalhos
 * @param {object} opcoes
 * @param {(lote: object[]) => Promise<{linha:number, campo:string, valor:string, motivo:string, confianca:string}[]>} [opcoes.analisarIA]
 * @param {(itens: {id:string, campo:string, limite:number, texto:string}[]) => Promise<Record<string,string>>} [opcoes.resumirIA]
 * @param {(msg:string) => void} [opcoes.progresso]
 */
export async function corrigirTudo(linhas, cabecalhos, { analisarIA, resumirIA, progresso = () => {}, config = CONFIG } = {}) {
  progresso('Aplicando as regras de validação…');
  const r = processar(linhas, cabecalhos, config);
  const final = r.linhas.map((l) => ({ ...l }));
  const alteracoes = [...r.alteracoes];
  const atencao = [];
  const nomeDa = (n) => final[n - 2]?.['Nome / Razão social'] ?? '';
  const iaInfo = { usada: false, erro: null, aplicadas: 0, sugeridas: 0, recusadas: 0 };

  // ---------- 2) Revisão pela IA ----------
  if (analisarIA) {
    const total = final.length;
    for (let ini = 0; ini < total; ini += TAMANHO_LOTE) {
      const fim = Math.min(ini + TAMANHO_LOTE, total);
      progresso(`A IA está revisando as linhas ${ini + 2} a ${fim + 1} de ${total + 1}…`);
      const lote = final.slice(ini, fim).map((l, k) => {
        const dados = Object.fromEntries(CAMPOS_IA.filter((c) => cabecalhos.includes(c)).map((c) => [c, txt(l[c])]));
        const alertas = alertasDaLinha(dados);
        return { linha: ini + k + 2, ...dados, ...(alertas.length ? { _alertas: alertas } : {}) };
      });
      let correcoes;
      try {
        correcoes = await analisarIA(lote);
        iaInfo.usada = true;
      } catch (e) {
        iaInfo.erro = e.message || String(e);
        break; // sem IA no resto: segue só com as regras
      }
      // Agrupa por linha: as correções de uma linha entram juntas ou não entram.
      const porLinha = new Map();
      for (const c of correcoes || []) {
        const n = Number(c?.linha);
        if (!Number.isInteger(n) || n < ini + 2 || n > fim + 1) continue;
        if (!porLinha.has(n)) porLinha.set(n, []);
        porLinha.get(n).push(c);
      }
      for (const [n, lista] of porLinha) {
        const linha = final[n - 2];
        const validas = []; const recusas = [];
        for (const c of lista) {
          try {
            const novo = validarCorrecao(c, linha, cabecalhos, config);
            if (novo !== null) validas.push({ ...c, novo });
          } catch (e) { recusas.push(`${c.campo} → "${txt(c.valor)}" (${e.message})`); }
        }
        // Resumo de campo acima do limite conta como confiável se couber e mantiver os números.
        const confiavel = (c) => String(c.confianca).toLowerCase() === 'alta'
          || (config.limites[c.campo] && txt(linha[c.campo]).length > config.limites[c.campo] && manteveNumeros(linha[c.campo], c.novo));
        const confiante = validas.length && validas.every(confiavel);
        if (validas.length && !recusas.length && confiante) {
          for (const c of validas) {
            alteracoes.push({ linha: n, campo: c.campo, de: linha[c.campo] ?? '', para: c.novo, regra: `IA: ${txt(c.motivo) || 'correção'}` });
            linha[c.campo] = c.novo;
            iaInfo.aplicadas++;
          }
        } else if (validas.length || recusas.length) {
          const sugestao = validas.map((c) => `${c.campo}: "${txt(linha[c.campo]) || '(vazio)'}" → "${c.novo || '(vazio)'}" (${txt(c.motivo)})`);
          atencao.push({ linha: n, cliente: nomeDa(n), campo: 'Sugestão da IA (não aplicada)',
            msg: [...sugestao, ...recusas.map((x) => `Recusada: ${x}`)].join(' · ')
              + (recusas.length ? '' : ' · Não aplicada porque a IA não tinha certeza.') });
          iaInfo.sugeridas += validas.length; iaInfo.recusadas += recusas.length;
        }
      }
    }
  }

  // ---------- 3) Limite de caracteres que ainda sobrou ----------
  const longos = [];
  for (const [campo, limite] of Object.entries(config.limites)) {
    if (!cabecalhos.includes(campo)) continue;
    final.forEach((l, i) => { if (txt(l[campo]).length > limite) longos.push({ id: `${i + 2}|${campo}`, linha: i + 2, campo, limite, texto: txt(l[campo]) }); });
  }
  let resumosIA = {};
  if (longos.length && resumirIA && !iaInfo.erro) {
    progresso(`A IA está resumindo ${longos.length} texto(s) acima do limite…`);
    try { resumosIA = (await resumirIA(longos.map(({ id, campo, limite, texto }) => ({ id, campo, limite, texto })))) || {}; iaInfo.usada = true; }
    catch (e) { iaInfo.erro = e.message || String(e); }
  }
  for (const it of longos) {
    const { linha: n, campo, limite, texto: v } = it;
    const ia = txt(resumosIA[it.id]);
    let novo; let regra;
    if (ia && ia.length <= limite && manteveNumeros(v, ia)) {
      novo = ia; regra = `${campo} resumido para até ${limite} caracteres (IA)`; iaInfo.aplicadas++;
    } else {
      if (ia) {
        atencao.push({ linha: n, cliente: nomeDa(n), campo, msg: `Resumo da IA recusado ("${ia}": ${ia.length > limite ? `${ia.length} caracteres` : 'perdeu números do original'}). Usada a abreviação padrão.` });
        iaInfo.recusadas++;
      }
      const ab = abreviarDetalhado(v, limite, { preservarPrimeira: campo === 'Nome / Razão social' });
      novo = ab.texto; regra = `${campo} resumido para até ${limite} caracteres (abreviação padrão)`;
      if (novo.length > limite) {
        novo = cortarNoLimite(novo, limite);
        regra = `${campo} cortado no limite de ${limite} caracteres`;
        atencao.push({ linha: n, cliente: nomeDa(n), campo, msg: `Não foi possível resumir sem cortar. Original: "${v}". Ficou: "${novo}".` });
      } else if (ab.removidas.length) {
        atencao.push({ linha: n, cliente: nomeDa(n), campo, msg: `Para caber, saíram as palavras: ${ab.removidas.join(', ')}. Original: "${v}". Ficou: "${novo}".` });
      }
    }
    alteracoes.push({ linha: n, campo, de: v, para: novo, regra });
    final[n - 2][campo] = novo;
  }

  // ---------- 4) CPF/CNPJ repetido ----------
  const remover = new Set();
  for (const p of r.pendencias.filter((x) => x.tipo === 'duplicado')) {
    const manter = p.manterSugerido;
    for (const n of p.grupo.filter((x) => x !== manter)) {
      for (const c of cabecalhos) {
        if (vazio(final[manter - 2][c]) && !vazio(final[n - 2][c])) {
          alteracoes.push({ linha: manter, campo: c, de: '', para: final[n - 2][c], regra: 'Campo vazio completado com a linha repetida' });
          final[manter - 2][c] = final[n - 2][c];
        }
      }
      const diferentes = cabecalhos.filter((c) => !vazio(final[n - 2][c]) && String(final[n - 2][c]) !== String(final[manter - 2][c]))
        .map((c) => `${c}: ${final[n - 2][c]}`);
      alteracoes.push({ linha: n, campo: '(linha inteira)', de: nomeDa(n), para: '(removida)', regra: 'Linha removida: CPF/CNPJ repetido (o sistema recusa)' });
      atencao.push({ linha: n, cliente: nomeDa(n), campo: 'CPF/CNPJ repetido',
        msg: `Removida porque repete o documento da linha ${manter}, que foi mantida.`
          + (diferentes.length ? ` Dados que só existiam nela: ${diferentes.join(' · ')}.` : '') });
      remover.add(n);
    }
  }

  // ---------- Avisos das regras ----------
  for (const p of r.pendencias.filter((x) => !['limite', 'duplicado'].includes(x.tipo))) {
    atencao.push({ linha: p.linha, cliente: nomeDa(p.linha), campo: p.campo, msg: `${p.msg}${vazio(p.valor) ? '' : ` Valor: ${p.valor}`}`, origem: 'regra' });
  }

  alteracoes.sort((a, b) => a.linha - b.linha);
  atencao.sort((a, b) => a.linha - b.linha);
  const linhasFinais = final.filter((_, i) => !remover.has(i + 2));
  return { linhas: linhasFinais, numeros: final.map((_, i) => i + 2).filter((n) => !remover.has(n)), alteracoes, atencao, ia: iaInfo, erroIA: iaInfo.erro,
    total: { antes: linhas.length, depois: linhasFinais.length } };
}

export { cortarNoLimite, manteveNumeros, validarCorrecao };
