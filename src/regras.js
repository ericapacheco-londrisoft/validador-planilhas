// Regras de validação e limpeza da planilha de importação de clientes.
// Módulo puro (sem DOM): recebe linhas e devolve linhas corrigidas, alterações e pendências.

export const CONFIG = {
  limites: {
    'Nome / Razão social': 60,
    'Complemento': 40,
  },
  // Gravados sempre como texto na planilha final: se forem gravados como número,
  // o sistema de importação corta o valor (ex.: 3097 -> 3, 116657645113 -> 1.16658E+11).
  camposTexto: [
    'CNPJ', 'CPF', 'Inscrição estadual', 'Número', 'CEP', 'Telefone', 'Celular',
  ],
};

export const UFS = {
  AC: 'Acre', AL: 'Alagoas', AP: 'Amapá', AM: 'Amazonas', BA: 'Bahia', CE: 'Ceará',
  DF: 'Distrito Federal', ES: 'Espírito Santo', GO: 'Goiás', MA: 'Maranhão',
  MT: 'Mato Grosso', MS: 'Mato Grosso do Sul', MG: 'Minas Gerais', PA: 'Pará',
  PB: 'Paraíba', PR: 'Paraná', PE: 'Pernambuco', PI: 'Piauí', RJ: 'Rio de Janeiro',
  RN: 'Rio Grande do Norte', RS: 'Rio Grande do Sul', RO: 'Rondônia', RR: 'Roraima',
  SC: 'Santa Catarina', SP: 'São Paulo', SE: 'Sergipe', TO: 'Tocantins',
};

// Abreviações, na ordem em que são tentadas (as que menos prejudicam a leitura primeiro).
export const ABREVIACOES = [
  ['SERVICOS', 'SERV'], ['SERVICO', 'SERV'], ['AUXILIARES', 'AUX'], ['AUXILIAR', 'AUX'],
  ['AEROPORTO', 'AEROP'], ['INTERNACIONAL', 'INTERNAC'], ['DISTRIBUICAO', 'DISTRIB'],
  ['DISTRIBUIDORA', 'DISTRIB'], ['IMPORTACAO', 'IMP'], ['EXPORTACAO', 'EXP'],
  ['PRODUTOS', 'PROD'], ['INDUSTRIALIZADOS', 'IND'], ['INDUSTRIA', 'IND'],
  ['INDUSTRIAL', 'IND'], ['COMERCIO', 'COM'], ['ADMINISTRACAO', 'ADM'],
  ['ASSESSORIA', 'ASSESS'], ['AERONAUTICA', 'AERON'], ['AERONAUTICOS', 'AERON'],
  ['PARTICIPACOES', 'PARTICIP'], ['EMPREENDIMENTOS', 'EMPREEND'], ['ENGENHARIA', 'ENG'],
  ['TRANSPORTES', 'TRANSP'], ['TRANSPORTE', 'TRANSP'], ['ESCOLA', 'ESC'],
  ['CONDOMINIO', 'COND'], ['PAVIMENTO', 'PAV'], ['QUADRA', 'QD'], ['LOTES', 'LT'],
  ['LOTE', 'LT'], ['LOJA', 'LJ'], ['PRINCIPAL', 'PRINC'], ['AVENIDA', 'AV'],
  ['RODOVIA', 'ROD'], ['SETOR', 'ST'], ['ANDAR', 'AND'], ['BRASILEIRAS', 'BRAS'],
  ['BRASILEIRA', 'BRAS'], ['ANEXO', 'ANX'], ['EDIFICIO', 'ED'], ['BLOCO', 'BL'], ['SALA', 'SL'],
  // produtos
  ['INOXIDAVEL', 'INOX'], ['SEXTAVADO', 'SEXT'], ['MILIMETRICA', 'MM'], ['MILIMETROS', 'MM'], ['CENTIMETROS', 'CM'],
  ['UNIDADES', 'UN'], ['EMBALAGEM', 'EMB'], ['REFORCADA', 'REF'], ['REFORCADO', 'REF'], ['PRATELEIRA', 'PRAT'],
  ['CORREDOR', 'CORR'], ['DEPOSITO', 'DEP'], ['GAVETA', 'GAV'], ['CENTRAL', 'CENTR'], ['FILIAL', 'FIL'],
  ['PROFISSIONAL', 'PROF'], ['AUTOMATICO', 'AUTOM'], ['ELETRICO', 'ELETR'], ['PLASTICO', 'PLAST'], ['METALICO', 'METAL'],
  ['GALVANIZADO', 'GALV'], ['TRANSPARENTE', 'TRANSP'], ['SORTIDAS', 'SORT'], ['SORTIDOS', 'SORT'], ['ACESSORIOS', 'ACESS'],
  ['COM', 'C/'], ['SEM', 'S/'], ['PARA', 'P/'],
];

