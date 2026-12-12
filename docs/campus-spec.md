# Escritório IA: especificações do campus

Documento de referência para o Arquiteto planejar e para quem for implementar. Unidades do cenário 3D; x para leste, z para o sul.

## Objetivo

Trocar a torre de 10 andares (um por departamento) por um campus de 4 edifícios de até 3 andares, ligados por passarelas, calçadas e um pátio. Hoje cada departamento novo aumenta a altura do prédio. No campus, ele entra como um andar ou um edifício novo, e a altura máxima cai para cerca de 20 unidades. O elevador, a primeira pessoa, a reunião geral e a rota dos agentes continuam funcionando.

## Situação atual (src/scene/office.ts)

O escritório é um prédio quadrado feito de caixas low-poly em Three.js, sem modelos externos. Cada andar é uma grade de 3 por 3 células, com o núcleo do elevador na célula (1,1) e até 8 salas ao redor.

| Parâmetro | Valor atual |
| --- | --- |
| Altura de um andar (FH) | 6 |
| Lado de uma célula (C) | mínimo de 8,6 |
| Espaço entre células (GAP) | 3 |
| Margem externa (MARGIN) | 1 |
| Base do prédio | cerca de 34 por 34 |
| Ligação entre andares | elevador no núcleo |
| Portas das salas | linha 0 para o sul, linha 1 para leste ou oeste, linha 2 para o norte |

A preservar:

- A parede da frente de vidro (`userData.front`), que some quando um andar está em foco.
- Os colisores da primeira pessoa.
- As rotas de corredor dos agentes (`hLines`, `vLines`, `corridorPath`, `route`).
- A sala de reunião geral (palco, pódio, tela, `meetingCEO`).
- A cobertura com heliponto, painéis solares, casa de máquinas, caixa d'água e antena.

## Conceito

4 edifícios em T, com um pátio aberto para a rua: o edifício Central da Diretoria e três edifícios por tema. Cada edifício mantém o módulo atual (andar de 6, grade de 3 por 3, elevador no núcleo), com no máximo 3 andares.

1. **Crescer para os lados.** Quando um edifício chega a 3 andares, o próximo departamento abre um edifício novo na próxima posição livre.
2. **Um departamento por andar, como hoje.** Mantém salas, rotas e placas.
3. **Agrupar por tema.** Cada departamento ganha um campo `grupo`; sem grupo, vai para o edifício de expansão.
4. **Ligar por passarelas e calçadas.** Agentes andam entre edifícios, sem teletransporte.
5. **Identidade por edifício.** Corpo neutro, uma faixa colorida por andar (cor do departamento) e o nome do edifício no topo da fachada.

## Programa

| Edifício | Posição | Andar | Conteúdo |
| --- | --- | --- | --- |
| Central | centro | Térreo | Recepção, mapa do campus e copa |
| Central | centro | 1º | Diretoria (Isadora) |
| Central | centro | 2º | Sala de reunião geral, com o palco do CEO |
| Vida e Estudos | norte | Térreo | Universidade X |
| Vida e Estudos | norte | 1º | Estudos |
| Vida e Estudos | norte | 2º | Projetos Pessoais |
| Trabalho e Conhecimento | leste | Térreo | Empresa X |
| Trabalho e Conhecimento | leste | 1º | Documentação (com a sala Skills) |
| Trabalho e Conhecimento | leste | 2º | Pesquisa |
| Qualidade e Arquitetura | oeste | Térreo | UX / Design |
| Qualidade e Arquitetura | oeste | 1º | QA / Qualidade |
| Qualidade e Arquitetura | oeste | 2º | Arquitetura |

No Central, a Diretoria e a reunião geral hoje dividem um andar; passam a ocupar um andar cada.

## Implantação e dimensões

O Central fica na origem; Norte, Leste e Oeste ficam a 52 unidades (centro a centro). O pátio abre para o sul, na frente do Central; a rua e a entrada ficam depois dele.

| Elemento | Centro (x, z) | Dimensão |
| --- | --- | --- |
| Edifício Central | (0, 0) | base 34 por 34, 3 andares |
| Vida e Estudos (norte) | (0, -52) | base 34 por 34, 3 andares |
| Trabalho e Conhecimento (leste) | (52, 0) | base 34 por 34, 3 andares |
| Qualidade e Arquitetura (oeste) | (-52, 0) | base 34 por 34, 3 andares |
| Pátio | (0, 32) | 24 por 24, a 3 unidades da fachada sul do Central |
| Passarelas | entre as faces dos edifícios | 3 de largura por 18 de comprimento, no nível do 1º andar (altura 6) |
| Calçadas | da porta de cada edifício ao pátio | 3 de largura, no chão |
| Altura de um edifício cheio | | 18 dos andares mais cerca de 2 de cobertura |
| Campus todo | | cerca de 138 por 113, com o pátio |

