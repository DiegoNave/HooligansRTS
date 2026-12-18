# Hooligans: Storm Over Europe — alfa multiplayer (só código)

Recriação de fã, em alfa, do multiplayer de **Hooligans: Storm Over Europe**
(2002), feita por engenharia reversa dos arquivos do jogo. Roda no navegador,
sem servidor de jogo: 2–4 jogadores em rede local ou pela internet, com
ligação P2P direta via WebRTC.

> **Este repositório não contém nenhum asset do jogo original** — nada de
> mapas, sprites, sons, imagens ou arquivos `.x13`. Você precisa da **sua
> própria cópia original** do jogo: o build gera todos os dados localmente, na
> sua máquina, a partir dela. Não redistribua os dados gerados.

**English summary:** fan-made alpha recreation of the multiplayer mode of
Hooligans: Storm Over Europe (2002), running in the browser with direct
peer-to-peer WebRTC (LAN or internet via public STUN, manual invite codes, no
game server). This repository contains **code only** — no original game
assets. You need your own original copy of the game; the build extracts and
generates all data locally from it. Do not redistribute the generated data.

Página do projeto (só apresentação e instruções, sem jogar direto no site):
<https://diegonave.github.io/HooligansRTS/> — servida
pelo GitHub Pages a partir de `main:/docs`.

## Estado do alfa

O que já funciona:

- Menu no layout do original, com 5 funções: **Torcida** (nick, time, camisa
  e emblema), **História** (botão Ver missões desce dropdown anos 2000 com as 11 missões; ainda não jogável aqui),
  **Briga MP**, **Opções** (som) e **Sobre**.
- **Last Man Standing** nos 7 mapas multiplayer originais, 2–4 jogadores,
  grupo inicial de 6 hardcore por líder, cor da torcida na camisa dos
  hooligans e emblema da torcida.
- HUD dentro do jogo no estilo do original: líderes, minimapa + dinheiro,
  infobox com retratos, chat, FRAGS e #UNITS. Clicar num pub da sua
  torcida abre o menu dele em **janela popup no centro** (recrutar,
  SELECIONAR TODOS; ×, Fechar ou Esc volta ao jogo, sem pausar); pub
  neutro/inimigo mostra a informação no infobox. Passando o mouse sobre
  o bar capturado, flutua um texto: “Clique para abrir” com seta para a
  porta no pub da sua torcida e o nome da torcida dona no pub rival
  (neutro sem texto; sem hover nada aparece). Dois modelos de layout,
  **sem rolagem nos painéis do menu** — horizontal (desktop/paisagem
  16:9: todas as janelas encaixam na tela, mapa/camisa/emblema em
  caixas suspensas com miniatura ao lado do nome, Torcida compacta com
  prévia clicável, convite simples Copiar/Colar com código em detalhe
  opcional, Começar partida sempre visível, avisos curtos e popups
  centrais de 620px inteiros sem imagem lateral) e vertical (smartphone
  9:16 em pé: menu inicial simplificado,
  mapas só pelos nomes na caixa suspensa, sem miniaturas; HUD compacto
  com toque ≥40px; popups do pub e
  da loja de armas em tela cheia, × grande fixo no canto superior
  direito, fontes maiores e botões ≥52px) — com troca automática pela proporção ou
  forçada em Opções (persistido). A página
  ocupa a tela inteira (sem rolagem) e o canvas redimensiona com a
  janela, com o HUD sempre visível — inclusive em 1920×1080.