const PALAVRAS_LIGACAO = ['DE', 'DA', 'DO', 'DAS', 'DOS', 'EM', 'AO', 'A', 'E'];

export const somenteDigitos = (v) => String(v ?? '').replace(/\D/g, '');
export const semAcento = (s) => String(s).normalize('NFD').replace(/[̀-ͯ]/g, '');
const vazio = (v) => v === null || v === undefined || String(v).trim() === '';
const texto = (v) => (vazio(v) ? '' : String(v).trim());

// ---------- CPF / CNPJ ----------
export function cpfValido(cpf) {
  const d = somenteDigitos(cpf);
  if (d.length !== 11 || /^(\d)\1+$/.test(d)) return false;
  const dv = (n) => {
    let s = 0;
    for (let i = 0; i < n; i++) s += Number(d[i]) * (n + 1 - i);
    const r = (s * 10) % 11;
    return r === 10 ? 0 : r;
  };
  return dv(9) === Number(d[9]) && dv(10) === Number(d[10]);
}

export function cnpjValido(cnpj) {
  const d = somenteDigitos(cnpj);
  if (d.length !== 14 || /^(\d)\1+$/.test(d)) return false;
  const dv = (n) => {
    const pesos = n === 12 ? [5, 4, 3, 2, 9, 8, 7, 6, 5, 4, 3, 2] : [6, 5, 4, 3, 2, 9, 8, 7, 6, 5, 4, 3, 2];
    const s = pesos.reduce((acc, p, i) => acc + Number(d[i]) * p, 0);
    const r = s % 11;
    return r < 2 ? 0 : 11 - r;
  };
  return dv(12) === Number(d[12]) && dv(13) === Number(d[13]);
}

// ---------- UF ----------
export function normalizarUF(valor) {
  const v = texto(valor);
  if (!v) return '';
  const sigla = v.toUpperCase().match(/(?:^|[-\s/(])([A-Z]{2})\)?\s*$/);
  if (sigla && UFS[sigla[1]]) return sigla[1];
  const nome = semAcento(v).toUpperCase().replace(/\s+/g, ' ');
  for (const [uf, n] of Object.entries(UFS)) {
    if (semAcento(n).toUpperCase() === nome) return uf;
  }
  return null; // não reconhecida
}

// ---------- Abreviação ----------
export function sugerirAbreviacao(valor, limite, opcoes = {}) {
  return abreviarDetalhado(valor, limite, opcoes).texto;
}

const TIPOS_SOCIETARIOS = ['LTDA', 'S/A', 'SA', 'S.A', 'S.A.', 'EIRELI', 'ME', 'EPP', 'MEI', 'LTDA.'];
const temDigito = (p) => /\d/.test(p);

