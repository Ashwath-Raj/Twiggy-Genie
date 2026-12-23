/** Binary relevance with rank cut-off K. Precision's denominator is K, including unfilled ranks. */
export function rankingAt(ranks: readonly number[], relevantCount: number, k: number) {
  const hits = ranks.filter((rank) => rank <= k)
  const dcg = hits.reduce((sum, rank) => sum + 1 / Math.log2(rank + 1), 0)
  const ideal = Array.from(
    { length: Math.min(k, relevantCount) },
    (_, i) => 1 / Math.log2(i + 2),
  ).reduce((a, b) => a + b, 0)
  return {
    precision: hits.length / k,
    recall: relevantCount ? hits.length / relevantCount : null,
    mrr: hits.length ? 1 / Math.min(...hits) : 0,
    ndcg: ideal ? dcg / ideal : null,
  }
}
