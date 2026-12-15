// Processo principal do programa (Electron).
const { app, BrowserWindow, ipcMain, dialog, shell, safeStorage, Menu } = require('electron');
const path = require('node:path');
const fs = require('node:fs');
const groq = require('./groq.cjs');
const SITE_CHAVE = 'https://console.groq.com/keys';
const { atualizacao } = require('../package.json');
const REPO = atualizacao.repositorio; // dono/repositório no GitHub (releases públicas)

// O programa se chamava "Validador de Clientes": traz a configuração (chave, instruções) da pasta antiga.
function migrarConfigAntiga() {
  try {
    const nova = arquivoConfig();
    const antiga = path.join(app.getPath('appData'), 'Validador de Clientes', 'config.json');
    if (!fs.existsSync(nova) && fs.existsSync(antiga)) {
      fs.mkdirSync(path.dirname(nova), { recursive: true });
      fs.copyFileSync(antiga, nova);
    }
  } catch { /* segue sem a configuração antiga */ }
}

// Modelo salvo por versões antigas (Gemini) não existe no Groq.
const modeloSalvo = (cfg) => (cfg.modelo && !/gemini/i.test(cfg.modelo) ? cfg.modelo : groq.MODELO_PADRAO);
const arquivoConfig = () => path.join(app.getPath('userData'), 'config.json');

function lerConfig() {
  try { return JSON.parse(fs.readFileSync(arquivoConfig(), 'utf8')); } catch { return {}; }
}
function gravarConfig(cfg) {
  fs.mkdirSync(path.dirname(arquivoConfig()), { recursive: true });
  fs.writeFileSync(arquivoConfig(), JSON.stringify(cfg, null, 2));
}
// A chave fica criptografada com a proteção do próprio Windows (DPAPI), ligada ao usuário logado.
function lerChave() {
  const { chaveCripto } = lerConfig();
  if (!chaveCripto) return '';
  try { return safeStorage.decryptString(Buffer.from(chaveCripto, 'base64')); } catch { return ''; }
}

function criarJanela() {
  const win = new BrowserWindow({
    width: 1100, height: 820, minWidth: 760, minHeight: 560,
    title: 'Validador de Planilhas',
    backgroundColor: '#f6f7f9',
    webPreferences: {
      preload: path.join(__dirname, 'preload.cjs'),
      contextIsolation: true, nodeIntegration: false, sandbox: true,
    },
  });
  win.webContents.on('will-navigate', (e) => e.preventDefault());
  win.webContents.setWindowOpenHandler(() => ({ action: 'deny' }));
  win.loadFile(path.join(__dirname, '..', 'dist', 'index.html'));
}

ipcMain.handle('config:obter', () => {
  const cfg = lerConfig();
  return { temChave: Boolean(lerChave()), modelo: modeloSalvo(cfg), usarIA: cfg.usarIA !== false,
    instrucoes: { clientes: cfg.instrucoes?.clientes || '', produtos: cfg.instrucoes?.produtos || '' } };
});
ipcMain.handle('config:salvar', (_e, { chave, modelo, usarIA, instrucoes }) => {
  const cfg = lerConfig();
  if (typeof chave === 'string') {
    if (chave.trim()) {
      if (!safeStorage.isEncryptionAvailable()) throw new Error('A criptografia do sistema não está disponível.');
      cfg.chaveCripto = safeStorage.encryptString(chave.trim()).toString('base64');
    } else delete cfg.chaveCripto;
  }
  if (typeof modelo === 'string' && modelo.trim()) cfg.modelo = modelo.trim();
  if (typeof usarIA === 'boolean') cfg.usarIA = usarIA;
  if (instrucoes && typeof instrucoes === 'object') {
    cfg.instrucoes = { ...(cfg.instrucoes || {}) };
    for (const t of ['clientes', 'produtos']) if (typeof instrucoes[t] === 'string') cfg.instrucoes[t] = instrucoes[t].slice(0, 4000);
  }
  gravarConfig(cfg);
  return true;
});
ipcMain.handle('config:testar', async (_e, chave) => {
  const k = (chave || '').trim() || lerChave();
  if (!k) throw new Error('Informe a chave.');
  return groq.testarChave(k, modeloSalvo(lerConfig()));
});
ipcMain.handle('ia:analisar', async (_e, lote) => {
  const cfg = lerConfig();
  const chave = lerChave();
  if (!chave || cfg.usarIA === false) return null;
  const { correcoes, modelo } = await groq.analisar(lote, chave, modeloSalvo(cfg));
  if (modelo !== cfg.modelo) gravarConfig({ ...lerConfig(), modelo });
  return correcoes;
});

