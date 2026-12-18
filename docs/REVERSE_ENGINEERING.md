# Notas de engenharia reversa

Resumo do que foi decifrado dos arquivos do jogo original para esta
recriação. São notas nossas, sem nenhum asset: nenhum dado do jogo é
distribuído neste repositório, e tudo abaixo só é usado para ler a cópia
original do próprio usuário no build local.

## Formatos

- `.x13` é um contêiner “PACK” com diretório de arquivos nomeados
  (`tools/x13.py`). Os mapas multiplayer trazem, entre outros, `Level`
  (título, tint e slots de jogadores/polícia), `Logix` (objetos do mapa) e o
  mapa de conhecimento de navegação.
- A tabela de recursos dentro do próprio `Logix` resolve o nome de cada
  objeto/sprite do mapa, sem hipótese de hash (`tools/hgt.py`,
  `tools/levelparse.py`).
- Sprites de unidades/objetos vêm dos `.g13` de `resource.x13`
  (`tools/g13.py`); máscaras alfa de menu vêm dos `.a13` (`tools/a13.py`).

## Navegação e colisão

A máscara andável do mapa de conhecimento combina três campos por célula:
terreno andável, setor de navegação válido e ausência de ocupante/pegada de
objeto. Só o terreno deixava quase o mapa inteiro andável (atravessava
prédios e rio); a fórmula completa bloqueia interiores, muros, grades,
containers e água, mantendo ruas, calçadas e pontes, num único componente
conexo por mapa.

Lojas e pubs só são utilizáveis quando têm um segmento de fachada livre
voltado para piso plano; fachada coberta por gráfico na frente significa sem
acesso (vira cenário). O limiar exato desse critério é ajuste nosso,
declarado no código.

## Unidades, armas e preços

Vida é 100 para todos os tipos. Dano base, defesa e preço de recrutamento
por tipo, e as armas em 3 níveis de cada hardcore (dano e preço por nível,
munição a €666), foram lidos dos registros de armas da lógica do jogo e
conferem com o manual original. A simulação multiplayer modela só saúde;
a coluna de consciência do dano ainda não entrou.

## Confirmado × palpite

Separar dado do original de ajuste nosso é regra do projeto. Exemplos de
palpite declarado no código: velocidade/escala das unidades, tempos de
captura/saque/golpe, munição inicial e teto das armas, conversão de alcance
e raio de explosão para pixels, limiar de fachada acessível e comportamento
da CPU/polícia. Quando um valor é decifrado dos arquivos, o comentário no
código diz a origem.
