# 🐾 PataCerta — Recomendador Inteligente de Cães

Sistema inteligente que recomenda a raça de cão mais compatível com o perfil e a rotina do usuário, para adoção ou compra. A IA usa o banco de raças do American Kennel Club (AKC), com 187 raças e 14 traços de comportamento, e é **treinada do zero** (sem pesos pré-treinados) a cada abertura da página: uma rede neural prevê a compatibilidade, e um k-means agrupa as raças só a partir dos dados.

Projeto da disciplina de Inteligência Artificial — protótipo da 1ª entrega (interface + módulo de inteligência).

## Equipe

- Bruno Diniz
- Mozart Mendes

## Como executar

1. Baixe ou clone a pasta inteira (o HTML carrega os scripts de `dados/` e `ia/` por caminho relativo).
2. Abra o arquivo `index.html` no navegador (Chrome, Edge ou Firefox).
3. O painel "🧠 Módulo de IA" mostra o treino (cerca de 10 a 15 s) e, ao terminar, as métricas, os baselines e os grupos do k-means. Dá para ir respondendo enquanto isso.
4. Responda às 8 perguntas e clique em **Descobrir minha raça ideal**. Marque "Incluir raças pouco comuns no Brasil" para considerar as 187 raças do banco.

É preciso estar online na primeira abertura: o Tailwind CSS e a fonte Nunito vêm de CDN. A IA em si não precisa de internet nem de servidor.

Para regenerar a base de raças (opcional, requer Node 14+): `node dados/preparar_dataset.js`

## Arquitetura

O sistema tem três módulos, separados por responsabilidade:

| Módulo | Arquivo | O que faz |
|---|---|---|
| Interface com o usuário | `index.html` | Formulário, tela de processamento e card de resultado |
| IA | `ia/modelo.js` | Treina a rede neural e o k-means sobre o banco, avalia e recomenda |
| Resposta | card de resultado no HTML | Raça, % de compatibilidade, justificativa com as notas do AKC, grupo do k-means, ranking e busca de adoção/criadores |

A interface só conhece `PataIA.recomendar(perfil, opcoes)`. Esse é o contrato com o módulo de IA, e o mesmo código roda no Node, o que permite expô-lo via API sem alterar o modelo.

```
PataCerta/
├── index.html
├── ia/modelo.js                 # Módulo de IA (window.PataIA)
├── dados/
│   ├── racas.js                 # Banco unificado: 187 raças, notas originais do AKC (gerado)
│   ├── preparar_dataset.js      # Cruza os dois CSVs do AKC e gera racas.js
│   └── fontes/                  # CSVs de origem + catálogo das 45 raças comuns no Brasil (nomes PT-BR, ilustrações, textos)
│   ├── relatos/                 # relatos.csv (anotação da equipe) + GUIA_ANOTACAO.md
│   ├── relatos.js               # gerado a partir de relatos.csv
│   └── preparar_relatos.js      # valida a planilha e gera relatos.js
├── PROJETO.md                   # Documentação detalhada e próximos passos
└── README.md
```

## Como a IA funciona

### 1. Banco de dados
O script `dados/preparar_dataset.js` cruza automaticamente os dois datasets do AKC pelo nome da raça e gera um banco com **187 raças**, cada uma com **14 notas originais de 1 a 5** (energia, brincadeira, estímulo mental, adaptabilidade, crianças, outros cães, estranhos, guarda, treinabilidade, latido, queda de pelo, escovação, baba, afeto) mais peso e altura. As notas não passam por nenhuma conversão para faixas. 45 raças comuns no Brasil ficam marcadas e são as recomendadas por padrão.

### 2. Rede neural de compatibilidade
- **Tarefa:** dado um perfil de tutor e uma raça, prever a compatibilidade (0 a 1). Para recomendar, a rede pontua as raças e ordena.
- **Entradas (23):** as 8 respostas do usuário + os **14 traços brutos do AKC e o peso** da raça. A rede não recebe nenhuma variável derivada por nós: precisa aprender sozinha quais traços importam para cada pergunta.
- **Modelo:** MLP 23 → 24 → 12 → 1 (tanh nas camadas ocultas, sigmoide na saída), 889 parâmetros, escrita em JavaScript puro, com backpropagation, otimizador Adam e taxa de aprendizado decrescente.
- **Dados de treino:** 500 perfis sintéticos de tutores (semente fixa), cada um cruzado com 40 raças sorteadas do banco: 20.000 pares. A validação usa 150 perfis que a rede nunca viu.
- **Rótulos:** uma função de "especialista" aplica regras de domínio às notas do AKC (com ruído) para dar a nota de cada par. As escalas das respostas foram calibradas pelos quantis do próprio banco. A rede não vê as regras, só os pares.
- **Explicação:** os pontos positivos e de atenção do card citam as notas do AKC da raça recomendada (ex.: "Queda de pelo 1/5 no AKC").

### 3. k-means (aprendizado não supervisionado)
Agrupa as 187 raças pelos traços do AKC padronizados, **sem nenhum rótulo nosso**. O número de grupos é escolhido pelo coeficiente de silhueta (k de 4 a 8), e cada grupo recebe um nome automático a partir dos traços que mais o distinguem da média (ex.: "Enérgicos e mentalmente exigentes"). O card mostra o grupo da raça recomendada e outras raças do mesmo grupo.

### Resultados (perfis de validação, 45 raças comuns no Brasil)