- Pubs capturáveis com renda, recrutamento e **interior**: entrar e
  desaparecer dentro (capacidade 12, palpite declarado), lista de quem
  está dentro, sair/selecionar e **rodada de cerveja** decifrada do
  Logix (slider €50/passo €50, 1/4 ao caixa do pub, 1 supporter a cada
  €100 acumulados, Beer sem curar vida; resistência até −35% é palpite
  rotulado). Embriagado mostra o emoticon DRUNK original
  (`drunkicn0002-0010`, fumacinha amarelo/branco); **todo prédio/casa/loja saqueável** (o grupo entra
  e desaparece dentro; 214/290 prédios genéricos acessíveis além das
  lojas, armour/loot por tipo com palpite declarado); **pedra na mão**:
  1 por boneco, coletada na pilha/torre (área de limite visível, ícone
  original sobre a cabeça), apedreja prédio e inimigo consumindo a pedra; menus menores (radial mais 10% menor); menu
  radial só com os desenhos originais, sem textos sobre o mapa, no
  clique com o botão direito na loja (jogar tijolo, assaltar, quebrar
  sem assaltar) e Ctrl+direito assaltando direto, com o menu de
  contexto do navegador suprimido em toda a área do jogo; torre de
  tijolos (direito na pilha mostra só o botão do tijolo); canto
  (segurar direito no chão abre o botão original ibtchant, animação C
  de cada tipo, lealdade de supporter sobe perto do líder cantando). Na loja de
  armas intacta, direito simples entra para comprar e segurar o botão
  direito abre o radial de assaltar; ela tem vida de prédio (Hp
  original 1.0, armour 0.9 → ~100 golpes, barra de vida ao ser
  atacada) e caixa maior pelo risco (€900 palpite × €300 da loja comum). NPC atacado
  revida e
  aliados próximos protegem o colega (polícia e dono de loja inclusive;
  jogador humano nunca é controlado pela IA).
- **Loja de armas**: popup central igual ao do pub; cada tipo de hooligan
  compra a sua arma em 3 níveis (líder pistola, rat faca, raver
  cassetete, hooligan explosivos, biker corrente, bulch clava), com dano
  e preços dos registros do jogo. A loja pode ser saqueada, mas o dono
  de camiseta vermelha defende com espingarda (dano 100, Gun nível 1;
  armour 0.9 do manual) — derrubando ele, o saque libera e dá upgrade
  grátis, como nas dicas do manual.
- Colisões do mapa (prédios e sua base/pegada cinza, muros, grades,
  containers e rio bloqueiam; só pontes atravessam) e
  depurador com ferramenta de linha de colisão (botão **🛠 Depurador** no
  HUD, **F2** ou **Ctrl+Shift+D**), para editar colisões jogando.
- SFX originais pontuais, sem música de fundo; pan posicional suave
  (máx ±0,6) para não jogar o som num ouvido só no fone. Polícia neutra opcional e CPU
  para jogar sozinho ou preencher a sala.
- Rede P2P: **LAN** ou **internet direta com STUN público**, convite
  gerado e já copiado, botões **Copiar convite/Colar convite** e código
  longo só em detalhe opcional; anfitrião autoritativo. Sem servidor
  de sinalização e sem TURN por enquanto — NAT fechado/CGNAT pode impedir a
  ligação direta pela internet.

O que ainda falta (não é “jogo pronto”):

- Modos Strategic Battle, Hold The Cup e Drink It! (hoje só Last Man
  Standing).
- Modo História jogável e as fases single-player.
- Consciência e stamina; dope e especiais (canto e lealdade básicos já entraram, taxa palpite)
  completos; break-in do rat; donos/defesa e caixa dinâmico dos prédios;
  inocentes; veículos, prisão e riot squad.
- Reconexão, migração de anfitrião e relay TURN.
- Vários tempos e valores ainda são ajuste nosso (palpite declarado no
  código), à espera de teste e de mais engenharia reversa.

## Pré-requisitos

- **Sua cópia original** de Hooligans: Storm Over Europe instalada/extraída.
- Python 3.9+ com **Pillow** e **NumPy** (`pip install -r requirements.txt`).
- **ffmpeg** no PATH (converte os SFX gerados).
- Um navegador moderno com WebRTC.
- Node.js apenas para rodar os testes.

## Como gerar os dados e jogar

