/**
 * Turns "this host is reached through that one" into the full jump list Termix
 * stores, first hop first. Termix connects through exactly the hosts in the
 * list, so the first hop's own jumps have to be in it too, the way ssh follows
 * them.
 */
export function jumpChains(hops: number[][]): {
  chains: number[][];
  /** Hosts whose jumps were dropped because they lead back to themselves. */
  cycles: Set<number>;
} {
  const chains: number[][] = [];
  const cycles = new Set<number>();
  const open = new Set<number>();

  const chainOf = (index: number): number[] => {
    if (chains[index]) return chains[index];
    open.add(index);
    // A "Host *" rule can make a jump host name itself.
    const own = (hops[index] ?? []).filter((hop) => hop !== index);
    let chain: number[] = [];
    if (own.length) {
      if (open.has(own[0])) {
        cycles.add(index);
      } else {
        chain = [...new Set([...chainOf(own[0]), ...own])];
        if (chain.includes(index)) {
          cycles.add(index);
          chain = [];
        }
      }
    }
    open.delete(index);
    chains[index] = chain;
    return chain;
  };
  hops.forEach((_, index) => chainOf(index));

  // Later hops of a list can still depend on each other in a circle.
  const state: ("open" | "done" | undefined)[] = [];
  const visit = (index: number) => {
    state[index] = "open";
    for (const hop of chains[index]) {
      if (state[hop] === "open") {
        cycles.add(index);
        chains[index] = [];
        break;
      }
      if (!state[hop]) visit(hop);
    }
    state[index] = "done";
  };
  chains.forEach((_, index) => {
    if (!state[index]) visit(index);
  });

  return { chains, cycles };
}
