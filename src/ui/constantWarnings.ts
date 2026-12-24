/** What looks wrong in the constants of one wire. A warning only: the values are still used. */
export function constantWarnings(wire: string, everyday: number | undefined, hot: number | undefined, cold: number | undefined, wind?: number): string[] {
  const out: string[] = [];
  if (everyday == null) return out;
  if (hot != null && hot > everyday) out.push(`${wire}: the hot constant is larger than the everyday one. A hot wire sags more, so its constant should be smaller.`);
  if (cold != null && cold < everyday) out.push(`${wire}: the cold constant is smaller than the everyday one. A cold wire sags less, so its constant should be larger.`);
  if (wind != null && wind < everyday) out.push(`${wire}: the wind constant is smaller than the everyday one. Wind pulls a wire tighter. Divide the tension with wind by the bare weight of the wire, not by weight and wind together.`);
  return out;
}

/** One for the OPGW alone gives its weight spans, but the cold line needs the conductor's. */
export const COLD_NEEDS_CONDUCTOR = 'Without a cold constant for the conductor, cold is used only for the OPGW weight spans.';
