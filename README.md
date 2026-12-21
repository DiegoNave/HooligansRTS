# Hooligans — variante multiplayer P2P LAN/Internet (engine_mp)

**Versão 0.7.6** — relay de reserva (TURN) de verdade: o host antigo
`openrelay.metered.ca` (usuário/senha fixos `openrelayproject`), usado
desde a 0.7.1, saiu do ar / virou blackhole — a reserva provavelmente
nunca existiu e o ICE ainda gastava tempo tentando o host morto, o que
combina com "answer recebido, ligação direta não abre" nos aparelhos de
Diego. Correção: TURN em `staticauth.openrelay.metered.ca`
(80/443 UDP+TCP e `turns:` 443 TCP), rota documentada hoje pelo Open
Relay, com credencial gerada no navegador a cada peer novo
(username = timestamp de expiração ~1 h, credential =
base64(HMAC-SHA1(segredo público documentado, username)); gerador
síncrono em JS puro, sem depender de `crypto.subtle`, conferido contra
vetor independente Python/openssl). Host morto removido de toda a
lista ICE; STUN Google/Cloudflare mantidos e o ICE continua preferindo
o par direto — relay é reserva nos dois modos LAN/Web. Diagnóstico
copiável agora diz explicitamente `relay local sim/não` além dos tipos
de candidato. Inclui também a 0.7.5 (colisão diagonal), que não tinha
subido ao GitHub. Testes: test_mp 612/612, test_app 261/261, verify
"Tudo confere", smoke SP v3 96/96. **Ressalva honesta:** alocação TURN
real não foi provada daqui (UDP de saída bloqueado na VM de
desenvolvimento); a prova é o diagnóstico com `relay local sim` /
candidato `relay` nos aparelhos de Diego ao entrar na sala.
Antes: **0.7.5** — colisão diagonal isométrica + fim das colisões
fantasma (pedido de Diego, 20 dez 2026: "as colisões devem ser
diagonais, pois o jogo é isométrico. Alguns mapas tem colisões
fantasma"). Causa dos fantasmas: além da máscara KM do original, a
simulação somava retângulos em volta da âncora de cada prédio
(3×4 células) e de cada grade/muro (3 células em linha) — e a
âncora de prédio cai na calçada na maioria dos casos, então o
retângulo bloqueava calçada/rua livre na frente das fachadas, em
escada retangular contra a face diagonal do desenho. Auditoria nos
18 mapas (7 MP + 11 História): células fantasma removidas por mapa
de 81 (st11) a 720 (st7); MP de 120 (mp2) a 455 (mp6) — tabela e
imagens com overlay em `collision_audit/` (`AUDIT.md` +
`<mapa>_colisao.jpg`). Implementação: o build exporta `map.coll`,
polígonos diagonais da pegada de cada edifício/estrutura (inclusive
só-de-tile, como a estação STATION NOORD) e `map.walk` volta a ser
a máscara KM pura; o teste de ponto da simulação bloqueia dentro do
polígono, trata grade/muro/mureta como segmento fino diagonal
(inclinação isométrica ±1/2, 7 px) e interpola a máscara entre
centros de célula (campo bilinear), então a fronteira reta vira
diagonal, o canto livre abre, o canto junto ao prédio fecha sem
atravessar a quina e célula isolada bloqueada (lampião/árvore) vira
losango pequeno. A* continua na grade de centros (determinístico),
com células tocadas por segmento de grade fora da rota; movimento
desliza ao longo da face (inclusive perpendicular na quina) e
unidade presa em canto diagonal sai para o centro andável mais
próximo. Portas/spawns encostados na fachada continuam acessíveis.
Overlay de colisão (tecla C/F2) agora mostra o teste diagonal real
(amostra a cada 5 px) + polígonos em ciano + grades em amarelo.
Testes: test_mp 589/589, test_app 261/261, verify "Tudo confere",
smoke SP 96/96; CPU×CPU termina nos 7 mapas MP (2 e 4 jogadores)
sem unidade dentro de bloqueio. Limite honesto: a prova automática
não substitui a conferência visual de Diego no aparelho — calçadas
em frente a lojas/pubs, quinas, grades/muretas, rio/ponte e estação
da fase 1 são o que ele deve olhar (overlay C/F2 ajuda).
Antes: **0.7.4** — regras de interação de Diego (20 dez 2026):
lojas comuns e residências quebram e invadem com clique direito/
toque simples; clicar e segurar (limiar único de 400 ms, com anel
visual) abre o menu radial (saquear/quebrar/tijolo). Pub, loja de
armas, dope e prostíbulo entram com clique/toque simples; segurar
abre o menu de saque e quebrar — pub ganhou saque/quebra de verdade
(hp/armor como loja comercial, palpite; caixa inteiro, dono
removido, reparo como as lojas). Unidade da polícia custa **€800**
no recrutamento do pub — regra definida por Diego, separada do
dado decifrado do original (preço não estava nos stats). Inocente
não é selecionável (clique/toque, caixa, selecionar todas, grupos)
nem recrutável. Prints do celular: popup do pub sem corte na
direita no vertical, Sobre com O JOGO/CONTROLES visíveis, texto do
solo sem "caixa suspensa" e Dinheiro inicial padrão €1000 forçado
na abertura (navegador restaurava 0).
Antes: **0.7.3** — dois problemas do teste real com dois navegadores
no site publicado 0.7.2 (20 dez 2026). (1) **Convite manual sem
candidato nenhum**: o código saiu como HMP1 com o SDP sem nenhuma
linha `a=candidate` — `compactSdp` devolvia null por falta de
candidatos e o fallback HMP1 empacotava o SDP vazio do mesmo jeito,
com aviso enganoso de "só endereço local". Correções: manual é SDP
fechado — candidatos colhidos por `onicecandidate` são mesclados ao
SDP (`sdpWithLocalCandidates`, o `localDescription` nem sempre já os
traz); gathering que acaba sem candidato nenhum **falha com erro
claro** em vez de gerar código inútil (convite e resposta); código
HMP1 sem candidato é rejeitado ao ler, com o motivo; código velho
some da tela quando a geração falha. (2) **Brokers em portas
não-padrão**: 8081/8884 bloqueadas no ambiente de teste e a lista de
salas nunca carregava, com erro persistente mesmo com a sala aberta.
Correções: **wss na porta 443 primeiro** (Eclipse Projects
`mqtt.eclipseprojects.io:443/mqtt`), EMQX global/CN em seguida
(responderam da VM; Eclipse 443 deu timeout daqui e Mosquitto 443
recusou — a lista é tentada em paralelo e vale o primeiro que
conectar), Mosquitto/HiveMQ de reserva; erro só aparece **se todos
os brokers falharem**, dizendo que tentou todos; um broker caindo
não vira aviso se outro continua conectado; a lista de salas não
morre mais no primeiro erro — avisa e segue retentando em background,
acendendo quando um broker responder. Sinalização real com dois
clientes no EMQX provada daqui; ligação entre os aparelhos de Diego
continua sendo o teste que decide.
Antes: **0.7.2** — a 0.7.1 ainda não conectava PC↔celular de Diego
(os dois em v0.7.1): offer chegava, answer voltava e era aplicado,
mas o ICE/DataChannel nunca abria. Causa estrutural no código: a
sala **não usava trickle ICE** — offer/answer iam como SDP fechado
com saída antecipada do gathering (host+srflx aos 3 s), então se o
TURN respondia depois, o candidato **relay nunca entrava no SDP** e
não havia reserva nenhuma justamente quando o direto falhava. Além
disso o compactador **descartava candidato relay TCP/TLS** (filtro
só-UDP), fechando a reserva das redes que bloqueiam UDP. Correções:
**trickle ICE de verdade via broker** nos dois sentidos (candidatos
conforme surgem, buffer antes da descrição remota, duplicados
ignorados, reenvio periódico contra perda QoS 0, SDP trickle sem
`end-of-candidates`); TURN UDP+TCP+TLS 80/443; relay TCP preservado
também no convite manual, que agora espera até 5 s pelo relay;
**diagnóstico completo e copiável** nos dois aparelhos (etapas,
candidatos locais/remotos, ICE, par selecionado) com botão
"Copiar diagnóstico"; anfitrião avisa com diagnóstico se o jogador
não fechar em 35 s (antes ficava "conectando..." para sempre);
status antigo não vaza entre sessões e diagnóstico não corta mais
no vertical. UDP de saída é bloqueado na VM, então o TURN real não
foi testado daqui; prova aqui é fluxo/trickle com mocks + sinalização
real. A ligação entre os aparelhos de Diego é o teste que decide.
Antes: **0.7.1** — prints de Diego (20 dez 2026, PC + celular): a sala
aparecia, o pedido de entrada chegava ao anfitrião, mas a **ligação
direta WebRTC nunca abria** ("a sala não confirmou a entrada").
Causas no código: (1) modo LAN usava **só candidatos host**, que no
Chrome são nomes mDNS `.local` — muito roteador/Android não resolve,
e sem STUN não havia candidato srflx de reserva; (2) o código de
sinalização levava no máximo **6 candidatos na ordem do SDP**, o que
num PC com várias interfaces/IPv6 cortava o endereço útil; (3) o
**answer era enviado uma única vez** em QoS 0 — perdido, o anfitrião
nunca aplicava a descrição remota. Correções: LAN e **Web** (caixa de
seleção LAN/Web pedida por Diego, no lugar dos botões LAN/Internet)
usam STUN público + **TURN público de reserva (OpenRelay)** — o ICE
prefere o par direto e só cai para o relay (tráfego cifrado DTLS por
servidor de terceiros) se a ligação direta não abrir; até 12
candidatos em rodízio host/srflx/relay com IPv4 primeiro e
`end-of-candidates`; answer **reenviado a cada 2 s até o ack** do
anfitrião; **diagnóstico de entrada numa linha** (etapas + candidatos
+ estado ICE) para o print dizer onde parou; erro de entrada **uma
vez só, inteiro** (antes duplicado topo/rodapé e cortado); Briga MP
horizontal sem status sobre a configuração nem texto cortado no topo.
Sem navegador na VM: prova aqui é código + testes do fluxo (answer
perdido/duplicado, candidatos fora de ordem); a ligação entre os
aparelhos de Diego continua sendo o teste que decide.
Antes: **0.7** — renumeração decidida por Diego (20 dez 2026): o jogo
ainda não tem cara de 1.0, então a antiga 1.0.8 passa a ser a **0.7**.
Rumo: **0.7** estágio de polimento do multiplayer · **0.8**
aprimoramentos de mecânica · **0.9** a definir depois. Conteúdo da
0.7 (antes 1.0.8): prints de Diego no celular (20 dez 2026): "vejo a
sala através de LAN, mas ao clicar em entrar nada acontece" +
sobreposição no Briga MP vertical + botões touch enormes. Causas
provadas no código: (1) a lista **Salas abertas** era recriada a
cada heartbeat de presença (5 s, duplicado por broker) — toque que
começava num cartão removido no meio do gesto não virava clique;
agora `RoomBrowser` só emite quando algo visível muda e o cartão é
reaproveitado entre heartbeats. (2) O status de entrada ficava
dentro do convite manual recolhido, o estado ICE `failed` era
suprimido justamente no join por sala e não havia timeout até o
`welcome`: sinalização respondia, a ligação direta nunca abria e a
tela ficava muda. Agora tocar mostra **Entrando…** no cartão e no
status visível fora do convite manual, sala própria é identificada
("Sua sala neste aparelho"), ICE falho/fechado vira erro legível e
um watchdog (45 s total, 15 s após a resposta da sala) encerra sem
`welcome` com erro e cartão liberado para tocar de novo — nunca
silêncio. (3) Briga MP vertical sem sobreposição: topo/tabs/fluxo
compactos, no modo Criar partida a grade de configuração sai da
frente da sala/jogadores, jogadores em 2 colunas e **Começar
partida** estático no fluxo (não mais sticky por cima). (4) Touch
vertical pequeno e legível: barra de 96 px, botões de 36 px com
fundo escuro e texto branco (Correr, Parar, Cantar, **Selecionar
todas**, Soltar seleção); **depurador desligado no vertical
smartphone** (sem botão touch/HUD, F2/Ctrl+Shift+D e abrir-ao-entrar
não abrem; no horizontal/PC continua igual), com **Selecionar
todas** no lugar do botão Depurador. (5) Print **Fase perdida**:
os botões touch ficavam por cima da tela de fim (z-index 6 contra
overlay sem z-index) cobrindo texto e **Voltar ao lobby**, e o HUD
vertical cortava na direita (**SFX ligado** com `nowrap`
estourando a coluna, segunda fileira fora do painel, infobox/chat
estourando). Agora touch some no overlay de fim e em popup de menu
(pub/loja de armas) e volta ao fechar, overlay de fim fica acima
de tudo no palco, e o HUD vertical usa colunas `minmax(0,...)`,
botões que quebram texto (**Voltar ao lobby** em linha própria) e
infobox/chat rolando por dentro — SFX e demais botões inteiros,
sem corte lateral. Antes: **1.0.7** — versão
visível ao lado de **STORM OVER EUROPE** no título do menu.
Antes: **1.0.6** — multi-broker rápido + enxugamento (Diego, 20 dez
2026, prints PC/celular). Testado de verdade: EMQX responde ponta a
ponta (sala real vista no lobby); Mosquitto/HiveMQ dão timeout desta
rede — e a sinalização esperava TODOS os brokers (timeout de 8 s)
antes de assinar/publicar. Agora `connect()` resolve no **primeiro**
broker que conectar, os demais seguem em background (com nova
tentativa), a presença é **republicada ao conectar cada broker** e o
heartbeat da presença caiu para **5 s**. CSS/JS do `index.html` com
cache-busting `?v=1.0.6` (texto antigo no print era cache). Sala
aguardando compacta no fluxo da coluna, **convite manual recolhido**
como reserva discreta (anfitrião e cliente) e painel cliente
vertical enxuto: lista de salas visível, sem steps/detalhes, botões
menores, nenhum texto de código na tela. **Controles touch novos**
(vertical/smartphone, pedido de Diego): toque seleciona, toque no
chão move a seleção (em inimigo ataca), toque longo abre o radial,
arrastar move a câmera; botões na tela **Correr** (liga/desliga),
**Parar**, **Cantar**, **Depurador** e **Soltar seleção** (como
clique esquerdo no vazio). Mouse segue como no original. Antes:
**1.0.5** — lobby de
salas abertas (Diego, 20 dez 2026, prints do celular: sala não
achada e painel vertical cortado). **Entrar numa
partida** mostra a lista **Salas abertas** ao vivo (time/anfitrião,
modo, mapa, jogadores/slots, LAN/Internet); tocar numa sala entra
direto. **Criar partida** mantém todas as opções anteriores e anuncia
a sala na lista. O código de 4 dígitos saiu temporariamente da
interface (continua interno, como chave da sala). Causa provável da
sala não achada: cada aparelho pegava o primeiro broker MQTT que
respondesse — anfitrião num broker e celular em outro nunca se viam;
agora a sinalização publica/assina em **todos os brokers** ao mesmo
tempo (com dedupe), e presença com relógio do aparelho torto não é
mais descartada. Painel cliente vertical sem corte (linha/lista
dentro da largura do cartão). Antes: **1.0.4** — correção de veículos (Diego, 19 dez 2026): só o
veículo da cor bronze (`Vehicle022-manta`) é pilotável; todos os
outros modelos `HLTCar` (golf, bmwblue, babybenz, jeep, trabant,
2cv, boxer, biker, tram, bus2) são cenário estático com colisão,
sem entrar/dirigir. Restam 20 Mantas pilotáveis nos 18 mapas
(mp1: 8, mp4: 4, st3: 2, st4/st6/st8/st10/st11: 1–2) e 136
veículos-cenário; máscara de colisão inalterada. Van da polícia,
ônibus da fase 1 e container empurrável intactos. Antes:
**1.0.3** — seção Sobre reorganizada para bater com o layout do menu (cabeçalho com selo de versão, grade O jogo | Controles, créditos no rodapé, sem textão nem corte embaixo, nos dois layouts). Antes: **1.0.2** — fechamento: jogo completo conforme os arquivos
originais (4 modos, História 11 fases, sistemas conferidos),
caixa de mensagens/missão menor no lado direito sem atravessar
a tela; **1.0.2**: pegada visual completa da estação de metrô
STATION NOORD da fase 1 (estrutura só-de-tile: via elevada, tubo,
fachada/telhado e trilhos fora da máscara andável, praça livre). Antes: 0.9 polimento/conferência: simulação
**determinística por semente** (`config.seed`, sem `Math.random`
na simulação; IDs de unidade reiniciam por partida), **CPU
estável** (watchdog anti-travamento destrava unidade parada com
ordem de deslocamento, proteção da IA expira em 20 s, CPU×CPU
termina nos 7 mapas em teste com semente fixa), limpeza de
eliminação (serviço/carro) e auditoria do README contra o estado
real. Antes: 0.8 **sala multiplayer por código de 4 dígitos
(0000–9999)**, a parte mais importante para Diego testar celular +
computador: anfitrião clica em Criar partida e aparece o código
gigante; no outro aparelho, Entrar numa partida, digitar os 4
dígitos e Entrar na sala. Sem servidor próprio: broker MQTT
público sobre WebSocket (EMQX, reserva Mosquitto/HiveMQ, anônimo)
só troca a sinalização WebRTC num tópico por código (presença
retained com heartbeat, detecção de código em uso, cliente adota
o modo LAN/Internet do anfitrião); o jogo continua direto P2P.
Quem souber o código pode tentar entrar — senhazinha de sala
entre amigos. **Reconexão básica**: broker reconecta e reassina
sozinho; se a ligação do cliente cair, ele tenta voltar à sala
(5×) e o anfitrião reconhece o aparelho por token guardado,
devolvendo o time (welcome+start+snap) no lobby ou no meio da
partida. Convite manual curto HMP2 continua como reserva.
Ressalva honesta: protocolo testado com broker mock fiel +
codec MQTT + WebSocket mock; broker real ainda não exercitado
neste ambiente — é o teste do Diego no celular+computador.
Antes: 0.7 modos Hold The Cup e Drink It! (manual) selecionáveis
na Briga MP ao lado de Last Man Standing/Strategic Battle. Hold The
Cup: taça no meio do nível (ícone original cup.gif sobre a cabeça de
quem segura), cai ao morrer/desmaiar, roubo no primeiro contato
corporal ao atacar, **1 ponto por segundo** de posse, placar em
segundos. Drink It!: placar é o **dinheiro gasto em cerveja** dos
hardcore dentro do pub (rodada sem hardcore dentro não pontua).
Ambos com limite de score (60/120/300 s de taça; €500/1000/2500 de
cerveja) e de tempo, como no manual. CPU busca/rouba a taça e, no
Drink It!, entra no pub e paga rodadas. Palpites rotulados: raio de
coleta/contato da taça e ritmo da CPU bebendo.
Antes: 0.6 inocentes + caixa dinâmico + estados/reparo.
Decifrado no Logix: caixa do prédio nasce em **€1**, enche com compras
de inocentes de **€10–55**; em prédios especiais (armas/dope/bordel/
pub) só **1/4** da venda vai ao caixa; sem teto achado; saque transfere
o caixa **inteiro** de uma vez. Implementado: inocentes (sprite U000
original) andando pela cidade, comprando nas lojas/pubs acessíveis e
fugindo de briga perto; caixa visível no painel da loja; estados
**intacto → aberto (quebrado) → saqueado → em reparo → intacto**
(caixa volta a €1, dono/upgrade resetam). Palpites rotulados: nº de
inocentes (6–16), ritmo de compra, tempo dentro saqueando proporcional
ao caixa, reparo em 45 s. CPU pobre mira a loja de caixa mais cheio;
no fim da partida (>240 s) CPU para de saquear/recrutar e caça, para
a partida terminar.
Antes: 0.5 prisão/van/riot + código curto HMP2 + auditoria de colisão,
0.4 dope/bordel/break-in, 0.3 consciência+stamina, 0.2 Strategic
Battle, 0.1 História completa (11 fases) + carro-transporte. **1.0 entregue.** Pós-1.0 só se o teste real da sala de 4
dígitos pedir: migração de anfitrião/TURN.
Regra geral de interface (Diego): tudo que era janela flutuante/suspensa vira botão anterior + desenho/item no meio, no centro + botão seguinte — mapa, camisa, emblema, missão da História e qualquer seletor.
Cada rodada sobe a versão no zip, no menu Sobre e aqui.

Projeto **separado** do single-player (`../engine_v3/`, intacto): multiplayer
2–4 jogadores nos 7 mapas multiplayer originais, **Last Man Standing**,
cada jogador com um pequeno grupo de hardcore, a **cor da torcida na camisa**
dos hooligans, **emblema original da torcida** e **SFX originais (pan posicional suave, máx ±0,6) sem música
de fundo**. Rede P2P via WebRTC DataChannel: sala por código de
4 dígitos com sinalização via broker MQTT público (sem servidor
próprio) ou convite manual HMP2 de reserva; LAN (mesmo Wi-Fi, só
candidatos host) ou internet direta com STUN público (sem TURN
por enquanto).
Uso local/pessoal; os dados gerados vêm da cópia original do Diego e não
devem ser publicados.

## Como rodar

- Abrir `index.html` direto do disco (`file://`), ou
- `python3 -m http.server 8000` nesta pasta e abrir `http://localhost:8000/`.

Sem a pasta `data/` gerada (ex.: zip só-código baixado do GitHub), a página
não morre: o menu abre, as 5 funções trocam de painel, Opções/Sobre respondem
e um aviso **“Dados do jogo ainda não gerados”** explica o passo a passo —
colocar a cópia original em `game/`, instalar Python/Pillow/ffmpeg, rodar
`python build/build_mp.py` e recarregar. Começar partida, convidar e entrar
ficam desabilitados com o motivo até os dados existirem.

## Menu principal

Layout do menu original (pedido do Diego em 18 dez 2026): fundo vermelho
com mapa da Europa, título **HOOLIGANS STORM OVER EUROPE**, botões-pílula
verticais à esquerda e painel em forma de escudo à direita, com painéis que encaixam
sem rolagem dentro do escudo. No celular há menu vertical simplificado.
São exatamente 5 funções:

1. **Torcida** (era I.D.): nick do jogador, nome do time/torcida, camisa
   entre as 24 originais e **emblema entre os 22 originais**
   (`game/Logos/team00..21.bmp`, magenta = transparente), com prévia compacta
   camisa+emblema (emblema/nome menores); camisa e emblema trocam pelas
   setinhas ◀ ▶ com o desenho no centro (opção extra aleatória depois
   da última). **Confirmar** salva o perfil neste aparelho
   (`localStorage`, chave `hooligans_mp_profile_v1`) e sincroniza com a sala;
   o perfil salvo é restaurado ao abrir. Camisa e emblema não repetem: se
   houver conflito, o anfitrião atribui o próximo livre e avisa na tela. A
   CPU recebe camisa e emblema distintos.
2. **História** (era Season): as 11 fases do modo história single-player na
   ordem dos arquivos — Going Dutch, France, Contained in England, Urban
   Violence, High Land, Massive Kill, Italian Blowups, La Rue de Grande
   Vitesse, Costa del Party, City's Blowback e a fase 11 (sem título no
   arquivo, rotulada assim). **As 11 fases são jogáveis aqui** (botão **É CACETE**),
   solo contra a torcida rival da CPU, com mapa, unidades, polícia e
   dinheiro originais de cada arquivo. Objetivo de cada fase vem dos
   gatilhos decifrados, com confirmado separado de adaptado no briefing:
   proteger o ônibus com timer + toda a torcida na área (1), área-objetivo (2, 3, 7, 11), quebrar prédios (4, 5, 6, 10),
   eliminar hardcore rivais (8) e dominar 3 pubs com limite de tempo (9).
   Derrota ao perder os líderes. O trem da fase 1 chega com timer
   (TriggerTrainArrival). O painel
   mostra só a missão escolhida, com setinhas ◀ ▶ e a miniatura da
   fase no centro.
