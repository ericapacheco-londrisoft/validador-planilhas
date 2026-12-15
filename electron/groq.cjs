// Revisão das linhas da planilha pela API do Groq (compatível com OpenAI).
// Roda no processo principal: a chave nunca chega à janela.
// Revisão automática: recebe só nome e endereço (clientes) ou nome/descrição/localização (produtos).
// Pedidos do usuário e instruções fixas: recebem as linhas inteiras (autorizado pela empresa).
const BASE = 'https://api.groq.com/openai/v1';
const MODELO_PADRAO = 'llama-3.3-70b-versatile';
// Ordem de preferência caso o modelo configurado deixe de existir.
const PREFERIDOS = [/gpt-oss-120b/, /llama-4-maverick/, /llama-3\.3-70b/, /qwen.*32b/, /kimi-k2/, /llama-4-scout/, /gpt-oss-20b/];

const INSTRUCOES = `Você revisa planilhas de importação de CLIENTES de um sistema brasileiro, linha por linha.
As regras fixas (S/N no Número, CPF no CNPJ, UF por extenso, campos como texto) JÁ foram aplicadas antes de você.
Seu trabalho é achar o que uma pessoa atenta corrigiria a mais, sem inventar dados.

O que corrigir (os limites de caracteres são tratados em outra etapa: NÃO resuma textos aqui):
1. ALERTAS: algumas linhas trazem "_alertas" com problemas já detectados. Resolva-os quando der.
2. NÚMERO: só aceita dígitos. Se o Número está vazio e o Endereço termina com o número do imóvel
   (ex.: "AV. EMILIO ANTONON, 855 – HANGAR DUX"), passe o número para "Número", deixe o logradouro no "Endereço"
   e o resto (ex.: "HANGAR DUX") no início do "Complemento". Não faça isso com números que fazem parte do nome da rua
   (ex.: "RUA 7 DE SETEMBRO", "AV 11 DE JUNHO", "AVENIDA 136", "ROD. PR 218", "T 12").
3. ERROS ÓBVIOS de digitação: palavras grudadas ("DEVIRACOPOS" → "DE VIRACOPOS", "QUADRAB26" → "QUADRA B26"),
   espaços duplicados, letras trocadas evidentes ("TAXI AREO" → "TAXI AEREO"). Na dúvida, não mexa.
4. CAMPOS TROCADOS: informação claramente no campo errado (ex.: bairro dentro do complemento quando o Bairro está vazio,
   cidade no bairro). Só quando for evidente.
5. UF: deve ser a sigla e combinar com a Cidade e o CEP. Só corrija se tiver certeza.

O que NÃO fazer:
- Não invente dados que não estão na linha (não complete CEP, bairro, número).
- Não mude maiúsculas/minúsculas nem acentos por estética. Não "melhore" textos que já estão corretos.
- Não remova informação: se mover algo de campo, o conteúdo tem que continuar em algum campo.
- Não altere linhas que estão corretas. A maioria das linhas não precisa de correção.

Responda SOMENTE com JSON no formato:
{"correcoes": [{"linha": 2, "campo": "Complemento", "valor": "novo valor completo do campo", "motivo": "explicação curta em português", "confianca": "alta"}]}
- "valor" é o valor final COMPLETO do campo (não só o trecho). Para esvaziar um campo, use "".
- "campo" deve ser exatamente um dos nomes de coluna recebidos (nunca "_alertas").
- "confianca": "alta" só quando a correção é claramente certa; "media" ou "baixa" nos demais casos.
- Se mover algo entre campos, devolva uma correção para cada campo envolvido.
- Se nada precisar mudar, responda {"correcoes": []}.`;

