import { lerRelatorio, conferirRelatorio } from './regras.js';
import { corrigirTudo } from './automatico.js';
import { corrigirProdutos, COLUNAS_PRODUTO } from './produtos.js';
import { criarEstado, executarPedido, aplicarPropostas } from './pedido.js';
import { lerPlanilha, lerMatrizRelatorio, gerarPlanilha, gerarRelatorio } from './planilha.js';

const api = window.app;
const $ = (s, el = document) => el.querySelector(s);
const esc = (v) => String(v ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const mostrar = (v) => (v === null || v === undefined || v === '' ? '(vazio)' : String(v));
const pastaDe = (caminho) => caminho.replace(/[\\/][^\\/]*$/, '');

// ---------- Abas ----------
function irPara(aba) {
  document.querySelectorAll('.aba').forEach((x) => x.classList.toggle('ativa', x.dataset.aba === aba));
  for (const id of ['clientes', 'produtos', 'conferir', 'config']) $(`#aba-${id}`).hidden = id !== aba;
}
document.querySelectorAll('.aba').forEach((b) => b.addEventListener('click', () => irPara(b.dataset.aba)));

// ---------- Área de arquivo (arrastar ou clicar) ----------
function areaDeArquivo(el, filtro, aoCarregar) {
  const carregar = async (pegar) => {
    try {
      const arq = await pegar();
      if (!arq) return;
      el.classList.add('carregado');
      $('span', el).textContent = arq.nome;
      await aoCarregar(arq);
    } catch (err) {
      mostrarErro(el, err);
    }
  };
  el.addEventListener('click', () => carregar(() => api.escolherArquivo(filtro)));
  el.addEventListener('keydown', (e) => { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); el.click(); } });
  el.addEventListener('dragover', (e) => { e.preventDefault(); el.classList.add('arrastando'); });
  el.addEventListener('dragleave', () => el.classList.remove('arrastando'));
  el.addEventListener('drop', (e) => {
    e.preventDefault(); el.classList.remove('arrastando');
    const f = e.dataTransfer.files[0];
    if (f) carregar(() => api.lerArquivoSolto(f));
  });
}
function mostrarErro(depoisDe, err) {
  document.querySelectorAll('.erro-arquivo').forEach((x) => x.remove());
  const div = document.createElement('div');
  div.className = 'erro-arquivo';
  div.textContent = `Não foi possível processar o arquivo: ${String(err?.message || err).replace(/^Error invoking remote method '[^']+': (Error: )?/, '')}`;
  depoisDe.after(div);
}
// Evita que soltar um arquivo fora da área abra o arquivo na janela.
window.addEventListener('dragover', (e) => e.preventDefault());
window.addEventListener('drop', (e) => e.preventDefault());

// =====================================================================
// Corrigir planilha (clientes e produtos usam o mesmo painel)
// =====================================================================
const COLUNAS_CLIENTE = ['Nome / Razão social', 'CNPJ', 'CPF', 'Número', 'Complemento', 'UF'];
const tipoDaPlanilha = (cab) => {
  if (COLUNAS_PRODUTO.filter((c) => cab.includes(c)).length >= 5) return 'produtos';
  if (COLUNAS_CLIENTE.filter((c) => cab.includes(c)).length >= 3) return 'clientes';
  return null;
};

const TIPOS = {
  clientes: {
    nome: 'clientes', rotulo: 'Cliente',
    corrigir: (linhas, cab, usarIA, prog) => corrigirTudo(linhas, cab, {
      progresso: prog,
      analisarIA: usarIA ? async (lote) => (await api.analisar(lote)) || [] : undefined,
      resumirIA: usarIA ? async (itens) => (await api.resumir(itens)) || {} : undefined,
    }),
    gerar: (cab, linhas, aba) => gerarPlanilha(cab, linhas, aba),
    faltando: (cab) => COLUNAS_CLIENTE.filter((c) => !cab.includes(c)),
  },
  produtos: {
    nome: 'produtos', rotulo: 'Produto',
    corrigir: (linhas, cab, usarIA, prog) => corrigirProdutos(linhas, cab, {
      progresso: prog,
      analisarIA: usarIA ? async (lote) => (await api.analisarProdutos(lote)) || [] : undefined,
      resumirIA: usarIA ? async (itens) => (await api.resumir(itens)) || {} : undefined,
    }),
    gerar: (cab, linhas, aba) => gerarPlanilha(cab, linhas, aba, cab), // tudo como texto, igual ao modelo
    faltando: (cab) => COLUNAS_PRODUTO.filter((c) => !cab.includes(c)),
  },
};