// Devolve { texto, removidas }: "removidas" lista palavras descartadas no último passo (para o relatório).
export function abreviarDetalhado(valor, limite, { preservarPrimeira = false } = {}) {
  let s = texto(valor).replace(/\s+/g, ' ');
  const ok = () => s.length <= limite;
  if (ok()) return { texto: s, removidas: [] };
  const endereco = !preservarPrimeira; // complemento/endereço: pode compactar números
  // 1) pontuação dispensável
  s = s.replace(/\s+-\s+/g, ' - ').replace(/\.$/, '').trim();
  if (ok()) return { texto: s, removidas: [] };
  // 1b) palavras grudadas em números: "QUADRAB26" -> "QUADRA B26"
  if (endereco) s = s.replace(/\b(QUADRA|QD|LOTES?|LT|LOJA|LJ|SALA|SL|BLOCO|BL|ANDAR)([A-Z]?\d)/gi, '$1 $2');
  // 2) abreviações, uma palavra por vez (no nome, sem tocar na primeira palavra, que é o nome da empresa)
  const inicio = preservarPrimeira ? 1 : 0;
  for (const [longa, curta] of ABREVIACOES) {
    const palavras = s.split(' ');
    let mudou = false;
    for (let i = inicio; i < palavras.length; i++) {
      const limpa = semAcento(palavras[i]).toUpperCase().replace(/[.,;]+$/, '');
      if (limpa === longa) {
        const fim = palavras[i].match(/[,;]+$/)?.[0] ?? '';
        palavras[i] = curta + fim;
        mudou = true;
        if (palavras.join(' ').length <= limite) break;
      }
    }
    if (mudou) s = palavras.join(' ');
    if (ok()) return { texto: s, removidas: [] };
  }
  // 2b) compacta números (sem perder nenhum): "10 e 20" -> "10/20", "02/04" -> "2/4", "QD F 44" -> "QD F44"
  if (endereco) {
    let antes;
    do { antes = s; s = s.replace(/(\d+)\s+[eE]\s+(\d+)/, '$1/$2'); } while (s !== antes);
    s = s.replace(/[\d/]*\d\/[\d/]+/g, (m) => m.split('/').map((n) => n.replace(/^0+(?=\d)/, '')).join('/'));
    s = s.replace(/\b(QD|LT|BL)\s+([A-Z])\s+(\d+)\b/g, '$1 $2$3');
    if (ok()) return { texto: s, removidas: [] };
  }
  // 3) sem hífen separador e sem ponto de abreviação ("AEROP." -> "AEROP")
  s = s.replace(/\s+-\s+/g, ' ').replace(/\b([A-Za-zÀ-ú]{1,6})\.(?=\s|$)/g, '$1');
  if (ok()) return { texto: s, removidas: [] };
  // 4) sem palavras de ligação no meio do texto
  const palavras = s.split(' ');
  for (let i = palavras.length - 2; i >= 1 && palavras.join(' ').length > limite; i--) {
    const entreNumeros = /\d$/.test(palavras[i - 1]) && /^\d/.test(palavras[i + 1]);
    if (!entreNumeros && PALAVRAS_LIGACAO.includes(semAcento(palavras[i]).toUpperCase())) palavras.splice(i, 1);
  }
  s = palavras.join(' ');
  if (ok()) return { texto: s, removidas: [] };
  // 5) último recurso sem perder números: tira as palavras mais longas que não têm número,
  //    preservando o nome da empresa (1ª palavra), o tipo societário e a palavra antes de cada número (QD, LT, KM…)
  const removidas = [];
  const ps = s.split(' ');
  while (ps.join(' ').length > limite) {
    let alvo = -1;
    ps.forEach((p, i) => {
      if (temDigito(p) || (preservarPrimeira && i === 0)) return;
      if (TIPOS_SOCIETARIOS.includes(p.toUpperCase().replace(/[,;]$/, ''))) return;
      if (i + 1 < ps.length && temDigito(ps[i + 1])) return;
      if (alvo < 0 || p.length > ps[alvo].length) alvo = i;
    });
    if (alvo < 0) break;
    removidas.push(ps[alvo].replace(/[,;]$/, ''));
    ps.splice(alvo, 1);
  }
  return { texto: ps.join(' ').replace(/^[,;\s]+|[,;\s]+$/g, ''), removidas };
}