| Método | Erro médio | Top-1 | Top-3 |
|---|---|---|---|
| **Rede neural (nosso modelo)** | **2,3 pts** | **57%** | **97%** |
| Modelo linear (sem camadas ocultas) | 9,3 pts | 17% | 33% |
| Sempre as mesmas raças (média geral) | 10,3 pts | 35% | 47% |
| Ranking aleatório | 32,1 pts | 5% | 9% |

Top-1 e Top-3: a raça nº 1 da rede coincide com a nº 1 (ou está entre as 3 melhores) do especialista. O top-1 é mais baixo porque várias raças costumam ficar quase empatadas para o mesmo perfil. No banco inteiro (187 raças), o top-3 é de 93%.

k-means: 4 grupos (silhueta 0,12). A silhueta baixa indica que as raças formam um contínuo, não grupos muito separados — os grupos servem para orientar, não como categorias rígidas.

### 4. Validação com relatos reais de tutores
Para não depender só das regras do especialista, a equipe anota **relatos públicos** de tutores (Reddit, YouTube, blogs, matérias) em `dados/relatos/relatos.csv`, seguindo `dados/relatos/GUIA_ANOTACAO.md`: a raça do tutor, as respostas que o relato permite inferir e a satisfação (1 a 5). A anotação é manual, sem robôs nem IA, e sem dados pessoais (só o link).

`node dados/preparar_relatos.js` valida a planilha e gera `dados/relatos.js`. No painel da página, a rede calcula a compatibilidade de cada tutor com a raça que ele tem, e a **AUC** mede se tutores satisfeitos recebem notas maiores que os arrependidos (0,5 = acaso, 1 = perfeito), comparando a rede com as regras. Relatos anotados pelos dois membros medem a concordância entre anotadores. Os relatos não entram no treino.

#### Resultado da validação piloto

14 relatos públicos anotados (Reddit e YouTube); **9 válidos** e 5 descartados por terem menos de 4 respostas sobre o tutor. Raças: Husky Siberiano (6 válidos), Border Collie (2), Shih Tzu (1), Vira-lata (1). Anotação feita por um membro da equipe (sem medida de concordância).

| | Satisfeitos (5) | Arrependidos (3) |
|---|---|---|
| Nota média da rede | 87% | 87% |
| Posição média da raça do tutor no ranking (de 45) | 17º | 20º |
| **AUC da rede** | **0,53** | |
| AUC das regras do especialista | 0,53 | |

**Leitura:** no geral, o resultado é **inconclusivo** (AUC próxima de 0,5, que é o acaso) e a amostra é pequena. Os três arrependidos explicam por quê:
- **Border Collie — acerto:** para a tutora arrependida (ritmo moderado, fora de casa 3 dias por semana), a rede colocou o Border Collie em 43º de 45; para o tutor satisfeito (home office, trilhas, faro diário), em 12º. O problema era rotina e tempo, que o sistema mede.
- **Husky — erro:** tutor com rotina ideal (ativo, quintal grande, muito tempo) que se frustrou pela falta de afeto do cão — dimensão que o formulário não pergunta (e o AKC dá afeto 5/5 ao Husky).
- **Vira-lata — erro:** cão adulto de abrigo com ansiedade de separação severa e histórico desconhecido — comportamento individual que nenhum dado de raça prevê (as notas do vira-lata ainda são estimativa nossa).

O sistema captura a compatibilidade de **rotina e ambiente**, mas não frustrações vindas de **expectativa de afeto** ou do **histórico individual do cão**. Melhorias apontadas: pergunta sobre expectativa de carinho e vínculo; alerta específico para adoção de cães adultos. O modelo **não** foi ajustado depois de ver os relatos, para que eles continuem servindo de teste.

## Dados

As características das raças vêm de dados públicos do American Kennel Club (AKC):

- [tmfilho/akcdata](https://github.com/tmfilho/akcdata) (licença MIT): 277 raças, com peso, altura, grupo e popularidade.
- [kkakey/dog_traits_AKC](https://github.com/kkakey/dog_traits_AKC): 195 raças, com 14 notas de comportamento de 1 a 5. O repositório não declara licença.

Raças que não casam entre as duas fontes ou têm dado faltando ficam de fora (o cruzamento é automático e reprodutível).

## Limitações

- **Rótulos sintéticos:** não existe dataset público de "perfil de tutor → raça ideal". O treino usa regras de especialista; a validação com 9 relatos reais é pequena e inconclusiva (AUC 0,53), e indicou dimensões que o sistema não cobre (afeto, histórico individual do cão).
- **Dados do AKC:** são notas editoriais, não medições, e refletem o contexto americano. O Vira-lata Caramelo não existe no AKC e tem notas estimadas por nós; o peso do Cane Corso veio vazio na fonte e foi preenchido pelo padrão da raça.
- **Sem agressividade por raça:** usamos sociabilidade (abertura a estranhos e a outros cães) em vez de rotular raças como agressivas, porque o comportamento depende muito de socialização e criação.
- **Treino a cada abertura:** os pesos não são salvos (cerca de 10 a 15 s, enquanto o usuário responde). É determinístico por causa da semente.
- **Busca de adoção/criadores:** os botões abrem uma busca na web com a raça e a cidade; não há integração direta com ONGs ou canis.

> Adotar é um ato de amor: considere sempre abrigos e ONGs primeiro. A recomendação é uma orientação e não substitui a avaliação de um profissional.

Mais detalhes, decisões de projeto e próximos passos estão em [PROJETO.md](PROJETO.md).
