// Campus do escritório: onde fica cada edifício, cada andar e as ligações entre eles.
// Módulo puro (sem Three.js nem DOM), testado com node --test em src/campus.test.ts.
// Unidades do cenário: x para leste, z para o sul, y para cima.
// Ainda não é usado por office.js: a ligação começa na etapa 3 do plano do campus.

const SLOTS: [number, number][] = [[0, 0], [0, -1], [1, 0], [-1, 0], [1, -1], [-1, -1], [2, 0], [-2, 0]];

export const CAMPUS = Object.freeze({
  MAX_FLOORS: 3, // andares ocupáveis por edifício (antena e caixa d'água não contam)
  FH: 6, // altura de um andar (igual a FH em office.js)
  GAP: 3, // largura do corredor (igual a GAP em office.js)
  MARGIN: 1, // espessura da fachada (igual a MARGIN em office.js)
  PASSARELA_LEN: 18, // vão mínimo entre as fachadas de dois edifícios vizinhos
  PASSARELA_LARG: 3,
  PORTA_FOLGA: 0.5, // distância dos pontos da porta até a fachada (por dentro e por fora)
  PATIO: Object.freeze({ size: 24, gap: 3 }), // pátio ao sul do Central, a 3 da fachada
  CENTRAL: Object.freeze({ id: 'central', nome: 'Central', fixo: Object.freeze(['recepcao', 'dep_diretoria', 'reuniao']) }),
  EXPANSAO: Object.freeze({ id: 'expansao', nome: 'Expansão' }),
  // (coluna, linha) em múltiplos do passo: Central, Norte, Leste, Oeste e depois as posições de expansão
  SLOTS: Object.freeze(SLOTS.map((s) => Object.freeze(s) as readonly [number, number])),
});

const COR_RECEPCAO = '#94a3b8';
const COR_REUNIAO = '#6366f1';
const FACES_DE_SERVICO = ['n', 'e', 'w'];
const OPOSTA = { s: 'n', n: 's', e: 'w', w: 'e' };
const r2 = (n) => Math.round(n * 100) / 100;
const pt = (x, y, z) => ({ x, y, z });
const distancia = (p, q) => Math.hypot(p.x - q.x, p.y - q.y, p.z - q.z);

export const chaveAndar = (edificioId, level) => `${edificioId}:${level}`;

/** Base de um andar (sem a fachada) para o lado de célula C e o número de linhas da grade, como em office.js. */
export function footprintDe(C, rows = 3) {
  const P = C + CAMPUS.GAP;
  return { sx: 3 * P - CAMPUS.GAP, sz: rows * P - CAMPUS.GAP, P };
}

/** Distância entre centros de edifícios vizinhos: base + fachadas + passarela (52 com C = 8,6). */
export function passoDoCampus({ sx, sz }) {
  return Math.ceil(Math.max(sx, sz) + 2 * CAMPUS.MARGIN + CAMPUS.PASSARELA_LEN);
}

/** Posição número i; depois das 8 fixas, cresce em fileiras de 5 ao norte. */
export function slotAt(i: number): readonly [number, number] {
  if (i < CAMPUS.SLOTS.length) return CAMPUS.SLOTS[i];
  const k = i - CAMPUS.SLOTS.length;
  return [(k % 5) - 2, -2 - Math.floor(k / 5)];
}

export function centroDoSlot([col, row]: readonly [number, number], step: number) {
  return { cx: col * step, cz: row * step };
}

/** Central sempre primeiro (posição 0); os demais grupos na ordem de state.grupos. */
function gruposDoEstado(lista) {
  const validos = (Array.isArray(lista) ? lista : [])
    .filter((g) => g && typeof g.id === 'string' && g.id && g.id !== CAMPUS.EXPANSAO.id)
    .map((g) => ({ ...g, nome: g.nome || g.id }));
  const central = validos.find((g) => g.id === CAMPUS.CENTRAL.id);
  return [
    { ...CAMPUS.CENTRAL, ...central, fixo: central?.fixo ?? CAMPUS.CENTRAL.fixo },
    ...validos.filter((g) => g.id !== CAMPUS.CENTRAL.id),
  ];
}

const andarDeDept = (d) => ({ kind: 'dept', name: d.name, color: d.color, deptId: d.id });

function andaresDoCentral(fixo, porId) {
  return fixo.flatMap((item) => {
    if (item === 'recepcao') return [{ kind: 'recepcao', name: 'Recepção', color: COR_RECEPCAO, deptId: null }];
    if (item === 'reuniao') return [{ kind: 'reuniao', name: 'Reunião geral', color: COR_REUNIAO, deptId: null }];
    const d = porId.get(item);
    return d ? [andarDeDept(d)] : [];
  });
}