const pedirIA = async (dados) => (await api.pedido(dados)) || {};
const alvoIA = async (dados) => api.pedidoAlvo(dados);

document.querySelectorAll('.painel-correcao').forEach((painel) => {
  const tipo = TIPOS[painel.dataset.tipo];
  const q = (sel) => painel.querySelector(`[${sel}]`);
  // Planilha atual: estado das linhas e arquivos gerados (regravados a cada pedido aplicado).
  let atual = null;
  const upload = q('data-upload');
  const prog = (msg) => { q('data-progresso').hidden = false; q('data-progresso-texto').textContent = msg; };

  const salvar = async () => {
    const bytesPlanilha = tipo.gerar(atual.cabecalhos, atual.estado.linhas, atual.nomeAba);
    const bytesRel = gerarRelatorio(atual.estado.alteracoes, atual.estado.atencao, tipo.rotulo);
    if (!atual.caminho) {
      atual.caminho = await api.salvarArquivo({ pasta: atual.pasta, nome: `${atual.base} - corrigida.xlsx`, bytes: bytesPlanilha });
      atual.caminhoRel = await api.salvarArquivo({ pasta: atual.pasta, nome: `${atual.base} - alterações.xlsx`, bytes: bytesRel });
    } else {
      atual.caminho = await api.regravarArquivo({ caminho: atual.caminho, bytes: bytesPlanilha });
      atual.caminhoRel = await api.regravarArquivo({ caminho: atual.caminhoRel, bytes: bytesRel });
    }
  };
  const render = () => renderResultado(q, tipo, atual.estado, atual);

  areaDeArquivo(upload, 'planilha', async (arq) => {
    q('data-resultado').hidden = true;
    atual = null;
    prog('Lendo a planilha…');
    try {
      const { cabecalhos, linhas, nomeAba } = lerPlanilha(arq.bytes);
      const detectado = tipoDaPlanilha(cabecalhos);
      if (detectado && detectado !== tipo.nome) throw new Error(`esta é uma planilha de ${detectado}. Use a aba "${detectado === 'produtos' ? 'Produtos' : 'Clientes'}".`);
      if (!detectado) throw new Error(`não parece ser a planilha de importação de ${tipo.nome} (colunas não encontradas).`);

      const cfg = await api.obterConfig();
      const usarIA = cfg.temChave && cfg.usarIA;
      const r = await tipo.corrigir(linhas, cabecalhos, usarIA, prog);
      const estado = criarEstado(tipo.nome, cabecalhos, r);

      // Instruções fixas da empresa (Configurações): aplicadas direto, com as mesmas travas.
      const instrucoes = (cfg.instrucoes?.[tipo.nome] || '').trim();
      let infoInstr = null;
      if (instrucoes && usarIA && !r.ia.erro) {
        try {
          const p = await executarPedido(estado, `INSTRUÇÕES FIXAS DA EMPRESA (aplique em todas as linhas a que se aplicam):\n${instrucoes}`,
            { pedirIA, alvoIA, progresso: (m) => prog(m.replace('o pedido', 'as instruções fixas')) });
          aplicarPropostas(estado, p.propostas, 'Instruções fixas (Configurações)');
          for (const x of p.recusadas) {
            estado.atencao.push({ linha: Number(x.linha) || 0, cliente: x.nome || '', campo: 'Instrução fixa não aplicada',
              msg: `${x.campo}: "${x.para}" recusado: ${x.motivo}.` });
          }
          infoInstr = { aplicadas: p.propostas.length, recusadas: p.recusadas.length };
        } catch (e) { infoInstr = { erro: limparErro(e) }; }
      }

      prog('Salvando…');
      atual = { estado, cabecalhos, nomeAba, base: arq.nome.replace(/\.(xlsx|xls)$/i, ''), pasta: pastaDe(arq.caminho),
        usarIA, faltando: tipo.faltando(cabecalhos), infoInstr, temChave: cfg.temChave };
      await salvar();
      render();
      q('data-pedido-saida').innerHTML = '';
    } catch (err) {
      mostrarErro(upload, err);
    } finally {
      q('data-progresso').hidden = true;
    }
  });
  q('data-abrir').addEventListener('click', () => atual?.caminho && api.abrirArquivo(atual.caminho));
  q('data-mostrar').addEventListener('click', () => atual?.caminho && api.mostrarNaPasta(atual.caminho));

  // ---------- Pedido de alteração ----------
  const saidaPedido = q('data-pedido-saida');
  const botaoPedido = q('data-pedido-enviar');
  const msgPedido = (html) => { saidaPedido.innerHTML = html; };
  botaoPedido.addEventListener('click', async () => {
    const texto = q('data-pedido-texto').value.trim();
    if (!atual) return;
    if (!texto) { msgPedido('<p class="msg-erro">Escreva o que você quer alterar.</p>'); return; }
    if (!atual.temChave) { msgPedido('<p class="msg-erro">Para pedir alterações, salve a chave do Groq na aba Configurações.</p>'); return; }
    botaoPedido.disabled = true;
    msgPedido('<div class="progresso"><span class="girando"></span><span data-pedido-prog>Enviando o pedido…</span></div>');
    try {
      const p = await executarPedido(atual.estado, texto, { pedirIA, alvoIA,
        progresso: (m) => { const el = saidaPedido.querySelector('[data-pedido-prog]'); if (el) el.textContent = m; } });
      mostrarPropostas(texto, p);
    } catch (e) {
      msgPedido(`<p class="msg-erro">Não foi possível: ${esc(limparErro(e))}</p>`);
    } finally { botaoPedido.disabled = false; }
  });

  function mostrarPropostas(texto, p) {
    const resposta = p.resposta ? `<div class="resposta-ia"><b>IA:</b> ${esc(p.resposta)}</div>` : '';
    const recusadas = p.recusadas.length ? `<p class="ajuda" style="margin-top:.75rem"><b>Não dá para aplicar</b> (o sistema recusaria):</p>
      <div class="tabela"><table><thead><tr><th>Linha</th><th>Campo</th><th>Valor proposto</th><th>Motivo</th></tr></thead><tbody>
      ${p.recusadas.map((x) => `<tr class="linha-erro"><td>${esc(x.linha)}</td><td>${esc(x.campo)}</td><td>${esc(mostrar(x.para))}</td><td>${esc(x.motivo)}</td></tr>`).join('')}
      </tbody></table></div>` : '';
    if (!p.propostas.length) { msgPedido(`${resposta}<p class="ajuda">Nenhuma alteração para aplicar.</p>${recusadas}`); return; }
    msgPedido(`${resposta}
      <p class="ajuda">Confira e desmarque o que não quiser:</p>
      <div class="tabela"><table><thead><tr><th><input type="checkbox" data-todas checked title="Marcar todas" /></th><th>Linha</th><th>${tipo.rotulo}</th><th>Campo</th><th>Antes</th><th>Depois</th><th>Motivo</th></tr></thead><tbody>
      ${p.propostas.map((x, k) => `<tr><td><input type="checkbox" data-k="${k}" checked /></td><td>${x.linha}</td><td>${esc(x.nome)}</td><td>${esc(x.campo)}</td>
        <td class="de">${esc(mostrar(x.de))}</td><td>${esc(mostrar(x.para))}</td><td>${esc(x.explicacao)}</td></tr>`).join('')}
      </tbody></table></div>
      <div class="botoes"><button class="botao-principal" data-aplicar>Aplicar selecionadas</button><button class="botao" data-descartar>Descartar</button></div>
      ${recusadas}`);
    const caixas = [...saidaPedido.querySelectorAll('input[data-k]')];
    saidaPedido.querySelector('[data-todas]').addEventListener('change', (e) => caixas.forEach((c) => { c.checked = e.target.checked; }));
    saidaPedido.querySelector('[data-descartar]').addEventListener('click', () => msgPedido('<p class="ajuda">Pedido descartado. Nada foi alterado.</p>'));
    saidaPedido.querySelector('[data-aplicar]').addEventListener('click', async () => {
      const escolhidas = caixas.filter((c) => c.checked).map((c) => p.propostas[Number(c.dataset.k)]);
      if (!escolhidas.length) { msgPedido('<p class="ajuda">Nada selecionado. Nada foi alterado.</p>'); return; }
      try {
        aplicarPropostas(atual.estado, escolhidas, `Pedido: "${texto.length > 70 ? `${texto.slice(0, 70)}…` : texto}"`);
        await salvar();
        render();
        q('data-pedido-texto').value = '';
        msgPedido(`<p class="msg-ok">${escolhidas.length} alteração(ões) aplicada(s). Planilha e relatório atualizados.</p>`);
      } catch (e) { msgPedido(`<p class="msg-erro">Não foi possível salvar: ${esc(limparErro(e))}</p>`); }
    });
  }
});

