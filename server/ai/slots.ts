// Concorrência: no máximo N chamadas ao mesmo tempo para cada IA paga, para não queimar a cota de uma vez.
// Quem passa do limite espera na fila, na ordem de chegada.

export const DEFAULT_LIMITS: Readonly<Record<string, number>> = Object.freeze({ claude: 2, agy: 1, copilot: 1, gemini: 2 });

export class Slots {
  private inUse = new Map<string, number>();
  private queues = new Map<string, Array<() => void>>();
  private limitOf: (providerId: string) => number;
  constructor(limitOf: (providerKey: string) => number) { this.limitOf = limitOf; }

  /** Ocupa uma vaga (espera se não houver). Devolve a função que libera; chamar de novo não faz nada. */
  async acquire(providerKey: string): Promise<() => void> {
    const limit = this.limitOf(providerKey);
    if (!(limit > 0)) return () => {}; // sem limite para este provedor
    if ((this.inUse.get(providerKey) ?? 0) >= limit) {
      await new Promise<void>((ready) => this.queues.set(providerKey, [...(this.queues.get(providerKey) ?? []), ready]));
    } else {
      this.inUse.set(providerKey, (this.inUse.get(providerKey) ?? 0) + 1);
    }
    let isFree = false;
    return () => {
      if (isFree) return;
      isFree = true;
      const queue = this.queues.get(providerKey) ?? [];
      if (queue.length) { // passa a vaga direto para o próximo da fila
        const [nextItem, ...rest] = queue;
        this.queues.set(providerKey, rest);
        nextItem();
      } else {
        this.inUse.set(providerKey, Math.max(0, (this.inUse.get(providerKey) ?? 1) - 1));
      }
    };
  }

  snapshot(providerKey: string) {
    return { emUso: this.inUse.get(providerKey) ?? 0, esperando: this.queues.get(providerKey)?.length ?? 0 };
  }
}
