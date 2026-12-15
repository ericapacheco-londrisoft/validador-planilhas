# Validador de Planilhas

Programa para Windows que corrige as planilhas de importação de **clientes** e de **produtos** antes de enviar
ao sistema, e depois confere o que o sistema gravou (clientes).

## Como usar

1. Abra o **Validador de Planilhas**.
2. Escolha a aba **Clientes** ou **Produtos** e arraste a planilha para a janela (ou clique e escolha o arquivo).
3. Pronto. Na mesma pasta da planilha aparecem dois arquivos:
   - **`<nome> - corrigida.xlsx`**: a planilha para importar.
   - **`<nome> - alterações.xlsx`**: o que mudou (aba *Alterações*) e o que conferir (aba *Conferir*).

A planilha original nunca é alterada. Se já existir um arquivo com o mesmo nome, o novo ganha "(2)", "(3)"…

## O que é corrigido automaticamente

**1. Regras fixas** (sempre, mesmo sem internet)

| Regra | Exemplo |
|---|---|
| Número só aceita números | "S/N" e "SN" → vazio; "KM 66" → vai para o Complemento |
| CPF no campo CNPJ (11 dígitos) | vai para a coluna CPF (e CNPJ no campo CPF vai para o CNPJ) |
| UF só com a sigla | "Paraná-PR" → "PR" |
| CPF/CNPJ repetido (o sistema recusa) | fica a linha mais completa; campos vazios dela são completados pela outra |
| Inscrição estadual, Número, CEP, CPF, CNPJ, telefones | gravados como texto, para o sistema não cortar o valor |

**2. Revisão por IA (Groq)**, linha por linha, como uma pessoa atenta faria
(o programa aponta para a IA problemas que já detectou, como número dentro do endereço e espaços duplicados):
- separa o número que está dentro do Endereço ("AV. EMILIO ANTONON, 855 – HANGAR DUX" → Endereço, Número 855, Complemento "HANGAR DUX");
- corrige palavras grudadas e erros óbvios ("DEVIRACOPOS" → "DE VIRACOPOS");
- move informação que está claramente no campo errado.

Travas de segurança: cada correção da IA é conferida pelo programa antes de entrar (limites, Número só com dígitos,
UF válida, CEP com 8 dígitos, campos permitidos). As correções de uma mesma linha entram todas juntas ou nenhuma.
Se a IA não tiver certeza, ou a correção não passar na conferência, ela **não é aplicada**: aparece como sugestão na aba *Conferir*.

**3. Textos acima do limite** (Nome / Razão social até 60, Complemento até 40): pedido separado e focado à IA,
com até 3 tentativas (o que volta grande demais é reenviado). O resumo só é aceito se couber e **mantiver todos os números**
do original (quadra, lote, sala, km…). Senão, entra a abreviação padrão, que também preserva os números: junta lotes
("10 e 20" → "10/20"), separa palavras grudadas ("QUADRAB26" → "QD B26") e, em último caso, tira palavras sem número
(registrado na aba *Conferir*). Só se nada disso couber o texto é cortado.

Vão para a aba **Conferir**: sugestões da IA não aplicadas, textos cortados, linhas repetidas removidas
(com os dados que só existiam nelas) e CPF/CNPJ com dígito verificador inválido.

## Produtos

Aba **Produtos**, mesma forma de uso (planilha modelo `modelo-importacao-produtos.xlsx`). Só as 20 colunas do modelo são
consideradas; cada uma segue o campo da tabela PRODUTO:

