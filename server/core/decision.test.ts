import test from 'node:test';
import assert from 'node:assert/strict';
import { decisionFromTool, ownerQuestion, decisionFromAnswer, ownerAnswer, decisionsSummary, MAX_OPTIONS } from './decision.ts';

test('pedir_decisao: monta a decisão, corta excessos e valida a recomendada', () => {
  const { decision } = decisionFromTool({
    pergunta: 'Onde publico a documentação?', contexto: 'Li 14 arquivos.',
    opcoes: [{ titulo: 'README', detalhe: 'junto do código' }, 'Wiki', { titulo: '' }, 'A', 'B', 'C', 'D'], recomendada: 0,
  }, 'ag_ana', 1000);
  assert.equal(decision.pergunta, 'Onde publico a documentação?');
  assert.equal(decision.opcoes.length, MAX_OPTIONS);
  assert.deepEqual(decision.opcoes[1], { titulo: 'Wiki' });
  assert.equal(decision.recomendada, 0);
  assert.equal(decision.origem, 'agente');
  assert.equal(decision.pedidaEm, 1000);
  assert.equal(decisionFromTool({ pergunta: 'Qual?', opcoes: ['x'], recomendada: 3 }, 'a').decision.recomendada, null);
  assert.ok(decisionFromTool({ opcoes: ['x'] }, 'a').error);
});

test('resposta que termina pedindo escolha ao dono vira pergunta; pergunta no meio não', () => {
  assert.equal(ownerQuestion('Fiz o rascunho.\n\nVocê prefere publicar no README ou na wiki?'), 'Você prefere publicar no README ou na wiki?');
  assert.ok(ownerQuestion('Plano pronto.\n\nPosso seguir com a migração do banco?'));
  assert.equal(ownerQuestion('## FAQ\n\nComo instalar? Rode npm i.\n\nPronto, documentação completa.'), null);
  assert.equal(ownerQuestion('Qual é a capital? Brasília.'), null); // pergunta retórica, sem pedido ao dono
  assert.equal(ownerQuestion(''), null);
});

test('pergunta no meio e pedido sem "?" no fim (caso real da Isadora) viram decisão', () => {
  const answer = `Teste recebido, Chefe. Aqui vai a minha pergunta:

**Qual é a sua prioridade número 1 para esta semana (21 a 27 de dezembro)?**

Para me ajudar a decidir onde concentrar a equipe, pode ser algo como:

- **VMetrix:** alguma entrega ou fechamento de ano pendente.
- **Estudos:** inglês, espanhol ou engenharia de software.

Me diga também quantas horas por dia você pode dedicar, que eu monto o plano e aciono os chefes certos.`;
  assert.equal(ownerQuestion(answer), 'Qual é a sua prioridade número 1 para esta semana (21 a 27 de dezembro)?');
  assert.equal(ownerQuestion('Plano pronto.\n\nAguardo sua resposta para seguir.'), 'Aguardo sua resposta para seguir.');
  assert.equal(ownerQuestion('Relatório completo.\n\n## Próximos passos\n\nO time revisa na segunda.'), null);
});

test('pedido no começo com opções em lista (segundo caso real da Isadora) vira decisão com opções', () => {
  const answer = `Chefe, antes de montar o plano da semana de 22 a 26 de dezembro, preciso saber qual será o foco principal:

1. **Estudos**: inglês, espanhol, engenharia de software e o que estiver pendente na Jala University.
2. **Projetos pessoais**: avançar nas entregas e ideias que você tem em andamento.
3. **Descanso**: recarregar as energias, com apenas o mínimo de compromissos mantido.

Também ajuda saber:

- Você vai trabalhar na VMetrix nesses dias ou estará de folga/recesso?
- Há algum compromisso fixo, como Natal, viagem ou prazo na faculdade?

Com a sua escolha, aciono os chefes certos e entrego o plano pronto, em blocos de tempo.`;
  const d = decisionFromAnswer(answer, 'ag_ada', 1);
  assert.match(d.pergunta, /^Chefe, antes de montar o plano .* preciso saber qual será o foco principal:$/);
  assert.deepEqual(d.opcoes.map((o) => o.titulo), ['Estudos', 'Projetos pessoais', 'Descanso']);
  assert.match(d.opcoes[2].detalhe, /recarregar as energias/);
  // a mesma resposta, mas com a entrega já salva em arquivo, não para (o fim não pede nada)
  assert.equal(decisionFromAnswer(answer, 'ag_ada', 1, true), null);
});

test('entrega longa que termina oferecendo ajuda não para; pedido de verdade no fim para', () => {
  const long = 'Plano completo.\n\n' + 'Detalhe do plano. '.repeat(200);
  assert.equal(ownerQuestion(`${long}\n\nQuer que eu detalhe mais algum ponto?`), null);
  assert.ok(ownerQuestion(`${long}\n\nQual dos dois horários você prefere?`));
});

test('decisão a partir da resposta guarda o rascunho e o contexto', () => {
  const d = decisionFromAnswer('Escrevi a introdução e os exemplos.\n\nQuer que eu inclua o fluxo de reembolso?', 'ag', 5);
  assert.equal(d.origem, 'resposta');
  assert.deepEqual(d.opcoes, []);
  assert.match(d.contexto, /introdução/);
  assert.match(d.rascunho, /reembolso/);
  assert.equal(decisionFromAnswer('Tudo pronto.', 'ag'), null);
});

test('resposta do dono: opção, texto ou os dois; erro se vier vazia ou inválida', () => {
  const { decision } = decisionFromTool({ pergunta: 'Onde publico?', opcoes: [{ titulo: 'README', detalhe: 'junto do código' }, 'Wiki'] }, 'a');
  assert.equal(ownerAnswer(decision, 0, '').resposta, 'README (junto do código)');
  assert.equal(ownerAnswer(decision, '1', 'com índice').resposta, 'Wiki. Observação do dono: com índice');
  assert.equal(ownerAnswer(decision, null, 'Nos dois lugares').resposta, 'Nos dois lugares');
  assert.ok(ownerAnswer(decision, 7, '').error);
  assert.ok(ownerAnswer(decision, null, '  ').error);
});

test('resumo para retomar lista pergunta, resposta e rascunho', () => {
  assert.equal(decisionsSummary([]), '');
  const s = decisionsSummary([{ pergunta: 'README ou wiki?', resposta: 'README', rascunho: 'rascunho X', em: 1 }]);
  assert.match(s, /README ou wiki\?/);
  assert.match(s, /O dono respondeu: README/);
  assert.match(s, /rascunho X/);
});