/**
 * Distribui os departamentos em edifícios, na ordem de state.departments (sem geometria).
 * Posições 0..n-1 ficam reservadas para os grupos; edifícios extras ("<nome> 2", Expansão) pegam as
 * seguintes na ordem em que aparecem. Como departamento novo entra no fim da lista, nada que já existe se move.
 */
function distribuir(departamentos, grupos) {
  const [central, ...temas] = grupos;
  const porId = new Map(departamentos.map((d) => [d.id, d]));
  const fixos = new Set(central.fixo);
  const edificios = [{ grupo: central.id, id: central.id, name: central.nome, slotIndex: 0, andares: andaresDoCentral(central.fixo, porId) }];
  const abertos = new Map(), quantos = new Map();
  let proximoSlot = grupos.length;
  for (const d of departamentos) {
    if (fixos.has(d.id)) continue;
    // grupo desconhecido, vazio ou "central" (que já está cheio) vai para a Expansão
    const g = temas.find((x) => x.id === d.grupo) ?? CAMPUS.EXPANSAO;
    let b = abertos.get(g.id);
    if (!b || b.andares.length >= CAMPUS.MAX_FLOORS) {
      const n = (quantos.get(g.id) ?? 0) + 1;
      quantos.set(g.id, n);
      const reservado = g !== CAMPUS.EXPANSAO && n === 1;
      b = {
        grupo: g.id,
        id: n === 1 ? g.id : `${g.id}-${n}`,
        name: n === 1 ? g.nome : `${g.nome} ${n}`,
        slotIndex: reservado ? grupos.indexOf(g) : proximoSlot++,
        andares: [],
      };
      abertos.set(g.id, b);
      edificios.push(b);
    }
    b.andares.push(andarDeDept(d));
  }
  return edificios;
}

function posicionar(b, fp, step) {
  const slot = slotAt(b.slotIndex);
  const { cx, cz } = centroDoSlot(slot, step);
  const ox = cx - fp.sx / 2, oz = cz - fp.sz / 2, m = CAMPUS.MARGIN;
  return { ...b, slot, cx, cz, ox, oz, x0: ox - m, x1: ox + fp.sx + m, z0: oz - m, z1: oz + fp.sz + m };
}

/** Linhas de corredor do edifício (as mesmas de hLines/vLines em office.js, deslocadas pela origem). */
function linhas(b, fp) {
  const rows = Math.round((fp.sz + CAMPUS.GAP) / fp.P), g = CAMPUS.GAP / 2;
  return {
    v: [b.ox + fp.P - g, b.ox + 2 * fp.P - g],
    h: Array.from({ length: rows - 1 }, (_, i) => b.oz + (i + 1) * fp.P - g),
  };
}

/** Abertura numa face, sempre na ponta de uma linha de corredor (nunca dentro de uma sala). */
function abertura(b, face, y, indice, fp) {
  const f = CAMPUS.PORTA_FOLGA, m = CAMPUS.MARGIN, L = linhas(b, fp);
  if (face === 's' || face === 'n') {
    const x = L.v[Math.min(indice, L.v.length - 1)];
    const [zi, zo] = face === 's' ? [b.oz + fp.sz - f, b.oz + fp.sz + m + f] : [b.oz + f, b.oz - m - f];
    return { face, y, line: ['v', x], inner: pt(x, y, zi), outer: pt(x, y, zo) };
  }
  const z = L.h[Math.min(indice, L.h.length - 1)];
  const [xi, xo] = face === 'e' ? [b.ox + fp.sx - f, b.ox + fp.sx + m + f] : [b.ox + f, b.ox - m - f];
  return { face, y, line: ['h', z], inner: pt(xi, y, z), outer: pt(xo, y, z) };
}

/** Ponto da rua (linha entre edifícios, a meio passo do centro) logo em frente à porta. */
function comRua(porta, b, h) {
  const { x, z } = porta.outer;
  const street = { s: pt(x, 0, b.cz + h), n: pt(x, 0, b.cz - h), e: pt(b.cx + h, 0, z), w: pt(b.cx - h, 0, z) }[porta.face];
  return { ...porta, street };
}

function faceParaCentral([col, row]) {
  if (Math.abs(col) + Math.abs(row) !== 1) return null;
  if (row !== 0) return row === -1 ? 's' : 'n';
  return col === 1 ? 'w' : 'e';
}