3. **Briga MP** (era Riot): o lobby multiplayer inteiro no escudo — tipo de
   jogo **Last Man Standing**, seletor de rede **LAN / Internet (STUN)**
   (vale para anfitrião e cliente, persistido neste aparelho), modos
   **Jogar sozinho (CPU)**, **Criar partida** (anfitrião/servidor) e
   **Entrar numa partida** (cliente), níveis MP1–MP7 com os nomes
   originais e prévia, líderes (padrão 1 = grupo de 6), dinheiro inicial
   (padrão 1000), slots 2–4, polícia neutra liga/desliga, jogadores na
   sala, convite/resposta por código, pronto e **Começar partida sempre
   visível sem rolagem** (fixo no rodapé da coluna da sala). **Voltar ao
   lobby cai neste painel.**
4. **Opções** (era Options): **som** — SFX ligado/desligado e volume dos SFX
   persistidos (tecla **M** continua, sem música de fundo) — e toggles reais
   de mostrar o overlay de colisão e abrir o depurador F2 ao entrar na
   partida, também persistidos. Não há controles de velocidade de jogo nem
   de rolagem.
5. **Sobre** (no lugar do Exit, sem sair do jogo): o que é o projeto,
   créditos/estado e resumo de controles.

As imagens do menu são geradas no build em `data/menu/` (fundo, título,
escudo, 5 botões em português nos estados normal/ativo, arte de cada painel
e folha de conferência `menu-check.png`) a partir dos assets de menu da
cópia original — `mnback1024.bmp` (mapa; o vermelho é o tint do menu),
formas `mnbtidc/mnbtseasonc/mnbtriotc/mnbtoptionc/mnbtexitc.bmp`, máscaras
`.a13` `MNBTID/MNBTSEASON/MNBTRIOT/MNBTOPTION` (ícones), `mntmp.bmp`
(forma do escudo), `MNSEASON/mnphead/mnpriot.a13` (arte dos painéis) e
`mncredits.bmp` (Sobre). Os prints do Diego não são usados como asset; os
rótulos em português são redesenhados sobre as formas originais.