function renderResultado(q, tipo, r, { caminho, caminhoRel, usarIA, faltando, infoInstr }) {
  q('data-progresso').hidden = true;
  q('data-resultado').hidden = false;
  const linhasAlteradas = new Set(r.alteracoes.map((a) => a.linha)).size;
  const erros = r.atencao.filter((a) => a.nivel === 'erro').length;
  let chipIA = '';
  if (r.ia.erro) chipIA = `<span class="chip aviso" title="${esc(r.ia.erro)}">IA indisponível${r.ia.usada ? ' em parte da planilha' : ''}: ${esc(r.ia.erro.slice(0, 80))}</span>`;
  else if (r.ia.usada) chipIA = `<span class="chip ok">IA revisou as linhas: ${r.ia.aplicadas} correção(ões) aplicada(s)${r.ia.sugeridas + r.ia.recusadas ? `, ${r.ia.sugeridas + r.ia.recusadas} só sugerida(s)` : ''}</span>`;
  else if (!usarIA) chipIA = '<span class="chip neutro">IA desligada: só as regras fixas</span>';
  q('data-resumo').innerHTML = `
    <span class="chip neutro">${r.total.antes} linhas lidas</span>
    <span class="chip ok">${linhasAlteradas} linha(s) corrigida(s)</span>
    ${r.total.depois !== r.total.antes ? `<span class="chip aviso">${r.total.antes - r.total.depois} linha(s) repetida(s) removida(s)</span>` : ''}
    ${erros ? `<span class="chip erro">${erros} erro(s) que o sistema vai recusar</span>` : ''}
    <span class="chip ${r.atencao.length ? 'aviso' : 'ok'}">${r.atencao.length ? `${r.atencao.length} para conferir` : 'Nada para conferir'}</span>
    ${chipIA}
    ${infoInstr?.erro ? `<span class="chip aviso">Instruções fixas não aplicadas: ${esc(infoInstr.erro.slice(0, 80))}</span>` : ''}
    ${infoInstr && !infoInstr.erro ? `<span class="chip ok">Instruções fixas: ${infoInstr.aplicadas} alteração(ões)${infoInstr.recusadas ? `, ${infoInstr.recusadas} recusada(s)` : ''}</span>` : ''}
    ${faltando.length ? `<span class="chip aviso">Colunas não encontradas: ${esc(faltando.join(', '))}</span>` : ''}`;
  q('data-caminho').textContent = caminho;
  q('data-caminho-relatorio').textContent = `Relatório do que mudou: ${caminhoRel}`;

  q('data-bloco-atencao').hidden = !r.atencao.length;
  q('data-lista-atencao').innerHTML = r.atencao.length ? `<table><thead><tr><th>Linha</th><th>${tipo.rotulo}</th><th>Campo</th><th>O que conferir</th></tr></thead><tbody>
    ${r.atencao.map((a) => `<tr${a.nivel === 'erro' ? ' class="linha-erro"' : ''}><td>${a.linha}</td><td>${esc(a.cliente)}</td><td>${esc(a.campo)}</td><td>${esc(a.msg)}</td></tr>`).join('')}</tbody></table>` : '';

  const grupos = new Map();
  for (const a of r.alteracoes) {
    if (!grupos.has(a.regra)) grupos.set(a.regra, []);
    grupos.get(a.regra).push(a);
  }
  q('data-lista-alteracoes').innerHTML = grupos.size ? [...grupos].map(([regra, itens]) => `
    <details class="grupo-alt"><summary><span>${esc(regra)}</span><b>${new Set(itens.map((i) => i.linha)).size} linha(s)</b></summary>
      <div class="tabela"><table><thead><tr><th>Linha</th><th>Campo</th><th>Antes</th><th>Depois</th></tr></thead><tbody>
      ${itens.map((a) => `<tr><td>${a.linha}</td><td>${esc(a.campo)}</td><td class="de">${esc(mostrar(a.de))}</td><td>${esc(mostrar(a.para))}</td></tr>`).join('')}
      </tbody></table></div></details>`).join('') : '<p class="vazio">A planilha já estava correta. Nada foi alterado.</p>';
}