function montarEdificio(b, central, fp, h, servico) {
  const { andares, ...resto } = b;
  const floors = andares.map((a, level) => ({ ...a, level, key: chaveAndar(b.id, level), y: level * CAMPUS.FH, copa: level === 0 }));
  const faces = ['s', ...(servico ? FACES_DE_SERVICO : [])];
  const portas = faces.map((face) => comRua(abertura(b, face, 0, 0, fp), b, h));
  const face = b === central ? null : faceParaCentral(b.slot);
  const temPrimeiro = andares.length >= 2 && central.andares.length >= 2;
  if (!face || !temPrimeiro) return { ...resto, floors, portas, ponte: null };
  const i = face === 's' || face === 'n' ? 1 : 0;
  const a = abertura(b, face, CAMPUS.FH, i, fp), c = abertura(central, OPOSTA[face], CAMPUS.FH, i, fp);
  const ponte = { face, y: CAMPUS.FH, line: a.line, inner: a.inner, outer: a.outer, cInner: c.inner, cOuter: c.outer };
  return { ...resto, floors, portas, ponte };
}

function caixaDe(buildings, patio) {
  const half = patio.size / 2;
  const xs = [...buildings.flatMap((b) => [b.x0, b.x1]), patio.cx - half, patio.cx + half];
  const zs = [...buildings.flatMap((b) => [b.z0, b.z1]), patio.cz - half, patio.cz + half];
  return { x0: Math.min(...xs), x1: Math.max(...xs), z0: Math.min(...zs), z1: Math.max(...zs) };
}

/**
 * Layout do campus a partir do estado.
 * @param state { departments: [{ id, name, color, grupo }], grupos: [{ id, nome, fixo? }] }
 * @param footprint { sx, sz, P? } base de um andar (use footprintDe(C, rows))
 * @param opcoes { portasServico } portas extras no térreo do Central (norte, leste, oeste)
 */
export function planCampus(state, footprint, { portasServico = false } = {}) {
  if (!Array.isArray(state?.departments)) throw new TypeError('planCampus: state.departments precisa ser uma lista');
  if (!(footprint?.sx > 0 && footprint?.sz > 0)) throw new TypeError('planCampus: footprint precisa de sx e sz positivos');
  const fp = { sx: footprint.sx, sz: footprint.sz, P: footprint.P ?? (footprint.sx + CAMPUS.GAP) / 3 };
  const step = passoDoCampus(fp), h = step / 2;
  const lista = distribuir(state.departments, gruposDoEstado(state.grupos)).map((b) => posicionar(b, fp, step));
  const central = lista[0];
  const buildings = lista.map((b) => montarEdificio(b, central, fp, h, portasServico && b === central));
  const passarelas = buildings
    .filter((b) => b.ponte)
    .map((b) => ({ de: b.id, para: central.id, y: CAMPUS.FH, a: b.ponte.outer, b: b.ponte.cOuter, largura: CAMPUS.PASSARELA_LARG }));
  const { size, gap } = CAMPUS.PATIO;
  const patio = { cx: central.cx, cz: central.z1 + gap + size / 2, size };
  return { step, footprint: fp, buildings, passarelas, patio, bbox: caixaDe(buildings, patio) };
}

/**
 * Grafo do lado de fora: ruas (linhas a meio passo entre os edifícios, que nunca cruzam um prédio),
 * portas, passarelas e o pátio. Nós de porta e de passarela guardam o edifício e o ponto de entrada.
 * @returns { nos: Map<id, {id,x,y,z,edificio?,entrada?}>, arestas: Map<id, [{para, custo}]> }
 */