**Regra de caminho das imagens do menu (empacotamento):** toda imagem do
menu entra por `<img src="data/menu/...">` no `index.html` — fundo, título,
escudo, botões normal/ativo e artes dos painéis — e **nunca só por
`background-image: url("data/menu/...")` no CSS**. Na página empacotada os
arquivos ficam sob `assets/` (dados em `assets/data/`) e o empacotador
reescreve os `src` do HTML, mas o CSS pode ser servido/embutido com outra
base e o `url()` quebra: foi assim que em 18 dez 2026 os 5 botões ficaram
clicáveis mas invisíveis. Cada botão também tem rótulo em texto visível
(`.menuBtnLabel`) sobre uma pílula desenhada em CSS, e imagem que falhar é
escondida (`data-fallback-hide`): mesmo sem nenhuma imagem, o menu continua
legível e clicável.

## Como jogar em LAN ou pela internet (passo a passo)

Não há servidor de sinalização nem conta: a ligação é feita trocando dois
códigos de texto por fora (chat, WhatsApp, pendrive…), uma vez por jogador.
O seletor **LAN / Internet (STUN)** da Briga MP decide o tipo de ligação e
fica salvo neste aparelho; anfitrião e convidado precisam estar no mesmo
modo (o código leva o modo e divergência é avisada, não falha muda).
Código LAN antigo, sem campo de modo, continua aceito em LAN.