// =====================================================================
// Conferir importação
// =====================================================================
const conf = { planilha: null, relatorio: null };
areaDeArquivo($('#upload-enviada'), 'planilha', async (arq) => { conf.planilha = lerPlanilha(arq.bytes); renderConferir(); });
areaDeArquivo($('#upload-relatorio'), 'relatorio', async (arq) => {
  const registros = lerRelatorio(lerMatrizRelatorio(arq.bytes));
  if (!registros.length) throw new Error('não encontrei clientes no formato "Relação de Clientes – Completo".');
  conf.relatorio = registros;
  renderConferir();
});

function tabela(cols, linhas) {
  if (!linhas.length) return '<p class="vazio">Nenhum.</p>';
  return `<table><thead><tr>${cols.map(([t]) => `<th>${esc(t)}</th>`).join('')}</tr></thead><tbody>
    ${linhas.map((l) => `<tr>${cols.map(([, f]) => `<td>${esc(f(l))}</td>`).join('')}</tr>`).join('')}</tbody></table>`;
}

function renderConferir() {
  if (!conf.planilha || !conf.relatorio) return;
  const r = conferirRelatorio(conf.planilha.linhas, conf.relatorio);
  const el = $('#resultado-conferir');
  el.hidden = false;
  const ok = !r.naoImportados.length && !r.aMais.length && !r.divergencias.length && !r.semDocumento.length;
  el.innerHTML = `
    <div class="resumo">
      <span class="chip neutro">Planilha: ${r.totalPlanilha} linhas</span>
      <span class="chip neutro">Relatório: ${r.totalRelatorio} clientes</span>
      <span class="chip ${r.naoImportados.length ? 'erro' : 'ok'}">${r.naoImportados.length} não importado(s)</span>
      <span class="chip ${r.aMais.length ? 'aviso' : 'ok'}">${r.aMais.length} a mais no sistema</span>
      <span class="chip ${r.divergencias.length ? 'erro' : 'ok'}">${r.divergencias.length} dado(s) diferente(s)</span>
    </div>
    ${ok ? '<div class="bloco"><b>Tudo certo.</b> Todos os clientes da planilha estão no sistema, sem diferenças nos campos do relatório.</div>' : ''}
    <section class="bloco"><h2>Não importados</h2>
      <p class="ajuda">Estão na planilha, mas não aparecem no relatório.</p>
      ${tabela([['Linha(s)', (x) => x.linhas.join(', ')], ['Cliente', (x) => x.nome], ['Documento', (x) => x.documento], ['Motivo provável', (x) => x.motivo]], r.naoImportados)}
      ${r.semDocumento.length ? `<p class="ajuda" style="margin-top:.75rem">Linhas sem CPF/CNPJ (não dá para conferir): ${esc(r.semDocumento.map((x) => `${x.linha} (${x.nome})`).join('; '))}</p>` : ''}
    </section>
    <section class="bloco"><h2>A mais no sistema</h2>
      <p class="ajuda">Estão no relatório, mas não na planilha (podem ser clientes que já existiam antes).</p>
      ${tabela([['Código', (x) => x.codigo], ['Cliente', (x) => x.nome], ['Documento', (x) => x.documento]], r.aMais)}
    </section>
    <section class="bloco"><h2>Gravados diferente</h2>
      <p class="ajuda">Compara Nome, Endereço e Número, Cidade, UF, CEP, Telefone e Inscrição estadual. O relatório não traz Complemento, Bairro nem E-mail.</p>
      ${tabela([['Linha', (x) => x.linha], ['Cliente', (x) => x.nome], ['Campo', (x) => x.campo], ['Planilha', (x) => x.planilha], ['Sistema', (x) => x.sistema], ['Obs.', (x) => x.obs || '']], r.divergencias)}
    </section>`;
}