1. Clone este repositório.
2. Copie da sua instalação original para uma pasta `game/` na raiz do
   repositório, mantendo esta estrutura:

   ```text
   game/
     Hooligans.x13
     resource.x13
     MPlevel/        (os 7 mapas multiplayer .x13)
     Logos/          (team00.bmp … team21.bmp)
   ```

   A pasta `game/` está no `.gitignore` e nunca deve ser commitada.

3. Instale as dependências e rode o build:

   ```bash
   pip install -r requirements.txt
   python3 build/build_mp.py
   ```

   Isso gera `data/` (mapas, sprites, sons, menu, HUD) e `work/`
   (intermediários), tudo local e ignorado pelo git.

4. Abra o jogo por `file://` (duplo clique em `index.html`) ou sirva a pasta:

   ```bash
   python3 -m http.server 8000
   # abra http://localhost:8000/
   ```

   Se abrir o `index.html` antes do build, o menu mostra o aviso
   **“Dados do jogo ainda não gerados”** com esse passo a passo — é o
   comportamento esperado do pacote só-código, não um erro.

   Para multiplayer, cada jogador abre a sua cópia por `file://` ou
   `http://localhost` — não por `http://IP-da-LAN`, porque o navegador só
   libera WebRTC em contexto seguro.

## Multiplayer (LAN ou internet)

Não há servidor nem conta: a ligação é feita trocando dois códigos de texto
por fora (chat, e-mail, pendrive), uma vez por jogador. Na **Briga MP**,
escolha o mesmo modo de rede dos dois lados (**LAN** ou **Internet (STUN)**):

1. Anfitrião: mapa/configuração → **Criar partida** — o código de convite
   é gerado automaticamente e a tela rola até ele. Copie e envie ao
   outro jogador. (3º/4º jogador: **Gerar outro convite**.)
2. Convidado: **Entrar numa partida** → cole o convite → **Gerar código de
   resposta** → devolva o código ao anfitrião.
3. Anfitrião cola a resposta → **Conectar**. O convidado marca **Estou
   pronto**. Repita para o 3º/4º jogador e/ou adicione CPU.
4. Anfitrião clica **Começar partida**. Chat no jogo: tecla **T**.

No modo Internet, servidores STUN públicos ajudam cada aparelho a descobrir
o próprio endereço público, que vai dentro do código que você mesmo envia ao
outro jogador; nenhum dado do jogo passa por servidor. Se a ligação direta
não fechar (NAT fechado/CGNAT), hoje não há relay de reserva.

Se um cliente cair, a CPU assume o time dele; se o anfitrião cair, a partida
acaba para os clientes.

## Testes

Com os dados já gerados:

```bash
python3 build/verify_mp.py   # confere os dados gerados contra a sua cópia
node test/test_mp.mjs        # simulação, rede (mock), armas, colisões…
node test/test_app.mjs       # interface, menu, HUD, radial, depurador…
```

## Estrutura

```text
index.html, style.css     menu e tela de jogo
app.js                    interface, HUD, entrada, renderização
sim.js                    simulação autoritativa (regras do jogo)
net.js                    WebRTC P2P (LAN/Internet, código manual)
audio.js, recolor.js      SFX e cor da camisa nos sprites
build/                    gera e verifica data/ a partir de game/
tools/                    extratores dos formatos originais (.x13/.g13/.hgt…)
test/                     testes Node
docs/                     página inicial (GitHub Pages) + notas de engenharia reversa (sem assets)
game/                     sua cópia original (você coloca; ignorada pelo git)
data/, work/              gerados pelo build (ignorados pelo git)
```

## Aviso legal

Projeto de fã, sem afiliação com os detentores dos direitos de Hooligans:
Storm Over Europe. O nome, a marca e todos os assets do jogo original
pertencem aos seus respectivos detentores. Este repositório distribui apenas
código-fonte novo, escrito para interoperar com uma cópia original obtida
legalmente pelo usuário; nenhum asset original é distribuído aqui, e os
dados gerados localmente pelo build não devem ser redistribuídos.

O código deste repositório é licenciado sob a licença MIT (veja `LICENSE`),
que **não** cobre o jogo original, seus assets ou sua marca.