| Coluna | Campo | Regra | Correção automática |
|---|---|---|---|
| Código interno | CODIGO CHAR(20) | obrigatório, único | zeros à esquerda recuperados ("12" → "000012", no tamanho usado na planilha) |
| Nome | NOME CHAR(60) | obrigatório, até 60 | espaços; resumo (IA → abreviação → corte) |
| Código de barras | CODBARRA CHAR(20) | só dígitos | zero à esquerda perdido recuperado pelo dígito do EAN; "7,89601E+12" = **erro** (Excel estragou) |
| Código auxiliar | CODAUX NUMERIC(16,0) | inteiro | — |
| Descrição complementar | DESC1 CHAR(60) | até 60 | resumo como o Nome |
| Unidade de medida | MEDIDA CHAR(5) | até 5 | maiúsculas e padrão ("UND" → "UN", "pacote" → "PCT") |
| Preço de custo | CUSTO NUMERIC(16,4) | até 4 casas | "R$ 18.5" → "18,50" |
| Estoque atual / Quantidade mínima | NUMERIC(12,3) | até 3 casas | "1.234" é **ambíguo** (mil ou 1,234?) → conferir |
| Preço de venda / atacado | NUMERIC(17,6) | até 6 casas | formato com vírgula |
| Grupo, Subgrupo, Setor, Código de unidade | NUMERIC(6,0) | inteiro | — |
| NCM | CHAR(8) | 8 dígitos | pontos removidos; 7 dígitos ganham o zero da frente |
| CEST | INTEGER | 7 dígitos | pontos removidos; 6 dígitos ganham o zero da frente |
| Localização | LOCALIZA CHAR(40) | até 40 | resumo |
| Grupo de tributação | GRUPOTRIBUTACAO INTEGER | inteiro | — |
| Observação | OBSERVACAO BLOB | sem limite | espaços |

Linhas idênticas são removidas. Código interno repetido com dados diferentes, campo obrigatório vazio, código de barras
estragado, NCM/CEST inválidos aparecem como **erro** (o sistema vai recusar; corrija na origem). Avisos: dígito do código
de barras inválido, preço de venda menor que o custo, atacado maior que o varejo, código de barras repetido.
A IA revisa só Nome, Descrição complementar e Localização (erros de digitação, palavras grudadas); preços, códigos e
quantidades ficam só com as regras fixas na revisão automática (a IA recebe só Nome, Descrição complementar, Unidade de medida e Localização); nos pedidos de alteração a IA recebe a linha inteira.

## Pedir alteração e instruções fixas

**Pedir alteração** (na tela do resultado, abaixo de "Confira"): escreva o que mudar, em texto livre. Exemplos:
"O código de barras do OLEO DE SOJA é 7891234567895", "O SABAO EM PO 2KG passa a ter o código 000017",
"Na linha 143 o número é 855 e o complemento HANGAR DUX", "Troque AVENIDA por AV em todos os endereços",
"Remova a linha 8". A IA recebe o pedido, as linhas inteiras e os itens de "Confira" de cada linha
(em planilhas grandes, primeiro um índice curto para achar as linhas do pedido, para economizar a cota do Groq).
O programa mostra a prévia (linha, campo, antes → depois); você desmarca o que não quiser e clica em **Aplicar selecionadas**.
A planilha corrigida e o relatório são regravados (se estiverem abertos no Excel, é salvo um novo arquivo com "(2)").
Dá para fazer vários pedidos seguidos.

Travas: cada valor passa pelas mesmas regras da correção automática (limites de caracteres, Número só com dígitos, UF, CEP,
CPF/CNPJ válidos, NCM, CEST, preços, códigos). O que o sistema recusaria aparece em "Não dá para aplicar", com o motivo.
Depois de aplicar, as linhas mexidas passam de novo pelas regras e "Confira" é atualizado (o que foi resolvido sai; repetição
nova de código ou CPF/CNPJ entra). A IA não adivinha dados perdidos: código de barras estragado pelo Excel só se resolve
informando o valor certo no pedido.

**Instruções fixas** (aba Configurações, uma caixa para clientes e outra para produtos): regras da empresa aplicadas
automaticamente em toda planilha, depois das correções. Ex.: "Use AV em vez de AVENIDA no Endereço".
As alterações aparecem em "O que foi alterado" como "Instruções fixas"; as recusadas vão para "Confira".

Pedidos funcionam com a chave do Groq salva, mesmo com a revisão automática desligada.

## Conferir importação

