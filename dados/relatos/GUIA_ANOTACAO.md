# Guia de anotação de relatos de tutores

Objetivo: transformar relatos **públicos** de tutores (Reddit, YouTube, blogs, Quora, matérias) em linhas da planilha `relatos.csv`, para validar o PataCerta com experiências reais.

## Regras

1. **Só conteúdo público.** Nada de grupos fechados (Facebook, WhatsApp).
2. **Leitura e anotação manuais, feitas pela equipe.** Nenhum robô de coleta, nenhuma IA preenchendo a planilha.
3. **Sem dados pessoais.** Não anote nome nem usuário; só o link.
4. **Anote só o que o relato diz.** O que não aparecer fica `NI` (não informado). Não chute.
5. **Use o relato** se ele tiver: a raça + pelo menos **4 das 8 respostas** + algum sinal de satisfação.
6. Misture tutores **satisfeitos** e **arrependidos** (quem doou o cão também conta).
7. **Relato com atualização:** anote o estado **mais recente**, considerando o relato inteiro. Use o link do post original em `fonte_url` e cite o link da atualização na observação.
8. **Nunca ajuste um rótulo para a validação "dar certo".** A satisfação é a que o relato mostra, mesmo que falte um tipo de caso.
9. `manteria` é sobre **escolher a raça de novo**, não sobre ficar com o cão atual.

## Como abrir a planilha

Abra `relatos.csv` no Excel ou no Google Sheets (Arquivo → Importar). O separador é **ponto e vírgula (;)**. Salve de novo como **CSV (separado por ponto e vírgula), UTF-8**.

## Colunas

| Coluna | Valores | Como decidir |
|---|---|---|
| `id` | 1, 2, 3… | Número sequencial |
| `anotador` | `B` ou `M` | Bruno ou Mozart |
| `fonte_url` | link | Link direto para o post/vídeo |
| `raca` | nome exato da lista abaixo | Se a raça não estiver na lista, escreva o nome em inglês do AKC (ex.: `Whippet`) |
| `atividade` | `1` sedentário · `2` moderado · `3` muito ativo | "corro todo dia", "faço trilhas" → 3; "caminho no fim de semana" → 2; "sou caseiro" → 1 |
| `moradia` | `1` apto pequeno · `2` apto grande · `3` casa sem quintal · `4` casa com quintal grande | "kitnet", "apê de 40 m²" → 1; "apartamento" sem detalhe → 2 |
| `tempo` | `1` menos de 1h · `2` 1 a 3h · `3` mais de 3h | "trabalho fora 10h por dia" → 1; "home office" → 3 |
| `experiencia` | `1` nenhuma · `2` infância · `3` recente · `4` especialista | "primeiro cão" → 1; "adestrador", "crio a raça" → 4 |
| `social` | `1` raramente · `2` às vezes · `3` frequentemente | Visitas e contato com outros cães (parque, creche) |
| `criancas` | `sim` · `nao` | Crianças pequenas **ou outros animais** em casa |
| `pelo` | `1` não se importa · `2` um pouco · `3` alergia/não tolera | "tenho alergia" → 3; "o pelo me incomoda" → 2 |
| `latido` | `1` não é problema · `2` um pouco · `3` é um problema | "vizinhos reclamam", "condomínio" → 3 |
| `satisfacao` | `1` a `5` | 5 "melhor decisão da vida"; 4 feliz com ressalvas; 3 neutro; 2 arrependido; 1 doou / devolveu |
| `manteria` | `sim` · `nao` · `NI` | Escolheria essa raça de novo? |
| `observacao` | texto curto | Trecho que justifica a anotação (opcional, ajuda a revisar) |

Qualquer resposta sem informação: `NI` (também aceita `N/A`, `NA` ou `-`).

**Atenção:** `pelo` e `latido` descrevem **o tutor**, não o cão. Um Husky que uiva muito com uma dona que acha graça é `latido = 1` (não é problema para ela). Use `3` só se o relato disser que o barulho incomoda ou gera reclamação.

## Exemplo (fictício, só para ilustrar o formato)

```
1;B;https://exemplo.com/post;Husky Siberiano;1;1;1;1;NI;nao;NI;3;1;nao;"primeiro cão, apê pequeno, trabalha fora, vizinhos reclamam do uivo; doou"
```

## Raças (use o nome exatamente assim)

Galgo · Shih Tzu · Pug · Bulldog Francês · Cavalier King Charles · Poodle · Vira-lata Caramelo · Beagle · Labrador · Golden Retriever · Pastor Alemão · Border Collie · Husky Siberiano · Yorkshire Terrier · Maltês · Bichon Frisé · Dachshund (Salsicha) · Schnauzer Miniatura · Lulu da Pomerânia · Cocker Spaniel · Jack Russell Terrier · Boxer · Rottweiler · Dálmata · Chihuahua · Lhasa Apso · Pinscher Miniatura · Corgi Pembroke · Doberman · Akita · Bulldog Inglês · Pastor Australiano · Shiba Inu · Chow Chow · Shar-Pei · Basset Hound · Boston Terrier · Bull Terrier · Pastor Belga Malinois · São Bernardo · Dogue Alemão · Samoieda · Weimaraner · Cane Corso · American Staffordshire Terrier

Vira-lata de qualquer tipo → `Vira-lata Caramelo`.

## Concordância entre anotadores (opcional, mas vale pontos)

Escolham 5 a 10 relatos que **os dois** anotam sem olhar a resposta do outro. Repitam a linha com o mesmo `id` e anotador diferente. O sistema calcula a porcentagem de campos em que vocês concordaram.

## Onde procurar

- **Reddit:** `r/dogs` e subreddits de raça. Buscas: `regret getting a husky`, `rehoming my border collie`, `best decision cavalier apartment`, `first dog small apartment`.
- **YouTube:** "minha experiência com husky em apartamento", "vale a pena ter um border collie", "1 ano com meu shih tzu".
- **Blogs e Quora:** "vale a pena ter um [raça]?", "relato de tutor [raça]".
- **Matérias:** "tutora conta como é ter um [raça]", "devolveu o cachorro".