- **LAN**: `iceServers` vazio, só candidatos host da rede local. Os dois
  aparelhos precisam estar na mesma rede (Wi-Fi/cabo).
- **Internet**: WebRTC com STUN público bem conhecido
  (`stun:stun.l.google.com:19302`, reserva `stun1` do Google e
  `stun:stun.cloudflare.com:3478`). Ao gerar convite/resposta a tela mostra
  “descobrindo endereço público (STUN)…”, espera a coleta ICE terminar
  (timeout de 8 s) e o código já leva o candidato público **srflx** — por
  isso o código fica maior, mas continua copiar/colar. Privacidade: o STUN
  só ajuda a descobrir o seu endereço público, que vai dentro do código
  que você mesmo envia ao outro jogador; **nenhum dado do jogo passa por
  servidor**. Sem TURN nesta rodada: NAT fechado/CGNAT pode impedir a
  ligação direta — se nenhum srflx aparecer, a tela avisa e gera o código
  mesmo assim para tentar; TURN seria o plano B, ainda não implementado.

1. **Cada jogador abre a sua cópia** desta página no seu aparelho e
   seleciona o mesmo modo de rede. Abra por `file://` ou
   `http://localhost` — **não** por `http://IP-da-LAN`: o navegador só
   libera WebRTC em contexto seguro, e IP de LAN em http não é.
2. Anfitrião: escolha mapa/config e clique **Criar partida** — o convite
   é gerado e **já copiado**; envie ao outro jogador. Botões chamativos
   **📋 Copiar convite** e **📥 Colar resposta**; o código longo fica
   escondido atrás de detalhe opcional. (Para o 3º/4º jogador, **Gerar
   outro convite**.) Erros de WebRTC aparecem como aviso curto na tela.
3. Convidado: **Entrar numa partida** → **📥 Colar convite** → **Gerar
   código de resposta** (a resposta já é copiada) → devolva ao anfitrião.
   Se a área de transferência for bloqueada, o campo manual abre sozinho.
4. Anfitrião: **📥 Colar resposta** → **Conectar**. O jogador aparece na sala;
   ele marca **Estou pronto**. Repita os passos 2–4 para o 3º/4º jogador
   (um convite novo para cada um) e/ou adicione CPU.
5. Anfitrião clica **Começar partida**. Chat no jogo: tecla **T**, Enter envia.

Topologia estrela: clientes ligam só ao anfitrião, que valida comandos por
dono, simula tudo (20 Hz) e transmite snapshots; clientes interpolam —
protocolo e autoridade iguais em LAN e Internet. Se um cliente cair, a CPU
assume o time dele e a partida continua; se o **anfitrião** cair, a partida
acaba para os clientes (sem migração de host nesta versão) e quem caiu não
reconecta. Teste real entre redes diferentes ainda é pendente (a rede foi
verificada com mock fiel do protocolo e mock de `RTCPeerConnection`).

## O jogo

- **HUD dentro do jogo** (layout do manual/prints, desenhado na página do
  jogo, não página nova): molduras metálicas azul-acinzentadas, faixas
  laranja e infobox preta. Canto superior esquerdo: **retratos dos seus
  líderes** (originais `ifup10.bmp` recortados) com grupo e barra de vida —
  esquerdo seleciona líder+grupo, direito centraliza a câmera, alça
  recolhe/expande. Inferior esquerdo: **dinheiro € acima do minimapa**;
  minimapa com prévia do mapa, pubs/lojas de armas, pontos por time e
  **retângulo branco da câmera** — esquerdo centraliza, direito manda a
  seleção mover para lá. Inferior central (**infobox**): retratos das
  unidades selecionadas (`ifup*` por tipo) com barra de vida (só saúde: o
  MP não modela consciência, sem segunda barra falsa), pips de arma;
  clique seleciona só aquela, Ctrl+clique tira da seleção; contexto de
  unidade/pub/loja/loja de armas/torre com os botões funcionais de sempre
  (recrutar, comprar arma/munição, sair da loja, selecionar quem está
  dentro, parar). **Menu do pub próprio em janela popup no centro da
  página** (pedido do Diego): esquerdo num pub da sua torcida abre o
  popup sobre o mapa, no visual do HUD (moldura metálica/faixa laranja),
  com botão **×** e **Fechar** (Esc também fecha e volta ao jogo); o jogo
  continua atrás sem pausar (solo e LAN), o HUD inferior segue visível,
  clique fora é capturado pelo popup e nunca vira ordem de movimento, e
  o conteúdo atualiza ao vivo (caixa, renda, disputa; se o pub mudar de
  dono o popup fecha avisando). Pub neutro/inimigo clicado continua só
  com a informação no infobox, sem popup de recrutamento. **Texto
  flutuante sobre o bar capturado** (pedido do Diego): só no hover do
  mouse sobre o bar — no pub da sua torcida, “Clique para abrir” flutua
  acima do prédio com seta animada apontando para a porta; no pub rival
  flutua o nome da torcida dona; pub neutro sem texto e sem hover nada
  aparece. Só desenho — não bloqueia cliques, some com o popup aberto e
  com o depurador/overlay de colisão ligados. Os botões do popup têm DOM
  estável entre snapshots (só textos atualizam), para o clique completar.
  **Dois modelos de layout, sem rolagem nos painéis**: horizontal
  (desktop/paisagem 16:9, ex. 1920×1080/1366×768: botões-pílula à
  esquerda e escudo à direita como no original, e todas as janelas —
  Torcida, História, Briga MP, Opções e Sobre — encaixam na tela sem
  barra de rolagem, com grades compactas e **setinhas ◀ ▶** para
  mapa/camisa/emblema/missão (desenho no centro, sem janela
  flutuante/lista);
  convite P2P simples com Copiar/Colar e código em detalhe opcional,
  sem cobrir o Começar partida, que fica visível sem rolagem; avisos
  curtos e explicação P2P atrás de detalhe) e vertical
  (smartphone 9:16 em pé, ex. 390×844/412×915: menu inicial simplificado
  próprio — título menor, sem subtítulo, 5 funções compactas em grade —
  painel ocupando o resto, **mapas só pelos nomes** nas setinhas,
  sem miniaturas, para não pesar no Android; todas as opções também
  sem rolagem; mapa com a
  maior área, HUD compacto com alvos de toque ≥40px e depurador cabendo
  na largura; **popups do pub e da loja de armas ocupam a tela inteira**
  nesse modelo, sem margem, com **× grande fixo no canto superior
  direito**, fontes maiores e botões ≥52px para leitura/toque no
  smartphone, sem imagem lateral nem corte — no horizontal os popups
  seguem centrais de 620px, inteiros na tela, recrutamento em grade e
  sem a imagem borrada ocupando metade). Troca automática pela proporção da janela ou
  forçada em Opções → Modelo de tela (Automático/Horizontal/Vertical,
  persistido). Painel do pub: **PUB**, dono/neutro/disputado
  (os dados não trazem nome próprio do pub, então nenhum nome é inventado),
  ícone de cerveja, renda real **€300/min** para o dono, estado
  livre/dominado/sendo dominado/sem acesso, % de captura, unidades suas na
  porta, botão **SELECIONAR TODOS** e recrutamento — sem “GOODS: €500”
  inventado. **Pub por dentro**: direito no seu pub (ou Entrar com a
  seleção no popup) manda as unidades entrarem e desaparecerem dentro,
  com lista de quem está dentro (Beer %), sair/selecionar e capacidade
  **12 (palpite declarado** — número não achado nos registros/manual).
  **Rodada de cerveja** pelos dados decifrados do Logix: slider em euros
  padrão €50, passo €50, máx €500 (hipótese), debita do jogador, 1/4 vai
  ao caixa do pub, `SupporterBeer` acumula e cada €100 gera 1 supporter
  (resto guardado); quem está dentro ganha `Beer` por fator da classe ×
  (valor/contidos) × 0,02, teto 1,0, sem curar vida. Resistência do Beer
  não foi decifrada: **palpite rotulado** de até −35% de dano com Beer=1.
  Indicador de embriagado é o emoticon **DRUNK original**
  (`drunkicn0002-0010`, fumacinha amarelo/branco do manual EMOTICONS)
  sobre a unidade com Beer ≥0,25 — não há animação corporal de bêbado
  nos conjuntos U0xx (ações S/W/R/F/P/K/D/H/U/C). Inferior direito: janela de mensagens/chat (**T**) e
  contadores **FRAGS** (inimigos mortos pelo seu time, contados no sim e
  levados no snapshot) e **#UNITS** (hardcore seus vivos) em dígitos
  verdes estilo LED, mais Parar/SFX/**🛠 Depurador**/Voltar ao lobby. Placar dos times
  continua no topo com emblema/camisa/€/hardcore/frags. **Espaço**
  recolhe/mostra a barra inferior (como no manual), sem quebrar
  chat/depurador; no celular o HUD empilha compacto sem overflow e os
  botões continuam tocáveis. A página ocupa a **tela inteira**
  (`100dvh`, sem rolagem): o canvas fica com o espaço acima do HUD e
  redimensiona com a janela (sprites 1:1, backing pelo
  `devicePixelRatio`), então em 1920×1080 o HUD aparece inteiro dentro
  da janela e recolher com Espaço devolve a área ao mapa.