// ---------- Processamento da planilha ----------
// linhas: array de objetos { [cabeçalho]: valor }, na ordem da planilha (linha 2 em diante)
export function processar(linhas, cabecalhos, config = CONFIG) {
  const alteracoes = []; // { linha, campo, de, para, regra }
  const pendencias = []; // { linha, campo, tipo, nivel, msg, valor, sugestao, limite, grupo }
  const tem = (c) => cabecalhos.includes(c);
  const saida = linhas.map((l) => ({ ...l }));

  const alterar = (i, campo, para, regra) => {
    const de = saida[i][campo];
    if (texto(de) === texto(para) && typeof de === typeof para) return;
    alteracoes.push({ linha: i + 2, campo, de: de ?? '', para: para ?? '', regra });
    saida[i][campo] = para;
  };

  saida.forEach((l, i) => {
    const n = i + 2;

    // 1) CPF que está no campo CNPJ (11 dígitos) e CNPJ que está no campo CPF (14 dígitos)
    if (tem('CNPJ') && tem('CPF')) {
      const dCnpj = somenteDigitos(l.CNPJ);
      const dCpf = somenteDigitos(l.CPF);
      if (dCnpj.length === 11) {
        if (vazio(l.CPF)) {
          alterar(i, 'CPF', texto(l.CNPJ), 'CPF estava no campo CNPJ');
          alterar(i, 'CNPJ', '', 'CPF estava no campo CNPJ');
        } else {
          pendencias.push({ linha: n, campo: 'CNPJ', tipo: 'documento', nivel: 'erro', valor: l.CNPJ,
            msg: 'O CNPJ tem 11 dígitos (é um CPF), mas o campo CPF já está preenchido.' });
        }
      } else if (dCpf.length === 14 && vazio(l.CNPJ)) {
        alterar(i, 'CNPJ', texto(l.CPF), 'CNPJ estava no campo CPF');
        alterar(i, 'CPF', '', 'CNPJ estava no campo CPF');
      }
      const cnpj = somenteDigitos(saida[i].CNPJ);
      const cpf = somenteDigitos(saida[i].CPF);
      if (!cnpj && !cpf) {
        pendencias.push({ linha: n, campo: 'CNPJ', tipo: 'documento', nivel: 'aviso', valor: '', msg: 'Sem CNPJ e sem CPF.' });
      }
      if (cnpj && (cnpj.length !== 14 || !cnpjValido(cnpj))) {
        pendencias.push({ linha: n, campo: 'CNPJ', tipo: 'documento', nivel: 'aviso', valor: saida[i].CNPJ,
          msg: cnpj.length !== 14 ? `O CNPJ tem ${cnpj.length} dígitos.` : 'Os dígitos verificadores do CNPJ não conferem.' });
      }
      if (cpf && (cpf.length !== 11 || !cpfValido(cpf))) {
        pendencias.push({ linha: n, campo: 'CPF', tipo: 'documento', nivel: 'aviso', valor: saida[i].CPF,
          msg: cpf.length !== 11 ? `O CPF tem ${cpf.length} dígitos.` : 'Os dígitos verificadores do CPF não conferem.' });
      }
    }

    // 2) Número: só aceita números. S/N e SN ficam vazios; outro texto vai para o Complemento.
    if (tem('Número') && !vazio(l['Número'])) {
      const num = texto(l['Número']);
      if (/^\d+$/.test(num)) {
        if (num !== l['Número']) alterar(i, 'Número', num, 'Espaços sobrando no início/fim');
      } else if (/^(S\s*\/?\s*N|S\.\s*N\.?|SEM\s+N[UÚ]MERO|N\/?A)$/i.test(num)) {
        alterar(i, 'Número', '', '"Sem número" deixado vazio');
      } else if (tem('Complemento')) {
        const comp = texto(saida[i].Complemento);
        alterar(i, 'Complemento', comp ? `${num}, ${comp}` : num, 'Texto do Número levado para o Complemento');
        alterar(i, 'Número', '', 'Texto do Número levado para o Complemento');
      } else {
        pendencias.push({ linha: n, campo: 'Número', tipo: 'numero', nivel: 'erro', valor: num, msg: 'O Número tem texto e não há coluna Complemento.' });
      }
    }

    // 3) UF: apenas a sigla
    if (tem('UF') && !vazio(l.UF)) {
      const uf = normalizarUF(l.UF);
      if (uf === null) {
        pendencias.push({ linha: n, campo: 'UF', tipo: 'uf', nivel: 'erro', valor: l.UF, msg: 'UF não reconhecida.' });
      } else if (uf !== l.UF) {
        alterar(i, 'UF', uf, 'UF deixada só com a sigla');
      }
    }

    // 4) Campos que devem ir como texto (evita número cortado no sistema)
    for (const c of config.camposTexto) {
      if (tem(c) && typeof saida[i][c] === 'number') {
        alterar(i, c, String(saida[i][c]), 'Gravado como texto para o sistema não cortar o valor');
      }
    }

    // 5) Limite de caracteres
    for (const [c, limite] of Object.entries(config.limites)) {
      if (!tem(c) || vazio(saida[i][c])) continue;
      const v = String(saida[i][c]);
      if (v.trim() !== v && v.trim().length <= limite && v.length > limite) {
        alterar(i, c, v.trim(), 'Espaços sobrando no início/fim');
        continue;
      }
      if (v.trim().length > limite) {
        const sugestao = sugerirAbreviacao(v, limite, { preservarPrimeira: c === 'Nome / Razão social' });
        pendencias.push({ linha: n, campo: c, tipo: 'limite', nivel: 'erro', valor: v.trim(), limite, sugestao,
          msg: `${v.trim().length} caracteres (limite ${limite}).` });
      }
    }
  });

  // 6) Documento repetido (o sistema recusa CPF/CNPJ duplicado)
  const grupos = new Map();
  saida.forEach((l, i) => {
    const d = somenteDigitos(l.CNPJ) || somenteDigitos(l.CPF);
    if (!d) return;
    if (!grupos.has(d)) grupos.set(d, []);
    grupos.get(d).push(i);
  });
  for (const [doc, idxs] of grupos) {
    if (idxs.length < 2) continue;
    const preenchidos = (i) => cabecalhos.filter((c) => !vazio(saida[i][c])).length;
    const manter = [...idxs].sort((a, b) => preenchidos(b) - preenchidos(a) || a - b)[0];
    pendencias.push({ linha: idxs[0] + 2, campo: saida[idxs[0]].CNPJ ? 'CNPJ' : 'CPF', tipo: 'duplicado', nivel: 'erro',
      valor: doc, grupo: idxs.map((i) => i + 2), manterSugerido: manter + 2,
      msg: `O mesmo documento aparece nas linhas ${idxs.map((i) => i + 2).join(', ')}. O sistema recusa repetidos: fique com uma só.` });
  }

  pendencias.sort((a, b) => a.linha - b.linha);
  return { linhas: saida, alteracoes, pendencias };
}

