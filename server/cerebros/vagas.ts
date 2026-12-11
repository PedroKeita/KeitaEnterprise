// Concorrência: no máximo N chamadas ao mesmo tempo para cada IA paga, para não queimar a cota de uma vez.
// Quem passa do limite espera na fila, na ordem de chegada.

export const LIMITES_PADRAO: Readonly<Record<string, number>> = Object.freeze({ claude: 2, agy: 1, copilot: 1, gemini: 2 });

export class Vagas {
  private emUso = new Map<string, number>();
  private filas = new Map<string, Array<() => void>>();
  private limiteDe: (provedor: string) => number;
  constructor(limiteDe: (provedor: string) => number) { this.limiteDe = limiteDe; }

  /** Ocupa uma vaga (espera se não houver). Devolve a função que libera; chamar de novo não faz nada. */
  async ocupar(provedor: string): Promise<() => void> {
    const limite = this.limiteDe(provedor);
    if (!(limite > 0)) return () => {}; // sem limite para este provedor
    if ((this.emUso.get(provedor) ?? 0) >= limite) {
      await new Promise<void>((pronto) => this.filas.set(provedor, [...(this.filas.get(provedor) ?? []), pronto]));
    } else {
      this.emUso.set(provedor, (this.emUso.get(provedor) ?? 0) + 1);
    }
    let livre = false;
    return () => {
      if (livre) return;
      livre = true;
      const fila = this.filas.get(provedor) ?? [];
      if (fila.length) { // passa a vaga direto para o próximo da fila
        const [proximo, ...resto] = fila;
        this.filas.set(provedor, resto);
        proximo();
      } else {
        this.emUso.set(provedor, Math.max(0, (this.emUso.get(provedor) ?? 1) - 1));
      }
    };
  }

  situacao(provedor: string) {
    return { emUso: this.emUso.get(provedor) ?? 0, esperando: this.filas.get(provedor)?.length ?? 0 };
  }
}