Depois de importar, exporte no sistema o relatório **Relação de Clientes – Completo** (.xls).
Na aba *Conferir importação*, escolha a planilha importada e o relatório: o programa mostra quem
não entrou, quem está a mais e os dados gravados diferente.

## IA (Groq)

Sem chave, o programa funciona só com as regras fixas.

1. Entre em **https://console.groq.com/keys** (pode criar a conta com o e-mail da empresa).
2. Clique em **Create API Key** e copie a chave (começa com `gsk_`).
3. No programa: **Configurações** → cole a chave → **Testar** → **Salvar**.

- **Enviado ao Groq**: na revisão automática, nome, nome fantasia e endereço (clientes) ou nome, descrição, unidade
  e localização (produtos). Nos **pedidos de alteração** e **instruções fixas**, as linhas inteiras (inclusive CPF/CNPJ,
  inscrição, contatos e preços), autorizado pela empresa. Em planilhas grandes, o pedido primeiro manda só um índice
  (linha + nome/código) para a IA achar as linhas, e depois só as linhas necessárias.
  Atenção: para clientes pessoa física, CPF, nome e endereço são dados pessoais (LGPD).
- Cada pedido e as instruções fixas gastam a cota diária do plano grátis (proporcional ao número de linhas enviadas).
- O plano grátis tem limite de uso por minuto/dia. Se for atingido, o programa espera e tenta de novo;
  se mesmo assim falhar, termina só com as regras fixas e avisa na tela.
- A chave fica criptografada no Windows de cada usuário (não vai dentro do programa).
  Se vazar, apague-a no console do Groq e gere outra.

## Instalação e atualização

Baixe o **`Validador-de-Planilhas-<versão>-portatil.exe`** na página **Releases** do repositório: não precisa instalar, é só abrir.
A chave do Groq e as instruções fixas ficam salvas separadamente para cada usuário do Windows
(quem usava o antigo "Validador de Clientes" tem a configuração trazida automaticamente).

O programa não tem assinatura digital, então na primeira vez o Windows mostra
"O Windows protegeu o computador": clique em **Mais informações** → **Executar assim mesmo**.

A versão aparece no canto inferior esquerdo. Ao abrir, o programa consulta a última Release do GitHub; se houver
versão nova, aparece o botão **Atualizar para a versão X**. Ele baixa o novo .exe para a mesma pasta do atual
(conferindo o arquivo pelo SHA-256 informado pelo GitHub) e depois oferece **Abrir a versão X**, que abre a nova e fecha a antiga.
O .exe antigo pode ser apagado depois. Sem internet, o botão simplesmente não aparece.

O repositório consultado fica em `package.json` → `atualizacao.repositorio`. As Releases precisam ser públicas
(repositório público), porque os computadores baixam sem login.

## Publicar uma nova versão

1. Faça as alterações e mude `"version"` no `package.json` (ex.: `1.5.1`).
2. Faça o commit e envie para o GitHub (`git commit -am "Versão 1.5.1"` e `git push`).
3. No GitHub, aba **Actions** → **Gerar versão** → **Run workflow**. (Ou envie uma tag com o mesmo número:
   `git tag v1.5.1` e `git push origin v1.5.1`.)
4. O GitHub Actions (`.github/workflows/versao.yml`) roda os testes, gera o .exe no Windows e cria a Release
   `v1.5.1`. Em poucos minutos, quem abrir o programa vê o botão de atualizar.
   Se a versão do `package.json` já tiver Release, o .exe dela é substituído (não cria versão nova).

## Desenvolvimento

    npm install
    npm run dev        # abre o programa
    npm run exe        # gera o .exe portátil em release/ (num Linux sem wine também funciona)
    node test/produtos.mjs && node test/pedido.mjs
    npm run testar -- planilha.xlsx [relatorio.xls]
    node test/automatico.mjs planilha.xlsx   # correção automática com IA simulada

Limites e campos de texto: `CONFIG`, no início de `src/regras.js`. Abreviações padrão: `ABREVIACOES`, no mesmo arquivo.
Instruções para a IA (o que ela deve corrigir): `INSTRUCOES` em `electron/groq.cjs`.