// ---------- Relatório exportado pelo sistema (Relação de Clientes - Completo) ----------
// matriz: array de arrays (cada linha da planilha do relatório)
export function lerRelatorio(matriz) {
  const registros = [];
  let atual = null;
  for (const r of matriz) {
    if (!r || !r.length) continue;
    const rot = texto(r[0]);
    if (rot === 'Nome') {
      atual = { nome: texto(r[1]), fantasia: texto(r[3]), codigo: texto(r[7]) };
      registros.push(atual);
    } else if (!atual) {
      continue;
    } else if (rot === 'Endereco') {
      Object.assign(atual, { endereco: texto(r[1]), cidade: texto(r[3]), uf: texto(r[5]),
        tipoDoc: texto(r[6]).replace('.', ''), documento: texto(r[7]) });
    } else if (rot === 'Contato') {
      Object.assign(atual, { contato: texto(r[1]), fone: texto(r[3]), cep: texto(r[7]) });
    } else if (rot === 'I.Estadual' || rot === 'R.G.') {
      Object.assign(atual, { ie: rot === 'I.Estadual' ? texto(r[1]) : '' });
    }
  }
  return registros;
}

const comparavel = (s) => semAcento(texto(s)).toUpperCase()
  .replace(/[–—\u0096]/g, '-').replace(/\s+/g, ' ');