- **Menus menores**: radial e popups (pub e loja de armas) a 75% do
  tamanho anterior, e os botões do radial mais 10% menores
  (119px/43px, ícones 38px), com alvos de toque ≥40px no vertical.
  **Menu radial da loja**: **clique com o botão direito** numa loja
  acessível com seleção sua abre na hora os 3 botões circulares laranja
  originais (`brck.bmp`, `loot.bmp`, `att.bmp` e versões claras), sem
  nenhum texto sobre o mapa, igual ao original — **jogar tijolo**,
  **assaltar €** (no meio) e **quebrar sem assaltar** (punho), com o
  significado em `aria-label`/`title`. Clicar num botão executa;
  clique fora ou **Esc** cancela;
  **Ctrl+botão direito assalta € automaticamente**, sem abrir o menu. Na **loja de armas intacta**, direito simples entra para comprar (nunca assalta sozinho) e **segurar o botão direito** abre o radial para assaltar.
  O **menu de contexto do navegador é suprimido em toda a área do
  jogo** (canvas, radial e ícones com `draggable=false`, popups, HUD,
  minimapa e retratos), sem quebrar o clique direito de ordem.
  No toque, segurar o dedo na loja abre o radial e tocar no botão executa.
  **Canto (chant)**: segurar o botão direito no chão (ou numa unidade
  selecionada) abre radial mínimo só com o botão original de canto
  (`ibtchant.gif` do manual); direito simples continua andando e
  Ctrl+direito corre. Quem canta para no lugar fazendo a animação C —
  a primeira do conjunto de cada tipo (C5 líder/hooligan/raver/biker,
  C3 rat/supporter, C4 bulch), conferida contra a tirinha do líder que
  Diego mandou. Manual: cantar sobe a lealdade do grupo/supporters, e
  a dos supporters só sobe com líder cantando perto — implementado
  (inicial 50, +2/s num raio de 260px, teto 100; taxa/raio/inicial são
  palpites declarados, sem deserção ainda). Sem som de canto nos SFX
  pontuais (só loops de crowd, excluídos). Mover/atacar cancela. Assaltar é o comportamento de
  sempre (quebrar, entrar, desaparecer dentro, saquear, sair ao esgotar).
  Punho ataca/quebra a loja **sem entrar nem pegar o dinheiro**; a loja
  quebrada continua com o saque disponível para assaltar depois. **Pedra
  na mão** (regra de Diego): só apedreja quem coletou a pedra na
  pilha/torre de tijolos — **1 pedra por boneco**, jogou acabou e volta à
  pilha para pegar outra (na torre recarrega na própria pilha, como torre
  de defesa, com a **área de limite visível** ao redor da pilha). Quem
  carrega pedra mostra o **símbolozinho original sobre a cabeça**; sem
  pedra o botão do radial fica desabilitado e esmaecido (motivo só no
  `title`). Com pedra dá para apedrejar prédio (radial) e inimigo (ordem
  de ataque à distância), consumindo a pedra, com projétil e som `brick`
  originais. Comandos validados no
  anfitrião; clientes veem o mesmo estado; a CPU continua assaltando.
- **Mapas** (todos os de `game/MPlevel`): MultiMayhem 3000×1440, Small Brawl
  2320×1080, River Crossings 3200×1960, Violent Forces 2560×1800,
  Island Hopping 3200×1600, Mixing up 3200×1600, OperationMarket 2320×1160.
- **Spawn** nos pontos originais de cada mapa (slots Player1–4 do arquivo
  `Level`); cada líder começa agrupado com um de cada hardcore:
  Leader, Rat, Raver, Hooligan, Biker, Bulch (6 por líder).
- **Colisão do mapa**: prédios, muros, grades, containers, carros, árvores
  e o rio bloqueiam — os bonecos dão a volta pelo A*, e as pontes
  continuam atravessáveis. A máscara vem do `HLKnowledgeMap` original
  completo: terreno andável (byte2 ∈ {0,1,2,64}) **e** dentro de um setor
  de navegação (byte3 ≠ 255) **e** sem ocupante/pegada de objeto na célula
  (byte0|byte1<<8 = 0). Só o terreno deixava 92–99% do mapa andável; com a
  fórmula completa são 57–83% por mapa. Por cima dela, a **pegada/base de
  todo edifício** (paralelogramo atrás da fachada, profundidade 40px —
  ajuste nosso declarado) também bloqueia: nenhum sprite de
  prédio/loja/casa é atravessável, nem pela base cinza. Auditoria de
  terreno nos 7 mapas: o losango **cinza-esverdeado** onde vão os sprites
  é o byte2 com bit 32 e o **rio** é o byte2=3 — zero células andáveis
  dos dois; ponte/passagem é byte2=64 e continua andável. Spawns e portas
  acessíveis ficam fora da pegada, no componente principal das rotas. Clicar dentro de prédio/rio manda
  para a célula andável mais próxima, sem atravessar parede. Tecla **C**
  alterna o overlay de conferência (vermelho translúcido = bloqueado;
  rosa = loja/pub sem acesso), desligado por padrão.
- **Depurador pelo botão 🛠 Depurador no HUD, F2 ou Ctrl+Shift+D**
  (botão visível junto de Parar/SFX/Voltar ao lobby, com estado
  ativo/inativo, para editar o mapa jogando; atalhos com `preventDefault`
  funcionam mesmo se a opção de abrir ao entrar estiver desligada;
  `~` continua selecionando todos). Como o do single-player,
  adaptado: paleta ao lado do
  canvas — ⌂ Início, ⛔ **Colisões (linha)**, 🟩 **Liberar (linha)**,
  🧽 Apagar linhas, camadas 🏪 Lojas / 🍺 Bares / 🧱 Tijolos / 🔫 Armas, largura
  1/2/3 células, Desfazer (Ctrl+Z), Limpar linhas do mapa e
  Exportar/Importar JSON. A ferramenta de colisão desenha uma **linha**
  (clique esquerdo marca pontos, Enter/clique duplo termina, Esc cancela,
  direito tira o último ponto): **a linha define onde ficam os quadrados
  vermelhos** — as células 20×10 atravessadas pelos segmentos, com prévia
  ao vivo. Liberar faz o inverso (apaga quadrados vermelhos, inclusive da
  máscara original, para corrigir onde ela errou); Apagar linhas apaga a
  linha inteira clicando nela. Máscara final = original + linhas `block`
  − linhas `free`, aplicadas na ordem. Vale na hora (A*/LOS/snap
  recalculam, quem ficou dentro de quadrado novo é empurrado para a
  célula livre mais próxima, caminhos replanejam). O painel avisa se as
  linhas desconectarem algum spawn ou porta de pub acessível, sem impedir
  a edição. **Só o anfitrião edita**: aplica na simulação autoritativa e
  transmite aos clientes (mensagem `debugLines`; as linhas também vão no
  `start`); cliente abre o depurador só para ver, com as ferramentas
  desabilitadas. Linhas ficam salvas por mapa no aparelho do anfitrião
  (`localStorage`, chave `hooligans_mp_debug_lines_v1`, formato
  `{version:1, maps:{mp1:[{id,mode,width,points:[[x,y],...]}]}}`, o mesmo
  do exportar/importar) e voltam ao começar outra partida no mesmo mapa,
  inclusive depois de voltar ao lobby. Solo pausa com o depurador aberto;
  em partida em rede a simulação continua enquanto o anfitrião edita. Linhas vindas do
  peer/importação são validadas (modo, limites de linhas/pontos/coordenadas)
  antes de aplicar/renderizar.
