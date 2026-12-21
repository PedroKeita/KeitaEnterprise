import test from 'node:test';
import assert from 'node:assert/strict';
import { decisionFromTool, ownerQuestion, decisionFromAnswer, ownerAnswer, decisionsSummary, MAX_OPTIONS } from '../../../server/core/decision.ts';

test('pedir_decisao: builds the decision, trims extras and validates the recommendation', () => {
  const { decision } = decisionFromTool({
    pergunta: 'Where should I publish the docs?', contexto: 'I read 14 files.',
    opcoes: [{ titulo: 'README', detalhe: 'next to the code' }, 'Wiki', { titulo: '' }, 'A', 'B', 'C', 'D'], recomendada: 0,
  }, 'ag_ana', 1000);
  assert.equal(decision.pergunta, 'Where should I publish the docs?');
  assert.equal(decision.opcoes.length, MAX_OPTIONS);
  assert.deepEqual(decision.opcoes[1], { titulo: 'Wiki' });
  assert.equal(decision.recomendada, 0);
  assert.equal(decision.origem, 'agente');
  assert.equal(decision.pedidaEm, 1000);
  assert.equal(decisionFromTool({ pergunta: 'Which?', opcoes: ['x'], recomendada: 3 }, 'a').decision.recomendada, null);
  assert.ok(decisionFromTool({ opcoes: ['x'] }, 'a').error);
});

test('Portuguese: an answer ending with a choice for the owner becomes a question; one in the middle does not', () => {
  assert.equal(ownerQuestion('Fiz o rascunho.\n\nVocê prefere publicar no README ou na wiki?'), 'Você prefere publicar no README ou na wiki?');
  assert.ok(ownerQuestion('Plano pronto.\n\nPosso seguir com a migração do banco?'));
  assert.equal(ownerQuestion('## FAQ\n\nComo instalar? Rode npm i.\n\nPronto, documentação completa.'), null);
  assert.equal(ownerQuestion('Qual é a capital? Brasília.'), null); // rhetorical question, no request to the owner
  assert.equal(ownerQuestion(''), null);
});

test('Portuguese: a question in the middle and a request without "?" at the end (real Isadora case) become a decision', () => {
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

test('Portuguese: a request at the start with listed options (second real Isadora case) becomes a decision with options', () => {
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
  // the same answer, but with the deliverable already saved to a file, does not stop (the end asks nothing)
  assert.equal(decisionFromAnswer(answer, 'ag_ada', 1, true), null);
});

test('Portuguese: a long deliverable ending with an offer of help does not stop; a real request at the end does', () => {
  const long = 'Plano completo.\n\n' + 'Detalhe do plano. '.repeat(200);
  assert.equal(ownerQuestion(`${long}\n\nQuer que eu detalhe mais algum ponto?`), null);
  assert.ok(ownerQuestion(`${long}\n\nQual dos dois horários você prefere?`));
});

test('a decision from the answer keeps the draft and the context', () => {
  const d = decisionFromAnswer('Escrevi a introdução e os exemplos.\n\nQuer que eu inclua o fluxo de reembolso?', 'ag', 5);
  assert.equal(d.origem, 'resposta');
  assert.deepEqual(d.opcoes, []);
  assert.match(d.contexto, /introdução/);
  assert.match(d.rascunho, /reembolso/);
  assert.equal(decisionFromAnswer('Tudo pronto.', 'ag'), null);
});

test('owner answer: option, text or both; error when empty or invalid', () => {
  const { decision } = decisionFromTool({ pergunta: 'Where do I publish?', opcoes: [{ titulo: 'README', detalhe: 'next to the code' }, 'Wiki'] }, 'a');
  assert.equal(ownerAnswer(decision, 0, '').resposta, 'README (next to the code)');
  assert.equal(ownerAnswer(decision, '1', 'with an index').resposta, 'Wiki. Owner note: with an index');
  assert.equal(ownerAnswer(decision, null, 'In both places').resposta, 'In both places');
  assert.ok(ownerAnswer(decision, 7, '').error);
  assert.ok(ownerAnswer(decision, null, '  ').error);
});

test('the resume summary lists question, answer and draft', () => {
  assert.equal(decisionsSummary([]), '');
  const s = decisionsSummary([{ pergunta: 'README ou wiki?', resposta: 'README', rascunho: 'rascunho X', em: 1 }]);
  assert.match(s, /README ou wiki\?/);
  assert.match(s, /The owner answered: README/);
  assert.match(s, /rascunho X/);
});

test('English: questions and requests for the owner become decisions; offers of help and rhetorical questions do not', () => {
  assert.equal(ownerQuestion('Draft done.\n\nWould you prefer the README or the wiki?'), 'Would you prefer the README or the wiki?');
  assert.ok(ownerQuestion('Plan ready.\n\nShould I go ahead with the database migration?'));
  assert.equal(ownerQuestion('Plan ready.\n\nLet me know which day works for you.'), 'Let me know which day works for you.');
  assert.equal(ownerQuestion('What is the capital? Brasília.'), null);
  const long = 'Full plan.\n\n' + 'Plan detail. '.repeat(200);
  assert.equal(ownerQuestion(`${long}\n\nWould you like me to expand any point?`), null);
  assert.ok(ownerQuestion(`${long}\n\nWhich of the two time slots do you prefer?`));
});