ipcMain.handle('ia:analisarProdutos', async (_e, lote) => {
  const cfg = lerConfig();
  const chave = lerChave();
  if (!chave || cfg.usarIA === false) return null;
  const { correcoes, modelo } = await groq.analisarProdutos(lote, chave, modeloSalvo(cfg));
  if (modelo !== cfg.modelo) gravarConfig({ ...lerConfig(), modelo });
  return correcoes;
});
ipcMain.handle('ia:resumir', async (_e, itens) => {
  const cfg = lerConfig();
  const chave = lerChave();
  if (!chave || cfg.usarIA === false) return null;
  const { resumos, modelo } = await groq.resumir(itens, chave, modeloSalvo(cfg));
  if (modelo !== cfg.modelo) gravarConfig({ ...lerConfig(), modelo });
  return resumos;
});

// Pedidos: funcionam com a chave salva, mesmo com a revisão automática desligada.
async function comChave(fn) {
  const cfg = lerConfig();
  const chave = lerChave();
  if (!chave) throw new Error('configure a chave do Groq na aba Configurações.');
  const r = await fn(chave, modeloSalvo(cfg));
  if (r.modelo !== cfg.modelo) gravarConfig({ ...lerConfig(), modelo: r.modelo });
  return r;
}
ipcMain.handle('ia:pedido', async (_e, dados) => (await comChave((k, m) => groq.pedido(dados, k, m))).resposta);
ipcMain.handle('ia:pedidoAlvo', async (_e, dados) => (await comChave((k, m) => groq.pedidoAlvo(dados, k, m))).alvo);

// ---------- Versão e atualização (GitHub Releases) ----------
ipcMain.handle('app:versao', () => app.getVersion());

const comparar = (a, b) => {
  const pa = String(a).replace(/^v/i, '').split('.').map(Number); const pb = String(b).replace(/^v/i, '').split('.').map(Number);
  for (let i = 0; i < 3; i++) { if ((pa[i] || 0) !== (pb[i] || 0)) return (pa[i] || 0) - (pb[i] || 0); }
  return 0;
};
let novaVersao = null; // { versao, nome, url, tamanho, sha256 } — só o processo principal guarda a URL
ipcMain.handle('atualizacao:verificar', async () => {
  try {
    const resp = await fetch(`https://api.github.com/repos/${REPO}/releases/latest`, {
      headers: { Accept: 'application/vnd.github+json', 'User-Agent': 'Validador-de-Planilhas' }, signal: AbortSignal.timeout(15000),
    });
    if (!resp.ok) return null;
    const rel = await resp.json();
    if (!rel?.tag_name || comparar(rel.tag_name, app.getVersion()) <= 0) return null;
    const exe = (rel.assets || []).find((a) => /portatil\.exe$/i.test(a.name)) || (rel.assets || []).find((a) => /\.exe$/i.test(a.name));
    if (!exe) return null;
    novaVersao = { versao: rel.tag_name.replace(/^v/i, ''), nome: exe.name, url: exe.browser_download_url, tamanho: exe.size,
      sha256: /^sha256:/.test(exe.digest || '') ? exe.digest.slice(7).toLowerCase() : null };
    return { versao: novaVersao.versao, novidades: String(rel.body || '').slice(0, 2000), tamanho: exe.size };
  } catch { return null; } // sem internet: só não mostra o botão
});