export function montarMalha(campus) {
  const nos = new Map(), arestas = new Map();
  const no = (id, p, extra = {}) => {
    if (!nos.has(id)) { nos.set(id, { id, x: p.x, y: p.y, z: p.z, ...extra }); arestas.set(id, []); }
    return id;
  };
  const ligar = (a, b) => {
    const custo = distancia(nos.get(a), nos.get(b));
    arestas.get(a).push({ para: b, custo });
    arestas.get(b).push({ para: a, custo });
  };
  const idRua = (x, z) => `rua:${r2(x)}:${r2(z)}`;
  const porX = new Map(), porZ = new Map(); // linha de rua -> nós sobre ela
  const marcar = (mapa, k, id) => mapa.set(r2(k), new Set([...(mapa.get(r2(k)) ?? []), id]));
  const h = campus.step / 2;
  const xs = [...new Set(campus.buildings.flatMap((b) => [r2(b.cx - h), r2(b.cx + h)]))];
  const zs = [...new Set(campus.buildings.flatMap((b) => [r2(b.cz - h), r2(b.cz + h)]))];
  for (const x of xs) for (const z of zs) {
    const id = no(idRua(x, z), pt(x, 0, z));
    marcar(porX, x, id);
    marcar(porZ, z, id);
  }
  const central = campus.buildings[0];
  for (const b of campus.buildings) {
    b.portas.forEach((p, j) => {
      const porta = no(`${b.id}:porta${j}`, p.outer, { edificio: b.id, entrada: p.inner });
      const rua = no(idRua(p.street.x, p.street.z), p.street);
      ligar(porta, rua);
      if (p.face === 's' || p.face === 'n') marcar(porZ, p.street.z, rua); else marcar(porX, p.street.x, rua);
    });
    if (b.ponte) {
      const a = no(`${b.id}:ponte`, b.ponte.outer, { edificio: b.id, entrada: b.ponte.inner });
      const c = no(`${central.id}:ponte:${b.id}`, b.ponte.cOuter, { edificio: central.id, entrada: b.ponte.cInner });
      ligar(a, c);
    }
  }
  const encadear = (ids, eixo) => {
    const ord = [...ids].sort((a, b) => nos.get(a)[eixo] - nos.get(b)[eixo]);
    for (let i = 1; i < ord.length; i++) ligar(ord[i - 1], ord[i]);
  };
  for (const ids of porZ.values()) encadear(ids, 'x');
  for (const ids of porX.values()) encadear(ids, 'z');
  const s = central.portas[0].street;
  ligar(no('patio', pt(campus.patio.cx, 0, campus.patio.cz)), idRua(s.x, s.z));
  return { nos, arestas };
}

/**
 * Menor caminho com várias origens e vários destinos. Cada origem e cada destino tem um custo extra
 * (ex.: o trajeto por dentro do prédio até aquela saída). Devolve null se não houver caminho.
 * @returns { custo, caminho: [ids], origem, destino } | null
 */
export function dijkstra({ nos, arestas }, origens, destinos) {
  const conferir = (lista, nome) => lista.map(({ no, custo = 0 }) => {
    if (!(custo >= 0)) throw new RangeError(`dijkstra: custo inválido na ${nome} ${no}`);
    return { no, custo };
  }).filter(({ no }) => nos.has(no));
  const dist = new Map(), prev = new Map(), feito = new Set(), fim = new Map();
  for (const { no, custo } of conferir(origens, 'origem')) if (custo < (dist.get(no) ?? Infinity)) dist.set(no, custo);
  for (const { no, custo } of conferir(destinos, 'destino')) fim.set(no, Math.min(fim.get(no) ?? Infinity, custo));
  let melhor = null;
  for (;;) {
    let atual = null, d = Infinity;
    for (const [id, v] of dist) if (!feito.has(id) && v < d) { atual = id; d = v; }
    if (atual === null || (melhor && d >= melhor.custo)) break;
    feito.add(atual);
    if (fim.has(atual) && (!melhor || d + fim.get(atual) < melhor.custo)) melhor = { custo: d + fim.get(atual), destino: atual };
    for (const { para, custo } of arestas.get(atual) ?? []) {
      if (d + custo < (dist.get(para) ?? Infinity)) { dist.set(para, d + custo); prev.set(para, atual); }
    }
  }
  if (!melhor) return null;
  const caminho = [];
  for (let id = melhor.destino; id !== undefined; id = prev.get(id)) caminho.unshift(id);
  return { custo: melhor.custo, caminho, origem: caminho[0], destino: melhor.destino };
}

/**
 * Modo de visão do campus (decisão do dono: outros prédios somem quando um andar está em foco).
 * - campus: tudo visível;
 * - edificio: só o edifício escolhido (todos os andares) e o entorno;
 * - andar: só o edifício do andar, do térreo até o andar em foco, e o entorno.
 * visivel(edificioId, level): edificioId null = entorno (pátio, ruas, árvores).
 */
export function escolherModo({ andar = null, edificio = null } = {}) {
  const entorno = (id) => id == null;
  if (andar != null) {
    const m = /^(.+):(\d+)$/.exec(String(andar));
    if (!m) throw new TypeError(`escolherModo: chave de andar inválida "${andar}" (esperado "edificio:nivel")`);
    const id = m[1], nivel = Number(m[2]);
    return { modo: 'andar', edificio: id, nivel, visivel: (b, level = 0) => entorno(b) || (b === id && level <= nivel) };
  }
  if (edificio != null) return { modo: 'edificio', edificio, nivel: null, visivel: (b) => entorno(b) || b === edificio };
  return { modo: 'campus', edificio: null, nivel: null, visivel: () => true };
}