- **Camisas**: as 24 `mnshirt00..23.bmp` originais (6 cores × 4 layouts)
  recolorem o torso dos sprites em runtime, amostrando o padrão da própria
  imagem da camisa e preservando sombreamento, pele, cabelo e calça
  (máscara por tipo em `recolor.js`; conferência em `data/recolor_check.png`).
  Placar no topo na cor da camisa, com hardcore vivos, como no manual.
  O atlas vai embutido em `data/sprites.js` (data URI): em `file://`,
  ler pixels de imagem local para recolorir lançava SecurityError
  (canvas tainted) e abortava o desenho, deixando prédios como pegada
  preta; a recolorização também é blindada com fallback ao sprite
  original, nunca derrubando o render.
- **Emblemas**: os 22 `team00..21.bmp` originais, escolhidos no perfil e
  sincronizados na sala como a camisa. Aparecem na lista de jogadores, no
  placar (ao lado da camisa), na frente do pub dominado (substituindo a
  antiga marcação elíptica colorida no chão), sobre a loja sendo saqueada
  e na tela de vitória. Durante a captura de um pub neutro, o emblema do
  time que está dominando aparece semitransparente na frente e ganha
  opacidade com o progresso. Conferência em `data/emblems_check.png`.
- **SFX sem música**: só efeitos pontuais originais (130 sons gerados de
  `Hooligans.x13`/`resource.x13`): vozes `hsNN` de selecionar/mover/lutar/
  entrar/saquear/morrer por tipo de unidade, efeitos `uNNN` de golpe/morte,
  vidro/alarme de loja, sino de pub/recrutamento/compra, tiro
  (`shotgun`), arremesso (`molotov`/`bomb`), explosão (`explode`), clique
  de UI e chat.
  **Nada** de `audioloop`, `fightloop`, `stadium`, `crowd` contínuo nem
  trilhas de vitória/derrota — nem no lobby, nem no fim da partida.
  O som desbloqueia no primeiro clique/tecla; botão **🔊/🔇 SFX** (em
  Opções e no jogo) e tecla **M** ligam/desligam, e o **volume dos SFX** é
  ajustável em Opções — mudo e volume persistem no navegador. Sons do mundo são
  posicionais (volume/pan pela câmera) com limite para não estourar em
  briga grande; eventos do anfitrião tocam também nos clientes, e a voz de
  selecionar/mover toca só para quem deu a ordem.
- **Velocidade**: movimento de todas as unidades (jogadores, CPU,
  supporters e polícia) a **0,5×** do anterior (`MOVE_SPEED_MULT=0.5` em
  `sim.js`); correr mantém o multiplicador relativo. Câmera, combate e
  captura não mudaram.
- **Pubs**: ficar na porta sem contestação domina o pub; rende **300/min**
  ao dono (manual) e recruta (supporter e hardcore) com dinheiro, clicando
  no pub. Pub com fachada sobreposta/sem piso plano à frente é só cenário
  (**sem acesso**): não domina nem recruta. É 1 dos 38 (Mixing up); os
  outros 37 são acessíveis.
- **Prédios, casas e lojas saqueáveis** (regra de Diego): todo sprite de
  edifício no mapa — loja comercial, casa, prédio genérico, delegacia,
  bordel, loja de dope e hotel — é saqueável com o radial
  pedra/€/punho, respeitando o acesso pela fachada. Armour pelos
  registros/manual (comercial 0,6; residencial 0,5; dope 0,9; demais
  0,5 padrão declarado) e **caixa dinâmico** (0.6: nasce €1, enche
  com inocentes, saque integral; loot fixo aposentado). Acessíveis: MultiMayhem
  26/50, Small Brawl 13/30, River Crossings 30/43, Violent Forces 35/42,
  Island Hopping 6/6, Mixing up 73/74, OperationMarket 31/45
  (**214/290** prédios genéricos, além das lojas comerciais). Pub e loja
  de armas mantêm a função especial. CPU pobre só saqueia loja comercial
  e polícia não quebra prédio genérico.
- **Lojas** (`Shop*`) — só é furtável a loja com a **face para um piso
  plano**: fachada baixa livre de gráfico sobreposto (muro em ruína, outra
  loja/pub/prédio, grade, container) com piso andável logo à frente.
  Loja com gráfico sobreposto é só cenário (**sem acesso**): não é
  clicável/saqueável, sem indicador de saque, a CPU ignora e ordem direta
  é recusada com aviso. Acessíveis por mapa: MultiMayhem 29/39, Small
  Brawl 9/10, River Crossings 59/64, Violent Forces 32/33, Island Hopping
  100/100, Mixing up 48/48, OperationMarket 51/53 (**328/347** no total;
  as 19 sem acesso incluem as atrás do muro do rio no MultiMayhem, atrás
  de outra loja/pub e fachadas fora da borda do mapa). Árvore/lampião/
  poste/banco na frente não tiram o acesso. **Saque dentro da loja**:
  botão direito quebra a
  vitrine do lado de fora; assim que quebra, as unidades com ordem de saque
  **entram pela porta e desaparecem do mapa**, saqueando lá dentro até o
  caixa acabar (saque integral do caixa dinâmico, 0.6). Ao esgotar,
  saem automaticamente pela porta. A loja mostra o emblema/cor do time
  saqueando, quantos estão dentro, quanto resta e uma barra de progresso.
  Quem está dentro não aparece no mapa/minimapa, não pode ser atacado nem
  pela polícia, não captura pub, mas **conta como vivo** para o Last Man
  Standing. O dono clica na loja para ver o estado e usar **Sair da loja**
  ou **Selecionar quem está dentro**; ordem de mover/parar também faz sair
  antes de esgotar (`~`/grupo selecionam incluindo quem está dentro).
  Loja ocupada por outro time não mistura: ordem nova é recusada com aviso,
  e quem já tinha ordem antiga espera fora até liberar. A CPU entra, saqueia,
  sai ao esgotar e não fica presa (inclusive quando assume um time que caiu).
- **Loja de armas** (`HLTWeaponShop`, marcador 🔫 na porta): são as 27 do
  arquivo — MultiMayhem 4, Small Brawl 1, River Crossings 5, Violent
  Forces 5, Island Hopping 4, Mixing up 4, OperationMarket 4. Vale o mesmo
  critério de fachada das lojas/pubs: **26 acessíveis**; 1 carro de armas
  em OperationMarket tem a fachada sobreposta e é só cenário (ordem
  recusada com aviso). Botão direito com unidades selecionadas manda
  entrar: elas vão à porta e **desaparecem dentro do estabelecimento**,
  como no bar/loja saqueada (não renderizam, não são alvo, não capturam
  pub, contam como vivas). É serviço **neutro, sem dono**: vários times
  podem estar dentro ao mesmo tempo, e o painel só mostra as suas.
  Clique esquerdo na loja abre o painel: cada unidade sua lá dentro com
  tipo, arma/nível atual e botão **Comprar** do próximo nível (nome em
  português, dano e preço), **Comprar munição** para líder/hooligan,
  **Sair da loja** e **Selecionar quem está dentro**; mover/`X` também faz
  sair, `~`/grupo incluem quem está dentro. Compra é autoritativa no
  anfitrião (unidade sua, dentro daquela loja, nível < 3, dinheiro
  suficiente; sem dinheiro/nível máximo recusa com aviso). Armas dos
  registros do jogo (manual `unitsHC.html` + `HLWeapon` no Logix.dll),
  3 níveis, dano de **saúde** (o MP não modela consciência) e preço por
  nível: Líder **Pistola** 100/170/400 (€700/1000/1500, à distância, usa
  munição), Rat **Faca** 10/15/20 (€25/50/100), Raver **Cassetete**
  10/15/20 (€25/50/100), Hooligan **Explosivos** 60/100/150
  (€250/750/1500, arremesso em área, usa explosivos), Biker **Corrente**
  15/25/30 (€50/100/150), Bulch **Clava** 20/30/42 (€50/100/150).
  Supporter/polícia não compram (manual sem compra; preço 0 nos registros).
  Corpo a corpo com arma usa o dano da arma no nível (com defesa) em vez
  do ataque base; nível aparece em pips dourados sobre a unidade e na
  info da seleção. Líder com pistola atira à distância (projétil rápido,
  som `shotgun`, consome munição, respeita linha de visão — não atira
  através de prédio); hooligan arremessa explosivo em arco (som
  `molotov`/`bomb`, explosão `explode` em área no raio do nível, consome
  explosivo). Sem munição/explosivo, os dois voltam ao corpo a corpo base.
  Munição custa **€666** (`AmmoCost()` do Logix). A CPU, com pub dominado
  e caixa sobrando, manda até 2 unidades sem arma (as mais baratas)
  comprar o nível 1 e sair — ninguém fica preso dentro.