```
                 [ Vida e Estudos ]
                        |  passarela
 [Qualidade e Arq.] -- [ Central ] -- [Trabalho e Conhecimento]
                        |  calçada
                     [ Pátio ]
                     entrada pela rua
```

## Circulação

- **Dentro do edifício:** igual a hoje (corredores e elevador do núcleo).
- **Passarelas:** uma por edifício, ligando o 1º andar dele ao 1º andar do Central. Largura 3, cobertas por vidro, com corrimão e colisor próprio.
- **Calçadas:** do térreo de cada edifício ao pátio, largura 3, usadas por agentes e pelo CEO em primeira pessoa.
- **Rota entre edifícios:** sala de origem, corredor, elevador, saída (passarela ou calçada), entrada do destino, elevador, corredor, sala de destino. Passarela quando origem e destino estão no 1º andar; calçada nos demais casos.
- **Reunião geral:** todos chegam ao palco do Central vindos de qualquer edifício, sem atravessar paredes.
- **Visita do chefe:** atravessa o pátio quando a equipe está em outro edifício.

## Fachada, térreo e paisagismo

- Corpo neutro, uma faixa por andar na cor do departamento; nome do edifício em placa no topo; placa de departamento em cada andar.
- Paredes laterais e de fundo sólidas com janelas; frente de vidro (`front`) some com o andar em foco.
- Cobertura escalonada: último andar recuado 1 unidade, formando terraço. O Central mantém heliponto e antena; os outros recebem painéis solares e jardim.
- Pátio de 24 por 24 com fonte baixa ou árvore, canteiros, bancos e postes. Rua, faixa de pedestres e carros do cenário atual reaproveitados.
- Recepção do Central com maquete do campus (os 4 edifícios e o nome de cada departamento).

## Câmera, interface e primeira pessoa

- **Visão geral:** câmera ortográfica enquadrando cerca de 138 por 113 sem cortar edifícios; só os nomes dos edifícios ficam visíveis.
- **Foco em edifício:** clique ou painel centraliza a câmera nele e mostra os nomes dos andares.
- **Foco em andar:** igual a hoje (zoom 1,9, fachada de vidro oculta); os outros andares do edifício continuam visíveis e os outros edifícios ficam apagados.
- **Painel de andares:** dois níveis (edifício e andar), com a cor de cada departamento e botão Campus.
- **Primeira pessoa:** o CEO entra pela porta do térreo, anda pelo pátio e calçadas, atravessa passarelas e usa o elevador de cada edifício. A troca de andar mantém x, z dentro do edifício. Atalho para voltar ao pátio.
- **Reunião geral:** "Ver a sala" leva a câmera ao palco no 2º andar do Central; "Subir no palco" posiciona o CEO atrás do pódio.

## Restrições técnicas

- Three.js, câmera ortográfica, `PointerLockControls` na primeira pessoa e `CSS2DRenderer` nos rótulos.
- Estilo low-poly feito só de caixas, sem modelos externos.
- Layout orientado por dados: lista de edifícios, cada um com posição, grupo e andares. Departamento novo não exige mudar o código do layout.
- O módulo de andar (células, núcleo, corredores, portas) é reaproveitado sem reescrita.
- A visão geral não pode ficar mais pesada que a da torre: agrupar ou instanciar geometria repetida (janelas, postes, árvores).

## Critérios de aceite

1. Nenhum edifício passa de 3 andares; altura máxima perto de 20.
2. A visão geral mostra os 4 edifícios inteiros, sem corte nem rótulos sobrepostos.
3. Um agente de um edifício chega a uma sala de outro, por passarela ou calçada, sem atravessar paredes.
4. A reunião geral reúne todos os agentes no palco, vindos de qualquer edifício.
5. Em primeira pessoa, o CEO anda do pátio até qualquer sala sem atravessar paredes nem ficar preso.
6. Criar um departamento novo na interface o coloca no edifício do seu grupo, ou abre um edifício novo se estiver cheio.
7. Agentes parados, foco por clique, fala com boca animada e bolhas funcionam como hoje.

## Fases

1. Tornar o layout orientado por dados e mover só o edifício Vida e Estudos para fora da torre, para validar a rota entre edifícios.
2. Montar os 4 edifícios, o pátio, as calçadas e as passarelas, e converter rotas e colisores.
3. Ajustar câmera, painel de andares, foco por edifício e primeira pessoa.
4. Acabamento (fachadas, cobertura, paisagismo, mapa) e revisão de QA e UX do resultado.