async function chamar(caminho, chave, corpo, tentativa = 0) {
  const resp = await fetch(`${BASE}${caminho}`, {
    method: corpo ? 'POST' : 'GET',
    headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${chave}` },
    body: corpo ? JSON.stringify(corpo) : undefined,
    signal: AbortSignal.timeout(90000),
  });
  // Limite de uso do plano grátis: espera e tenta de novo (até 4 vezes).
  if (resp.status === 429 && tentativa < 4) {
    const espera = Math.min(60, Number(resp.headers.get('retry-after')) || 5 * (tentativa + 1));
    await new Promise((r) => setTimeout(r, espera * 1000));
    return chamar(caminho, chave, corpo, tentativa + 1);
  }
  const json = await resp.json().catch(() => ({}));
  if (!resp.ok) {
    const msg = json?.error?.message || `HTTP ${resp.status}`;
    const e = new Error(resp.status === 401 ? 'chave do Groq inválida.' : msg);
    e.status = resp.status; e.codigo = json?.error?.code; throw e;
  }
  return json;
}

async function escolherModelo(chave) {
  const { data = [] } = await chamar('/models', chave);
  const ids = data.filter((m) => m.active !== false).map((m) => m.id);
  for (const p of PREFERIDOS) {
    const achou = ids.find((id) => p.test(id));
    if (achou) return achou;
  }
  const generico = ids.find((id) => !/whisper|guard|tts|orpheus|playai|compound/i.test(id));
  if (!generico) throw new Error('Nenhum modelo de texto disponível para esta chave do Groq.');
  return generico;
}

async function pedir(lote, chave, modelo) {
  const json = await chamar('/chat/completions', chave, {
    model: modelo,
    temperature: 0,
    response_format: { type: 'json_object' },
    messages: [
      { role: 'system', content: INSTRUCOES },
      { role: 'user', content: `Linhas para revisar:\n${JSON.stringify(lote, null, 1)}` },
    ],
  });
  const texto = json?.choices?.[0]?.message?.content || '{}';
  const obj = JSON.parse(texto);
  return Array.isArray(obj.correcoes) ? obj.correcoes : [];
}

const modeloInvalido = (e) => e.status === 404 || /model.*(not.*found|decommission|does not exist)/i.test(`${e.codigo} ${e.message}`);

/** Revisa um lote de linhas. @returns {Promise<{correcoes: object[], modelo: string}>} */
async function analisar(lote, chave, modelo = MODELO_PADRAO) {
  try {
    return { correcoes: await pedir(lote, chave, modelo), modelo };
  } catch (e) {
    if (!modeloInvalido(e) && !(e.status === 400 && /model/i.test(e.message))) throw e;
    const novo = await escolherModelo(chave);
    return { correcoes: await pedir(lote, chave, novo), modelo: novo };
  }
}

const INSTRUCOES_RESUMO = `Você encurta campos de um cadastro brasileiro (clientes ou produtos) para caberem no limite de caracteres do sistema.

Regras:
- O resumo de cada item deve ter NO MÁXIMO "limite" caracteres, contando espaços. Isso é obrigatório.
- Mantenha TODOS os números do texto (quadra, lote, sala, km, andar, hangar, número). Pode juntar lotes com "/" e tirar zeros à esquerda (02/04 → 2/4).
- Abrevie antes de remover: SERVICOS→SERV, AUXILIARES→AUX, TRANSPORTE→TRANSP, DISTRIBUICAO→DISTRIB, IMPORTACAO→IMP,
  EXPORTACAO→EXP, PRODUTOS→PROD, ASSESSORIA→ASSESS, PARTICIPACOES→PARTICIP, AERONAUTICA→AERON, INTERNACIONAL→INTERNAC,
  QUADRA→QD, LOTE→LT, LOJA→LJ, SALA→SL, CONDOMINIO→COND, PAVIMENTO→PAV, AEROPORTO→AEROP, PRINCIPAL→PRINC, ANEXO→ANX.
- Em "Nome / Razão social": mantenha o nome da empresa e o tipo societário (LTDA, S/A, S.A., EIRELI, ME).
- Em produtos ("Nome", "Descrição complementar"): mantenha marca, modelo, medidas e quantidades (5KG, M8 X 50MM, 2L, CX 12).
  Abreviações comuns: COM→C/, SEM→S/, PARA→P/, INOXIDAVEL→INOX, UNIDADES→UN, EMBALAGEM→EMB, CAIXA→CX, PACOTE→PCT.
- Corrija palavras grudadas evidentes ("DEVIRACOPOS" → "DE VIRACOPOS", "QUADRAB26" → "QD B26").
- Não invente nada. Se precisar remover palavras, remova as menos importantes (ex.: "Business Style", "ANEXO AO").

Exemplos:
- limite 40: "Condomínio Nasa Business Style Pavimento 10 e 20 Quadra F 44 Lote 02/04/06/38/40 E 42" → "NASA PAV 10/20 QD F44 LT 2/4/6/38/40/42"
- limite 40: "HANGAR AMERICA DO SUL ANEXO AO AEROP. MAL RONDON" → "HANGAR AMERICA DO SUL AEROP MAL RONDON"
- limite 60: "JC DISTRIBUICAO LOGISTICA IMPORTACAO E EXPORTACAO DE PRODUTOS INDUSTRIALIZADOS LTDA" → "JC DISTRIBUICAO LOGISTICA IMP EXP PROD INDUSTRIALIZADOS LTDA"

Responda SOMENTE com JSON: {"resumos": [{"id": "...", "resumo": "..."}]}`;

async function pedirResumo(itens, chave, modelo) {
  const json = await chamar('/chat/completions', chave, {
    model: modelo, temperature: 0, response_format: { type: 'json_object' },
    messages: [
      { role: 'system', content: INSTRUCOES_RESUMO },
      { role: 'user', content: JSON.stringify(itens.map(({ id, campo, limite, texto, aviso }) => ({ id, campo, limite, caracteres_atuais: texto.length, texto, ...(aviso ? { aviso } : {}) })), null, 1) },
    ],
  });
  const obj = JSON.parse(json?.choices?.[0]?.message?.content || '{}');
  return Object.fromEntries((Array.isArray(obj.resumos) ? obj.resumos : []).filter((x) => x && x.id).map((x) => [String(x.id), String(x.resumo ?? '').replace(/\s+/g, ' ').trim()]));
}

/**
 * Resume textos acima do limite. Até 3 rodadas: o que voltar grande demais é reenviado com o tamanho que ficou.
 * @returns {Promise<{resumos: Record<string,string>, modelo: string}>}
 */
async function resumir(itens, chave, modelo = MODELO_PADRAO) {
  const resumos = {};
  let pendentes = itens;
  for (let rodada = 0; rodada < 3 && pendentes.length; rodada++) {
    let r;
    try { r = await pedirResumo(pendentes, chave, modelo); } catch (e) {
      if (!modeloInvalido(e)) throw e;
      modelo = await escolherModelo(chave);
      r = await pedirResumo(pendentes, chave, modelo);
    }
    const proximos = [];
    for (const it of pendentes) {
      const res = r[it.id];
      if (res && res.length <= it.limite) resumos[it.id] = res;
      else proximos.push({ ...it, aviso: res ? `Sua resposta anterior "${res}" tem ${res.length} caracteres; precisa ter no máximo ${it.limite}.` : 'Faltou responder este item.' });
    }
    pendentes = proximos;
  }
  return { resumos, modelo };
}

// Teste rápido da chave (tela de configuração).
async function testarChave(chave, modelo = MODELO_PADRAO) {
  const { correcoes, modelo: usado } = await analisar([{
    linha: 2, 'Nome / Razão social': 'TESTE SERVICOS AUXILIARES DE TRANSPORTE AEREO E ADMINISTRACAO LTDA',
    Endereço: 'AV. BRASIL, 1200', Número: '', Complemento: 'SALA 4', Bairro: 'CENTRO', Cidade: 'Londrina', UF: 'PR', CEP: '86010-000',
  }], chave, modelo);
  return { ok: true, modelo: usado, exemplo: correcoes.map((c) => `${c.campo}: ${c.valor}`).join(' | ') || '(nenhuma correção)' };
}

const INSTRUCOES_PRODUTOS = `Você revisa planilhas de importação de PRODUTOS de um sistema brasileiro, linha por linha.
Regras fixas (números, NCM, códigos, unidades, limites de caracteres) JÁ foram aplicadas. NÃO resuma textos.
Corrija só o que uma pessoa atenta corrigiria nos campos "Nome", "Descrição complementar" e "Localização":
- erros de digitação evidentes ("ARROZ TIPO 1 5KH" → "5KG", "DETERJENTE LIQUIDO 500ML" ok);
- palavras grudadas ("OLEODE SOJA" → "OLEO DE SOJA") e espaços duplicados.
NÃO faça: mudar marca, medida, quantidade ou número; trocar palavras por sinônimos; mudar maiúsculas/minúsculas;
"melhorar" textos corretos; inventar informação. A maioria das linhas não precisa de correção.

Responda SOMENTE com JSON:
{"correcoes": [{"linha": 2, "campo": "Nome", "valor": "valor completo corrigido", "motivo": "explicação curta", "confianca": "alta"}]}
"confianca": "alta" só quando a correção é claramente certa. Se nada precisar mudar: {"correcoes": []}.`;

async function analisarProdutos(lote, chave, modelo = MODELO_PADRAO) {
  const pedirP = async (m) => {
    const json = await chamar('/chat/completions', chave, {
      model: m, temperature: 0, response_format: { type: 'json_object' },
      messages: [{ role: 'system', content: INSTRUCOES_PRODUTOS }, { role: 'user', content: `Produtos para revisar:\n${JSON.stringify(lote, null, 1)}` }],
    });
    const obj = JSON.parse(json?.choices?.[0]?.message?.content || '{}');
    return Array.isArray(obj.correcoes) ? obj.correcoes : [];
  };
  try { return { correcoes: await pedirP(modelo), modelo }; } catch (e) {
    if (!modeloInvalido(e)) throw e;
    const novo = await escolherModelo(chave);
    return { correcoes: await pedirP(novo), modelo: novo };
  }
}

const REGRAS_CAMPOS = {
  clientes: `Regras do sistema: "Nome / Razão social" até 60 caracteres; "Complemento" até 40; "Número" só dígitos (sem S/N);
UF só a sigla; CEP com 8 dígitos; CPF com 11 dígitos e CNPJ com 14 (válidos); CPF vai na coluna CPF e CNPJ na coluna CNPJ.`,
  produtos: `Regras do sistema: "Código interno" até 20 caracteres, obrigatório e sem repetir; "Nome" até 60, obrigatório;
"Descrição complementar" até 60; "Localização" até 40; "Unidade de medida" até 5 (UN, KG, CX, PCT…);
"Código de barras" só dígitos (EAN 8/12/13/14); NCM 8 dígitos; CEST 7 dígitos;
preços e quantidades com vírgula decimal (ex.: 10,50); Grupo, Subgrupo, Setor, Código de unidade e Grupo de tributação: números inteiros.`,
};

const INSTRUCOES_PEDIDO = (tipo) => `Você executa pedidos de alteração do usuário numa planilha de importação de ${tipo === 'produtos' ? 'PRODUTOS' : 'CLIENTES'} de um sistema brasileiro.
Você recebe: "pedido" (o que o usuário quer) e "linhas" (cada linha com o número dela, os campos preenchidos e, em "_conferir",
as observações que o validador fez sobre ela).

Como agir:
- Faça exatamente o que o pedido diz, só nas linhas a que ele se aplica. Se o pedido vale para todas as linhas
  (ex.: "troque AVENIDA por AV"), aplique em todas as linhas recebidas que se encaixam.
- O pedido pode citar a linha pelo número, pelo nome, pelo código ou por um item do "_conferir".
- "Resolva os itens do conferir" = corrija o que der com os dados das próprias linhas. Não invente dados.
- Se o pedido exige um valor que não está nem no pedido nem na linha (ex.: código de barras que o Excel estragou),
  NÃO altere: explique na "resposta" o que falta.
- Para remover uma linha inteira (só quando o pedido mandar, ou para resolver repetição que o pedido mandou resolver), use "remover".
- "valor" é o valor final COMPLETO do campo. Para esvaziar, use "". Não altere o que o pedido não pediu.
Responda SOMENTE com JSON:
{"alteracoes": [{"linha": 5, "campo": "nome exato da coluna", "valor": "valor completo", "motivo": "curto"}],
 "remover": [{"linha": 9, "motivo": "curto"}],
 "resposta": "uma ou duas frases em português dizendo o que foi feito e o que não deu para fazer"}`;

const INSTRUCOES_ALVO = `Você localiza as linhas de uma planilha a que um pedido do usuário se aplica.
Recebe "pedido", "indice" (linha, nome e, em produtos, código) e "conferir" (observações do validador, por linha).
Se o pedido cita linhas, nomes, códigos ou itens do conferir específicos, devolva só essas linhas (e as que forem
necessárias para resolver, ex.: as duas linhas de um código repetido). Se o pedido vale para a planilha toda, ou
depende de conteúdo que não está no índice (ex.: "todos os endereços com AVENIDA"), devolva "todas": true.
Responda SOMENTE com JSON: {"todas": false, "linhas": [5, 9]}`;

async function comFallback(chave, modelo, fn) {
  try { return { resultado: await fn(modelo), modelo }; } catch (e) {
    if (!modeloInvalido(e) && !(e.status === 400 && /model/i.test(e.message))) throw e;
    const novo = await escolherModelo(chave);
    return { resultado: await fn(novo), modelo: novo };
  }
}

async function json(chave, modelo, sistema, usuario) {
  const r = await chamar('/chat/completions', chave, {
    model: modelo, temperature: 0, response_format: { type: 'json_object' },
    messages: [{ role: 'system', content: sistema }, { role: 'user', content: JSON.stringify(usuario) }],
  });
  return JSON.parse(r?.choices?.[0]?.message?.content || '{}');
}

/** Pedido do usuário (ou instrução fixa) sobre um lote de linhas inteiras. */
async function pedido({ tipo, pedido: texto, linhas }, chave, modelo = MODELO_PADRAO) {
  const t = tipo === 'produtos' ? 'produtos' : 'clientes';
  const { resultado, modelo: usado } = await comFallback(chave, modelo, (m) => json(chave, m,
    `${INSTRUCOES_PEDIDO(t)}\n\n${REGRAS_CAMPOS[t]}`, { pedido: String(texto).slice(0, 4000), linhas }));
  return {
    resposta: {
      alteracoes: Array.isArray(resultado.alteracoes) ? resultado.alteracoes : [],
      remover: Array.isArray(resultado.remover) ? resultado.remover : [],
      resposta: typeof resultado.resposta === 'string' ? resultado.resposta : '',
    },
    modelo: usado,
  };
}

/** Escolhe as linhas a que o pedido se aplica, a partir de um índice curto (economiza a cota do Groq). */
async function pedidoAlvo({ pedido: texto, indice, conferir }, chave, modelo = MODELO_PADRAO) {
  const { resultado, modelo: usado } = await comFallback(chave, modelo, (m) => json(chave, m, INSTRUCOES_ALVO,
    { pedido: String(texto).slice(0, 4000), indice, conferir }));
  return { alvo: { todas: resultado.todas === true, linhas: Array.isArray(resultado.linhas) ? resultado.linhas.map(Number).filter(Number.isInteger) : [] }, modelo: usado };
}

module.exports = { pedido, pedidoAlvo, analisar, analisarProdutos, resumir, testarChave, MODELO_PADRAO, INSTRUCOES, INSTRUCOES_RESUMO };