- **Torre de tijolos (Brickturret)**: os entulhos/pilhas de tijolos do mapa
  (`BrickB701-bricks20..27`) são posição de torre. Botão direito numa pilha
  ou no chão dentro da área mostra **apenas o botão do tijolo** (desenho
  original, sem texto, mesmo tamanho do radial da loja; sem seleção ele
  aparece desabilitado/esmaecido; Esc/clique fora cancela; toque longo no
  mobile faz o mesmo). Clicar no botão manda as unidades selecionadas para
  slots ao redor dela (anel externo se forem muitas); ao chegar, ficam
  **paradas**,
  sem perseguir por aggro nem sair para brigar corpo a corpo, arremessando
  tijolos em arco no rival mais próximo dentro do alcance (projétil visível,
  voz/som de tijolo, dano com defesa). Ordem manual de atacar alvo fora do
  alcance só foca: não sai da torre. Botão direito fora da área (mover,
  dominar pub, saquear loja) sai da torre e executa a ordem; `X` sai da
  postura ficando no lugar. Pilha ocupada por um time **não mistura**:
  ordem de outro time é recusada com aviso (ataque os ocupantes ou escolha
  outra pilha). Polícia neutra nunca é alvo automático da torre — só por
  ordem manual explícita. Em torre não captura pub. A CPU deixa 2 defensores
  numa pilha perto de pub que domina e, se só restarem defensores sem alvo
  ao alcance, sai para lutar (não fica presa). Contagens originais por mapa:
  MultiMayhem 9, **Small Brawl 0 (nenhuma torre lá, como no arquivo)**,
  River Crossings 13, Violent Forces 16 (2 totalmente fora do mapa, não
  jogáveis — restam 14), Island Hopping 12, Mixing up 4, OperationMarket 4
  (58 no total, 56 jogáveis). Área da pilha aparece ao passar o mouse/ocupada
  e unidades em torre têm marcador 🧱.
- **Voltar ao lobby**: botão no overlay de fim de partida **e** na barra
  inferior durante a partida, sem reload, caindo no painel **Briga MP** do
  menu. Solo/anfitrião encerra a partida e
  volta todos à mesma sala preservando perfil/camisa/emblema/mapa/config e
  jogadores/CPU, sem fechar os peers; prontos resetam (anfitrião/CPU prontos,
  clientes marcam pronto de novo) e dá para começar outra partida. Cliente
  que volta sozinho sai da partida, avisa o anfitrião (a CPU assume o time
  se a partida continua), fecha o peer e fica no lobby em modo cliente pronto
  para colar um convite novo; se o anfitrião já tiver voltado todos à sala,
  o cliente só volta localmente, sem sair da sala.
- **Polícia neutra** (opcional, padrão ligada): guarda o spawn original da
  polícia e reage a brigas perto dela; não conta para a vitória.
- **CPU** simples para teste solo/preencher sala: vai ao pub, recruta,
  compra arma nível 1 para até 2 unidades quando sobra caixa, ataca
  inimigo próximo. Não é inteligente, mas não fica parada nem presa
  dentro de loja.
- **Loja de armas com popup e dono armado**: esquerdo abre popup central
  igual ao do pub (unidades suas dentro, arma/nível/munição de cada
  hooligan, Comprar próximo nível, munição €666, Sair, ×/Fechar/Esc,
  botões estáveis entre snapshots; hover mostra “Clique para abrir”).
  Direito na loja intacta manda entrar para comprar; a loja pode ser
  quebrada/saqueada como loja comum (radial tijolo/assaltar/quebrar,
  hooligans desaparecendo dentro, upgrade grátis ao entrar saqueando),
  mas ao primeiro dano o dono de camiseta vermelha aparece defendendo
  com espingarda, o serviço fecha e quem estava comprando é expulso.
  Derrubando o dono, o saque libera.
- **Proteção da IA**: NPC/CPU/polícia/dono atacado revida contra o
  agressor e aliados do mesmo time próximos vão proteger o colega.
- **Vitória**: último time com hardcore vivo (supporters não contam).
- **Controles RTS por mouse**: esquerdo seleciona (clique/arrastar, duplo
  clique = todos, `~` = todos, `1–3` = grupo do líder), direito rápido
  move/ataca/domina/assalta loja/compra arma na loja 🔫/torre no entulho,
  **direito numa loja abre o radial** (tijolo/assaltar €/punho),
  **Ctrl+direito numa loja assalta direto** (fora dela, corre), câmera por bordas/WASD/setas/minimapa,
  `X` parar/sair da loja (saque ou armas)/sair da torre,
  `C` overlay de colisão, botão 🛠 Depurador/`F2`/`Ctrl+Shift+D` depurador (linha de
  colisão), `Espaço` recolhe/mostra o HUD, `T` chat, `M` SFX. Direito
  fora da área sai da torre. Menu de contexto do navegador suprimido
  em toda a área do jogo.
  Sprites 1:1, objetos altos ordenados por Y acima do mapa.

## O que é dado original × palpite/adaptação

**Original** (lido dos arquivos/manual): os 7 mapas (tiles, objetos pela
tabela de recursos do Logix, máscara de colisão do KnowledgeMap completa
— terreno + setor + ocupante/pegada, decifrada em `reverse/LOGIX.md` §2 —
pubs e lojas nas posições do jogo, estados gráficos das lojas), spawns e ordem dos
slots (neutros, Player1, Player2, Police, Player3, Player4, vazios — lidos
por posição, o que corrige os nomes lixo `XIII…` de MP4/6/7 sem tocar no
parser do v3), 2–4 jogadores, camisa/layout escolhível, 6 hardcore por
líder, pub a 300/min, Last Man Standing e placar na cor da camisa, stats
das unidades (vida 100; ataque/defesa/preço de recrutamento decifrados no
Logix.dll em 17 dez 2026: Leader 8/20/€100, Rat 2.5/0/€200, Raver 5/5/€250,
Hooligan 6/10/€300, Biker 7/15/€350, Bulch 10/25/€500, Supporter 3/0/€100,
Polícia 5/30; velocidade dos 6 hardcore do manual: 2.4/4/3/2.4/2/2),
pilhas de tijolos `BrickB701-bricks20..27` nas posições/contagens do arquivo
(manual: “Throw bricks: only available when near a pile of bricks” e
“Brickturret: defend the area… Available when clicking on a pile of bricks”;
binário: `HBTaskTurret`/`HBCommandTurretGroup`), sprites, as 24 camisas,
os 22 emblemas, os assets de menu (`mnback1024.bmp`, formas `mnbt*c.bmp`,
máscaras `.a13` de botão/painel, `mntmp.bmp`, `mncredits.bmp` — com os
rótulos traduzidos para Torcida/História/Briga MP/Opções/Sobre), as lojas
de armas `HLTWeaponShop` nas
posições/contagens do arquivo (27; algumas são carros/containers nos
dados, como no original), a arma de cada tipo com 3 níveis, dano de saúde
e preço por nível (manual `unitsHC.html` + `HLWeapon` no Logix.dll:
pistola do líder e explosivos do hooligan usam munição, alcance 15 e raio
3/4/5 nos registros) e a munição a €666 (`AmmoCost()`), e os SFX pontuais
(vozes/efeitos originais, incl. `shotgun`/`explode`/`bomb`/`molotov`; a
exclusão de música/loops é pedido do Diego), o HUD do manual
(líderes no canto superior esquerdo, dinheiro acima do minimapa com
retângulo branco, infobox inferior central recolhível com Espaço,
mensagens/chat inferior direito, FRAGS = inimigos mortos, #UNITS =
hardcore seus vivos), os retratos `ifup01/02/03/05/07/09/10/12.bmp` e os
ícones circulares de comando `brck/loot/att.bmp` (+ versões claras) do
radial (no original, segurar o direito e soltar sobre o ícone; aqui, a
pedido do Diego, clique direito abre e clicar executa, Ctrl+direito
assalta direto; Throw bricks só perto de pilha) e o dano de saúde do
tijolo na loja (**18**, registro Brick do `HLWeapon`). Loja de armas no
manual (`interfaceBUILDINGS.html`): dono **Gunsalesman**, defesa
**Shotgun**, armour **0.9**; dicas do manual: entrar e quebrar uma
weaponshop dá upgrade de arma grátis e há muito dinheiro nela. Nenhum
tipo U0xx isolado é o dono de camiseta vermelha (conferido nas folhas
U000–U014); o dono usa o corpo original U000 (supporter/innocent) com a
camisa vermelha original `mnshirt00` recolorindo o torso — escolha
declarada, não tipo exato confirmado. Dano do tiro do dono: **100**
(Gun nível 1 dos registros).