// =====================================================================
// Configurações
// =====================================================================
async function carregarConfig() {
  const cfg = await api.obterConfig();
  $('#cfg-usar').checked = cfg.usarIA;
  $('#cfg-modelo').value = cfg.modelo;
  $('#cfg-instr-clientes').value = cfg.instrucoes?.clientes || '';
  $('#cfg-instr-produtos').value = cfg.instrucoes?.produtos || '';
  $('#cfg-estado-chave').textContent = cfg.temChave ? 'Chave salva neste computador (criptografada).' : 'Nenhuma chave salva.';
  const st = $('#status-ia');
  st.textContent = cfg.temChave && cfg.usarIA ? 'IA (Groq) ativa' : 'IA desligada';
  st.className = `chip ${cfg.temChave && cfg.usarIA ? 'ok' : 'neutro'}`;
  st.onclick = () => irPara('config');
}
const msgCfg = (t, erro = false) => { const m = $('#cfg-msg'); m.textContent = t; m.style.color = erro ? 'var(--vermelho)' : ''; };
const limparErro = (e) => String(e?.message || e).replace(/^Error invoking remote method '[^']+': (Error: )?/, '');

$('#cfg-obter').addEventListener('click', () => api.abrirSiteChave());
$('#cfg-testar').addEventListener('click', async () => {
  msgCfg('Testando…');
  try {
    const r = await api.testarChave($('#cfg-chave').value);
    msgCfg(`Funcionou (modelo ${r.modelo}). Exemplo de correção: ${r.exemplo}`);
  } catch (e) { msgCfg(`Não funcionou: ${limparErro(e)}`, true); }
});
$('#cfg-salvar').addEventListener('click', async () => {
  try {
    const chave = $('#cfg-chave').value;
    await api.salvarConfig({ ...(chave.trim() ? { chave } : {}), modelo: $('#cfg-modelo').value, usarIA: $('#cfg-usar').checked,
      instrucoes: { clientes: $('#cfg-instr-clientes').value, produtos: $('#cfg-instr-produtos').value } });
    $('#cfg-chave').value = '';
    msgCfg('Configurações salvas.');
    carregarConfig();
  } catch (e) { msgCfg(limparErro(e), true); }
});
$('#cfg-remover').addEventListener('click', async () => {
  await api.salvarConfig({ chave: '' });
  msgCfg('Chave removida deste computador.');
  carregarConfig();
});
carregarConfig();