export function conferirRelatorio(linhas, registros) {
  const doc = (l) => somenteDigitos(l.CNPJ) || somenteDigitos(l.CPF);
  const porDoc = new Map();
  linhas.forEach((l, i) => {
    const d = doc(l);
    if (!d) return;
    if (!porDoc.has(d)) porDoc.set(d, []);
    porDoc.get(d).push({ ...l, _linha: i + 2 });
  });
  const noRelatorio = new Set(registros.map((r) => somenteDigitos(r.documento)));

  const naoImportados = [];
  for (const [d, ls] of porDoc) {
    if (!noRelatorio.has(d)) {
      naoImportados.push({ documento: d, linhas: ls.map((l) => l._linha), nome: texto(ls[0]['Nome / Razão social']),
        motivo: ls.length > 1 ? 'Documento repetido na planilha: o sistema recusou.' : 'Não aparece no relatório.' });
    }
  }
  const semDocumento = linhas.map((l, i) => ({ l, n: i + 2 })).filter(({ l }) => !doc(l))
    .map(({ l, n }) => ({ linha: n, nome: texto(l['Nome / Razão social']) }));

  const aMais = registros.filter((r) => !porDoc.has(somenteDigitos(r.documento)))
    .map((r) => ({ codigo: r.codigo, nome: r.nome, documento: r.documento }));

  const divergencias = [];
  for (const r of registros) {
    const ls = porDoc.get(somenteDigitos(r.documento));
    if (!ls) continue;
    const l = ls[0];
    const add = (campo, planilha, sistema, obs) => divergencias.push({ linha: l._linha, nome: r.nome, campo, planilha, sistema, obs });
    const num = texto(l['Número']);
    const endPlanilha = `${texto(l['Endereço'])}, ${num || '0'}`;
    if (comparavel(r.nome) !== comparavel(l['Nome / Razão social'])) add('Nome / Razão social', texto(l['Nome / Razão social']), r.nome);
    if (r.endereco !== undefined && comparavel(r.endereco) !== comparavel(endPlanilha)) {
      const numSistema = r.endereco.split(',').pop().trim();
      add(num && numSistema !== num ? 'Número' : 'Endereço', num && numSistema !== num ? num : endPlanilha,
        num && numSistema !== num ? numSistema : r.endereco,
        num && numSistema !== num ? 'Número gravado diferente (provavelmente cortado).' : '');
    }
    if (r.cidade !== undefined && comparavel(r.cidade) !== comparavel(l.Cidade)) add('Cidade', texto(l.Cidade), r.cidade);
    if (r.uf !== undefined && r.uf !== (normalizarUF(l.UF) ?? texto(l.UF))) add('UF', texto(l.UF), r.uf);
    if (r.cep !== undefined && somenteDigitos(r.cep) !== somenteDigitos(l.CEP)) add('CEP', texto(l.CEP), r.cep);
    if (r.fone !== undefined && somenteDigitos(r.fone) !== somenteDigitos(l.Telefone)) add('Telefone', texto(l.Telefone), r.fone);
    if (r.ie !== undefined && 'Inscrição estadual' in l) {
      const ieP = texto(l['Inscrição estadual']);
      const cortada = /E\+\d+$/i.test(r.ie) || /,/.test(r.ie);
      if (comparavel(r.ie) !== comparavel(ieP) && (cortada || somenteDigitos(r.ie) !== somenteDigitos(ieP))) {
        add('Inscrição estadual', ieP, r.ie, cortada
          ? 'Gravada como número e cortada pelo sistema.' : '');
      }
    }
  }
  return { naoImportados, semDocumento, aMais, divergencias,
    totalPlanilha: linhas.length, totalRelatorio: registros.length };
}

// O relatório exportado é um XML do Excel 2003 em Windows-1252 (declara ISO-8859-1).
// Decodifica com a codificação certa e trata números com separador de milhar ("66,709,023")
// como texto, para não virarem erro (#NUM!) na leitura.
export function prepararRelatorio(buffer) {
  const bytes = new Uint8Array(buffer);
  const inicio = new TextDecoder('latin1').decode(bytes.slice(0, 200));
  if (!/^\s*<\?xml/.test(inicio)) return null; // não é XML: deixa a biblioteca ler como binário
  const cod = inicio.match(/encoding="([^"]+)"/i)?.[1]?.toLowerCase() ?? 'utf-8';
  const decod = /8859-1|latin|1252/.test(cod) ? 'windows-1252' : cod;
  let xml = new TextDecoder(decod).decode(bytes);
  xml = xml.replace(/ss:Type="Number">([^<]*[^\d.<-][^<]*)</g, 'ss:Type="String">$1<');
  return xml;
}