**Palpite/adaptação nossa** (não é dado do original): escala de velocidade
em px/s (com o 0,5× pedido) e multiplicador de corrida, intervalo dos
golpes (0,9 s; o dano em si é fixo por tipo, do Logix.dll), reação
automática a inimigo perto, tempo/raio de captura do pub (5 s), intervalo
de 5 s entre recrutas no mesmo pub, vida/total das lojas e ritmo do saque
dentro (20/s por saqueador; no original o dinheiro do prédio enche com o
tempo) com a regra de ocupação exclusiva, contagem/comportamento e
velocidade da polícia (6 policiais), velocidade do supporter, consciência
não modelada (só saúde, ao contrário do single-player),
inteligência da CPU (incl. deixar 2 defensores em torre), torre de tijolos:
raio da área (56 px iso), alcance (190 px), cooldown (1,1 s), dano (5, como a
pedra da v3), tempo de voo (0,45 s), slots/anel externo, regra de ocupação
exclusiva com recusa, polícia só por ordem manual, não capturar pub em torre
e segurar posição 2,5 s após `X`; acesso de loja/pub: o critério é do
Diego (face para piso plano; gráfico sobreposto = sem acesso), mas a
medição é nossa — segmento contínuo de fachada baixa com ≤35% de cobertura
por gráfico bloqueador na frente e piso andável a +8/+18 px, limiar de
32 px (distribuição bimodal nos dados: comuns ≥36 px, sem acesso ≤28 px,
auditado com overlay nos 7 mapas); linha de visão de aggro/torre/polícia
tolera obstáculo fino (pilha/lampião/grade, ≤~18 px bloqueados) e é
barrada por prédio/muro/container; depurador F2 e suas linhas de colisão
(ferramenta nossa de correção da máscara — a máscara base continua sendo a
do arquivo original; rasterização por amostragem dos segmentos a cada
2 px, pincel de 1/2/3 células); voltar ao lobby (fluxo nosso, sem reload),
loja de armas: quantidade de munição (arma à distância comprada/upgrade
vem carregada até o teto — líder 12, hooligan 6 — e a compra de €666 repõe
até o teto; quantidade por compra e munição inicial não foram decifradas),
conversão do alcance 15 original para 210 px iso (×14) e do raio 3/4/5
para 45/60/75 px iso (×15), cooldowns de tiro (1,6 s) e arremesso
explosivo (2,2 s), velocidade do projétil, **fogo amigo desligado** (a
explosão atinge rivais e polícia no raio, nunca o próprio time — regra
nossa declarada), ocupação neutra compartilhada da loja, marcador 🔫/pips
de nível e a viagem de compra da CPU (pub dominado, caixa ≥ €500 com
reserva de €300, loja a até 950 px iso do pub, até 2 compradores);
HUD desenhado em CSS inspirado nos prints (molduras/faixas/LED são
desenho nosso; retratos e ícones são os arquivos originais recortados),
nome do pub não inventado (dados só trazem nome técnico), FRAGS contando
também polícia morta pelo jogador, radial: 500 ms no toque, posições
dos botões; loja de armas saqueável com **vida de prédio confirmada**
(Hp original 1.0 = 100, dano 0.1/golpe × (1-armour): weaponshop
armour 0.9 do manual → ~100 golpes; loja comercial armour 0.6 → 25;
barra de vida sobre a loja atacada) e caixa que no original nasce em
€1 e enche com compras de inocentes (€10–55, sem teto achado) — sem
inocentes comprando (0.6), saque integral; cooldown do dono
2,4 s, serviço fecha e compradores são
expulsos ao primeiro dano, upgrade grátis uma vez por unidade/loja ao
entrar saqueando; proteção da IA (NPC/CPU/polícia/dono atacado revida e
aliados do mesmo time num raio de 260 px iso protegem, reação em
0,25 s; jogador humano nunca é controlado, torre só foca, quem está
dentro não reage, ordens de saque/compra/torre não são sequestradas) —
raio/tempo são palpite, sem dado do original; área de “perto da pilha” (48 px
iso), alcance/cooldown/voo do tijolo na loja reusando os palpites da
torre (190 px, 1,1 s, 0,45 s) e slots de arremesso ao redor da pilha;
rede Internet: servidores STUN escolhidos, timeout de coleta ICE de 8 s
e gerar o código mesmo sem srflx (com aviso) são decisões nossas;
mapeamento/throttle/volume dos SFX por evento,
recolorização por máscara+amostragem (o original trocava a textura; aqui o
padrão é aproximado no torso), água pintada sob tiles transparentes (cor
aproximada, como no v3) e a sinalização manual por código (o original
procurava servidores na LAN automaticamente).

## Limitações conhecidas

- Modos do manual: Last Man Standing, Strategic Battle, Hold The
  Cup e Drink It! (0.2/0.7).
- **História**: as 11 fases jogáveis solo contra CPU; inocentes,
  motoristas, banco, taça e ônibus/trem completos não modelados —
  objetivos adaptados estão declarados no briefing de cada fase.
- Só o veículo bronze (`Vehicle022-manta`) é transporte pilotável
  (Diego, 19 dez 2026): direito coloca a seleção dentro (cabem 5,
  palpite), esquerdo seleciona o carro, direito no chão dirige, E
  desembarca. Os outros modelos `HLTCar` são cenário com colisão. Container verde e ônibus são só da fase 1 (Diego): só o bulch
  empurra o container (direito nele, depois direito no destino) e o
  bulch rival empurra contra você.
- Dope/bordel/break-in (0.4), consciência/stamina (0.3) e
  prisão/van/riot (0.5) implementados. Canto sem som dedicado e
  lealdade sem deserção (taxa palpite). Som é só SFX pontual,
  sem música de fundo (pedido do Diego).
- A colisão é por célula da grade lógica (20×10 px): cantos de sprite
  podem ficar visualmente sobrepostos à unidade por poucos px, e objetos
  pequenos com pegada (lampião, árvore, banco) bloqueiam a célula deles —
  o boneco contorna. Não há colisão entre unidades.
- Em **Violent Forces**, 2 pubs e 5 lojas do arquivo estão com o sprite
  totalmente fora do mapa (a leste); foram excluídos dos jogáveis e estão
  registrados em `data/manifest.json` (`excluded_playable`). Restam 4 pubs
  e 33 lojas nesse mapa (32 acessíveis; 1 com a fachada fora da borda).
  O mesmo vale para 2 das 16 pilhas de
  tijolos de Violent Forces (`playable: false` em `maps.js`/manifest):
  restam 14 torres jogáveis lá.
- Objetos animados do cenário aparecem num quadro fixo (como no v3).
- Sem reconexão nem migração de anfitrião; sem descoberta automática de
  partidas (código manual); internet direta sem TURN (NAT fechado/CGNAT
  pode impedir). Teste em aparelhos reais e entre redes diferentes ainda
  **não** foi feito — a verificação abaixo é headless/mock.

## Build e testes (reprodutível a partir de `../game`)

Requer pillow e numpy. Reaproveita as ferramentas verificadas do v3
(`../engine_v3/tools`) e, se existir, os sprites já extraídos em
`../engine_v3/work/hdata` (senão extrai de `resource.x13`).

```
python3 build/build_mp.py     # gera data/ (7 mapas, atlas, camisas, emblemas, SFX, menu, HUD) ~24 s
python3 build/verify_mp.py    # confere dados gerados × cópia original (colisão, acesso, sem música, assets do menu/HUD) (203)
node test/test_mp.mjs         # simulação + colisão/acesso + saque dentro + radial punho/tijolo/frags + loja de armas + torre + lobby + depurador/linhas + protocolo + LAN/Internet STUN mock + SFX/volume (369)
node test/test_app.mjs        # menu 5 funções + HUD/radial direito/contextmenu suprimido/Espaço/botão Depurador/Ctrl+Shift+D + seletor LAN/Internet + partida solo/loja de armas/voltar ao lobby/torre/overlay C/depurador/prédios em file:// headless (198)
```

Estrutura: `index.html` + `style.css` (lobby/jogo), `app.js` (interface e
render), `sim.js` (simulação autoritativa, sem DOM), `net.js` (protocolo,
sessões host/cliente e WebRTC), `audio.js` (SFX pontuais, sem música),
`recolor.js` (máscara das camisas), `build/` (gerador e verificador),
`test/`, `data/` (gerado: `maps.js`, `maps/mpN.jpg` fundos,
`maps/mpN_prev.jpg` prévias, minimapas originais, `sprites.js/png`,
`shirts.js`, `emblems.js`, `emblems_check.png`, `sounds.js`,
`menu/` com fundo/título/escudo/botões/painéis do menu,
`hud/` com retratos `ifup*`, ícones radiais `brck/loot/att` e
`hud-check.png`, `recolor_check.png`, `manifest.json`).