// =====================================================================
// Versão e atualização
// =====================================================================
(async () => {
  $('#versao').textContent = `Versão ${await api.versao()}`;
  const nova = await api.verificarAtualizacao().catch(() => null);
  if (!nova) return;
  const el = $('#atualizacao');
  el.hidden = false;
  const mb = nova.tamanho ? ` (${Math.round(nova.tamanho / 1048576)} MB)` : '';
  el.innerHTML = `<button class="botao-atualizar" id="atualizar" title="${esc(nova.novidades || '')}">Atualizar para a versão ${esc(nova.versao)}${mb}</button>`;
  $('#atualizar').addEventListener('click', async () => {
    const b = $('#atualizar');
    b.disabled = true; b.textContent = 'Baixando… 0%';
    api.aoProgressoAtualizacao((pct) => { if ($('#atualizar')) $('#atualizar').textContent = `Baixando… ${pct}%`; });
    try {
      await api.baixarAtualizacao();
      el.innerHTML = `<button class="botao-atualizar" id="abrir-nova">Abrir a versão ${esc(nova.versao)}</button>
        <button class="link" id="mostrar-nova">mostrar na pasta</button>`;
      $('#abrir-nova').addEventListener('click', () => api.abrirAtualizacao().catch((e) => alert(`Não foi possível abrir: ${limparErro(e)}`)));
      $('#mostrar-nova').addEventListener('click', () => api.mostrarAtualizacao());
    } catch (e) {
      b.disabled = false; b.textContent = `Tentar de novo (versão ${nova.versao})`;
      b.title = limparErro(e);
    }
  });
})();