// Baixa o novo .exe para a pasta onde está o programa atual (ou Downloads), com progresso.
ipcMain.handle('atualizacao:baixar', async (e) => {
  if (!novaVersao) throw new Error('nenhuma atualização encontrada.');
  const { url, nome, tamanho, sha256 } = novaVersao;
  if (!url.startsWith(`https://github.com/${REPO}/releases/download/`)) throw new Error('endereço de download inesperado.');
  const pasta = process.env.PORTABLE_EXECUTABLE_DIR && fs.existsSync(process.env.PORTABLE_EXECUTABLE_DIR)
    ? process.env.PORTABLE_EXECUTABLE_DIR : app.getPath('downloads');
  const destino = path.join(pasta, nome);
  const temp = `${destino}.baixando`;
  const resp = await fetch(url, { headers: { 'User-Agent': 'Validador-de-Planilhas' } });
  if (!resp.ok || !resp.body) throw new Error(`download falhou (HTTP ${resp.status}).`);
  const total = Number(resp.headers.get('content-length')) || tamanho || 0;
  const hash = require('node:crypto').createHash('sha256');
  const arq = fs.createWriteStream(temp);
  let baixado = 0; let ultimo = -1;
  try {
    for await (const parte of resp.body) {
      hash.update(parte); baixado += parte.length;
      if (!arq.write(parte)) await new Promise((r) => arq.once('drain', r));
      const pct = total ? Math.floor((baixado / total) * 100) : 0;
      if (pct !== ultimo) { ultimo = pct; e.sender.send('atualizacao:progresso', pct); }
    }
    await new Promise((r, j) => arq.end((err) => (err ? j(err) : r())));
  } catch (err) { arq.destroy(); fs.rmSync(temp, { force: true }); throw err; }
  if (tamanho && baixado !== tamanho) { fs.rmSync(temp, { force: true }); throw new Error('download incompleto. Tente de novo.'); }
  if (sha256 && hash.digest('hex') !== sha256) { fs.rmSync(temp, { force: true }); throw new Error('o arquivo baixado não confere. Tente de novo.'); }
  fs.rmSync(destino, { force: true });
  fs.renameSync(temp, destino);
  novaVersao.baixado = destino;
  return destino;
});
// Abre a nova versão e fecha esta.
ipcMain.handle('atualizacao:abrir', async () => {
  if (!novaVersao?.baixado) return false;
  const erro = await shell.openPath(novaVersao.baixado);
  if (erro) throw new Error(erro);
  setTimeout(() => app.quit(), 800);
  return true;
});
ipcMain.handle('atualizacao:mostrar', () => novaVersao?.baixado && shell.showItemInFolder(novaVersao.baixado));

ipcMain.handle('arquivo:escolher', async (e, filtro) => {
  const r = await dialog.showOpenDialog(BrowserWindow.fromWebContents(e.sender), {
    properties: ['openFile'],
    filters: filtro === 'relatorio'
      ? [{ name: 'Relatório exportado', extensions: ['xls', 'xlsx', 'xml'] }]
      : [{ name: 'Planilha Excel', extensions: ['xlsx', 'xls'] }],
  });
  if (r.canceled || !r.filePaths[0]) return null;
  return lerArquivo(r.filePaths[0]);
});
function lerArquivo(caminho) {
  return { caminho, nome: path.basename(caminho), bytes: fs.readFileSync(caminho) };
}
ipcMain.handle('arquivo:ler', (_e, caminho) => lerArquivo(caminho));

// Salva ao lado da planilha original. Não sobrescreve: acrescenta (2), (3)… se já existir.
const criadosAgora = new Set(); // arquivos gerados nesta sessão: só esses podem ser regravados
function salvarNovo(pasta, nome, bytes) {
  const destinoPasta = pasta && fs.existsSync(pasta) ? pasta : app.getPath('documents');
  const ext = path.extname(nome); const base = path.basename(nome, ext);
  let destino = path.join(destinoPasta, nome); let i = 2;
  while (fs.existsSync(destino)) destino = path.join(destinoPasta, `${base} (${i++})${ext}`);
  fs.writeFileSync(destino, Buffer.from(bytes));
  criadosAgora.add(destino);
  return destino;
}
ipcMain.handle('arquivo:salvar', (_e, { pasta, nome, bytes }) => salvarNovo(pasta, nome, bytes));
// Depois de um pedido: regrava o arquivo gerado. Se estiver aberto no Excel (bloqueado), salva com outro nome.
ipcMain.handle('arquivo:regravar', (_e, { caminho, bytes }) => {
  if (!criadosAgora.has(caminho)) throw new Error('arquivo não foi gerado nesta sessão.');
  try { fs.writeFileSync(caminho, Buffer.from(bytes)); return caminho; } catch (e) {
    if (!['EBUSY', 'EPERM', 'EACCES'].includes(e.code)) throw e;
    return salvarNovo(path.dirname(caminho), path.basename(caminho), bytes);
  }
});
ipcMain.handle('arquivo:abrir', (_e, caminho) => shell.openPath(caminho));
ipcMain.handle('arquivo:mostrar', (_e, caminho) => shell.showItemInFolder(caminho));
ipcMain.handle('link:abrir', (_e, url) => {
  if (url === SITE_CHAVE) return shell.openExternal(url);
  return false;
});

app.whenReady().then(() => {
  migrarConfigAntiga();
  Menu.setApplicationMenu(null);
  criarJanela();
});
app.on('window-all-closed', () => app.quit());
